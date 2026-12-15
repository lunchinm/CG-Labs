#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_prevAccum;
uniform sampler2D u_heightTex;
uniform vec4 u_camPos;
uniform vec4 u_camFwd;
uniform vec4 u_camRight;
uniform vec4 u_camUp;
uniform vec4 u_env;         // x=sunIntensity, y=envIntensity, z=fogDensity, w=unused
uniform vec4 u_sunDir;      // xyz=dir toward sun
uniform vec4 u_texSizes;    // w=time
uniform vec2 u_resolution;
uniform vec4 u_seaMountains[6]; // [0].x=seaY, [0].y=seaVisible

const float PI = 3.14159265359;
const float MAX_TERRAIN_H = 128.0;
const float WORLD_HALF = 700.0;
const float H_MIN = -40.0;
const float H_SPAN = 180.0;
const vec3  ATMO_BR = vec3(5.8e-6, 13.5e-6, 33.1e-6);
const float ATMO_BM = 21e-6;
const vec3  ATMO_BO = vec3(0.650e-6, 1.881e-6, 0.085e-6) * 2.4;
const float ATMO_RE = 6360e3;
const float ATMO_RA = 6420e3;
const mat2  ROT2    = mat2(0.80, -0.60, 0.60, 0.80);

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float hash31(vec3 p) {
  p = fract(p * vec3(127.1, 311.7, 74.7));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0, 0, 0));
  float n100 = hash31(i + vec3(1, 0, 0));
  float n010 = hash31(i + vec3(0, 1, 0));
  float n110 = hash31(i + vec3(1, 1, 0));
  float n001 = hash31(i + vec3(0, 0, 1));
  float n101 = hash31(i + vec3(1, 0, 1));
  float n011 = hash31(i + vec3(0, 1, 1));
  float n111 = hash31(i + vec3(1, 1, 1));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

float fbm2(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = min(int(u_resolution.x), 0); i < 4; i++) {
    v += a * vnoise(p);
    p = ROT2 * p * 2.03 + vec2(11.7, 7.3);
    a *= 0.5;
  }
  return v;
}

// Fast hardware-filtered terrain height & normal lookup from baked 1024x1024 RGBA16F heightmap
float sampleTerrainHeight(vec2 xz) {
  vec2 uv = xz * (0.5 / WORLD_HALF) + 0.5;
  return texture(u_heightTex, uv).r * H_SPAN + H_MIN;
}

vec3 sampleTerrainNormal(vec2 xz, float t) {
  vec2 uv = xz * (0.5 / WORLD_HALF) + 0.5;
  vec3 N = normalize(texture(u_heightTex, uv).gba * 2.0 - 1.0);
  // Add subtle close-range micro-relief normal perturbation
  float fade = clamp(1.0 - t / 180.0, 0.0, 1.0);
  if (fade > 0.02) {
    float d0 = vnoise(xz * 0.45);
    float dx = vnoise((xz + vec2(0.25, 0.0)) * 0.45) - d0;
    float dz = vnoise((xz + vec2(0.0, 0.25)) * 0.45) - d0;
    N = normalize(N + vec3(-dx, 0.0, -dz) * (0.42 * fade));
  }
  return N;
}

// Adaptive heightfield raymarching with cone-proportional step + binary bisection
float raymarchTerrain(vec3 ro, vec3 rd, float tMin, float tMax, int maxSteps) {
  float t = tMin;
  float tPrev = tMin;
  for (int i = min(int(u_resolution.x), 0); i < 196; i++) {
    if (i >= maxSteps || t > tMax) break;
    vec3 p = ro + rd * t;
    if (p.y > MAX_TERRAIN_H && rd.y >= 0.0) break;
    float h = p.y - sampleTerrainHeight(p.xz);
    float eps = 0.0014 * t;
    if (h < eps) {
      float lo = tPrev;
      float hi = t;
      for (int k = min(int(u_resolution.x), 0); k < 5; k++) {
        float mid = 0.5 * (lo + hi);
        vec3 mp = ro + rd * mid;
        if (mp.y - sampleTerrainHeight(mp.xz) < 0.0) hi = mid;
        else lo = mid;
      }
      return hi;
    }
    tPrev = t;
    float stepLen = max(0.0024 * t + 0.045, 0.44 * h);
    t += stepLen;
  }
  return -1.0;
}

// Soft terrain penumbra shadow
float softShadow(vec3 ro, vec3 rd) {
  float res = 1.0;
  float t = 0.45;
  for (int i = min(int(u_resolution.x), 0); i < 32; i++) {
    if (t > 140.0) break;
    vec3 p = ro + rd * t;
    if (p.y > MAX_TERRAIN_H && rd.y >= 0.0) break;
    float h = p.y - sampleTerrainHeight(p.xz);
    if (h < 0.02) return 0.06;
    res = min(res, 11.0 * h / t);
    t += clamp(h * 0.48, 0.35, 6.5);
  }
  return clamp(res, 0.06, 1.0);
}

// Organic multi-octave ocean waves
float seaWaveHeight(vec2 p, float dist) {
  float time = u_texSizes.w;
  vec2 q = vec2(p.x * 0.34, p.y * 0.72);
  float sum = 0.0;
  float amp = 0.52;
  float freq = 0.55;
  vec2 drift = vec2(time * 0.24, -time * 0.32);
  for (int i = min(int(u_resolution.x), 0); i < 6; i++) {
    float fade = clamp(1.0 - dist * freq * 0.0038, 0.0, 1.0);
    if (fade <= 0.01) break;
    vec2 sp = q * freq + drift * (1.0 + float(i) * 0.28);
    float n1 = vnoise(sp + vec2(sin(sp.y * 1.3 + time * 0.4) * 0.35, cos(sp.x * 1.1 - time * 0.3) * 0.35));
    float crest = pow(clamp(n1, 0.0, 1.0), 1.35);
    sum += amp * crest * fade;
    q = ROT2 * q + vec2(7.3, 4.1);
    freq *= 1.92;
    amp *= 0.50;
  }
  return sum;
}

float seaCaustics(vec2 p) {
  float t = u_texSizes.w;
  vec2 drift = vec2(t * 0.20, -t * 0.15);
  vec2 p1 = p * 0.78 + drift + vec2(fbm2(p * 0.42 + drift * 0.5) * 1.7);
  vec2 p2 = p * 1.25 - drift * 0.8 - vec2(fbm2(p * 0.60 + 5.2) * 1.4);
  float c1 = 1.0 - abs(sin(p1.x * 2.4 + sin(p1.y * 2.1)));
  float c2 = 1.0 - abs(sin(p2.y * 2.6 + cos(p2.x * 2.3)));
  return pow(clamp(c1 * c2, 0.0, 1.0), 2.8);
}

float hgPhase(float mu, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * mu, 0.001), 1.5));
}

vec2 raySphereHit(vec3 ro, vec3 rd, float rad) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - rad * rad;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(-1.0);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

// Physical Rayleigh + Mie + Ozone atmospheric scattering
vec3 seaAtmosphere(vec3 rd, vec3 sunDir) {
  rd = normalize(rd);
  vec3 sDir = normalize(vec3(sunDir.x, clamp(sunDir.y, 0.07, 0.35), sunDir.z));
  vec3 ro = vec3(0.0, ATMO_RE + 220.0, 0.0);
  vec3 dir = normalize(vec3(rd.x, max(rd.y, 0.003), rd.z));
  vec2 hitA = raySphereHit(ro, dir, ATMO_RA);
  float ds = max(hitA.y, 1.0) / 8.0;

  float mu = clamp(dot(dir, sDir), -1.0, 1.0);
  float pr = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float pm = hgPhase(mu, 0.76);
  float sunAirMass = 1.0 / (max(sDir.y, 0.05) + 0.15 * pow(max(sDir.y * 57.2958 + 3.885, 0.1), -1.253));

  vec3 sumR = vec3(0.0), sumM = vec3(0.0);
  float odR = 0.0, odM = 0.0;
  for (int i = min(int(u_resolution.x), 0); i < 8; i++) {
    vec3 p = ro + dir * (ds * (float(i) + 0.5));
    float h = max(length(p) - ATMO_RE, 0.0);
    float expR = exp(-h / 8e3), expM = exp(-h / 1.2e3);
    float hr = expR * ds, hm = expM * ds;
    odR += hr; odM += hm;
    vec3 tau = (ATMO_BR + ATMO_BO) * (odR + 8e3 * expR * sunAirMass)
             + ATMO_BM * 1.1 * (odM + 1.2e3 * expM * sunAirMass);
    vec3 att = exp(-tau);
    sumR += att * hr; sumM += att * hm;
  }
  vec3 sky = 15.8 * (sumR * ATMO_BR * pr + sumM * ATMO_BM * pm);
  float sd = clamp(dot(rd, sunDir), -1.0, 1.0);
  float halo = pow(max(sd, 0.0), 16.0) * 0.24 + pow(max(sd, 0.0), 120.0) * 0.90 + pow(max(sd, 0.0), 850.0) * 4.2;
  sky += vec3(1.0, 0.68, 0.30) * halo;
  sky += vec3(3.2, 2.25, 1.25) * smoothstep(0.9994, 0.99985, sd);
  return sky * u_env.y;
}

// Height-dependent exponential aerial perspective
vec3 applyAerialFog(vec3 col, vec3 ro, vec3 rd, float t, vec3 sunDir, float fogMul) {
  float b = 0.00145 * fogMul;
  float hFalloff = 0.032;
  float x = t * rd.y * hFalloff;
  float integral = (abs(x) < 1e-3) ? (1.0 - 0.5 * x + x * x * 0.16667) : ((1.0 - exp(-x)) / x);
  float optical = b * t * exp(-max(ro.y, 0.0) * hFalloff) * integral;
  float fogAmt = 1.0 - exp(-max(optical, 0.0));
  vec3 fogBase = seaAtmosphere(vec3(rd.x, max(rd.y, 0.015), rd.z), sunDir);
  float sunAmt = pow(max(dot(rd, sunDir), 0.0), 7.0);
  vec3 fogCol = mix(fogBase * 0.92, vec3(1.18, 0.78, 0.42) * u_env.y, sunAmt * 0.42);
  return mix(col, fogCol, clamp(fogAmt, 0.0, 0.94));
}

// 3D Volumetric Cumulus Cloud density
float cloudDensity(vec3 p) {
  float hNorm = clamp((p.y - 82.0) / 88.0, 0.0, 1.0);
  float hProfile = smoothstep(0.0, 0.18, hNorm) * smoothstep(1.0, 0.42, hNorm);
  if (hProfile <= 0.001) return 0.0;
  vec3 q = p * vec3(0.0048, 0.0095, 0.0048) + vec3(u_texSizes.w * 0.014, 0.0, u_texSizes.w * 0.007);
  float n1 = vnoise3(q);
  float n2 = vnoise3(q * 2.15 + vec3(3.1, 1.7, 5.4));
  float n3 = vnoise3(q * 4.50 + vec3(7.3, 4.2, 2.9));
  float f = n1 * 0.56 + n2 * 0.29 + n3 * 0.15;
  float coverage = mix(0.41, 0.52, hNorm);
  return clamp((f - coverage) / (1.0 - coverage) * 1.45, 0.0, 1.0) * hProfile;
}

float cloudShadowAt(vec3 p, vec3 sunDir) {
  float tCloud = max(0.0, (112.0 - p.y) / max(sunDir.y, 0.12));
  vec3 cp = p + sunDir * min(tCloud, 720.0);
  float d = cloudDensity(cp);
  return mix(1.0, 0.58, clamp(d * 1.2, 0.0, 1.0));
}

// Fast 2D cloud-layer reflection approximation (avoids inlining a 2nd 3D cloud march on water)
vec3 seaReflectSky(vec3 rd, vec3 sunDir) {
  rd = normalize(rd);
  vec3 sky = seaAtmosphere(rd, sunDir);
  if (rd.y <= 0.02) return sky;
  float tCloud = min(118.0 / max(rd.y, 0.04), 1800.0);
  vec2 cp = (rd * tCloud).xz * 0.0048 + vec2(u_texSizes.w * 0.014, u_texSizes.w * 0.007);
  float c = smoothstep(0.44, 0.78, fbm2(cp));
  float mu = clamp(dot(rd, sunDir), -1.0, 1.0);
  vec3 cCol = mix(vec3(0.28, 0.30, 0.38), vec3(1.55, 0.94, 0.46), pow(max(mu, 0.0), 4.0) * 0.75 + 0.15) * u_env.y;
  float horizonFade = smoothstep(0.02, 0.14, rd.y);
  return mix(sky, cCol, c * 0.65 * horizonFade);
}

vec3 seaSky(vec3 rd, vec3 sunDir) {
  rd = normalize(rd);
  vec3 sky = seaAtmosphere(rd, sunDir);
  if (rd.y <= 0.015) return sky;

  float t0 = 82.0 / max(rd.y, 0.03);
  float t1 = 170.0 / max(rd.y, 0.03);
  float maxDist = 2200.0;
  if (t0 > maxDist) return sky;
  t1 = min(t1, maxDist);

  float dt = (t1 - t0) / 16.0;
  float dither = hash21(gl_FragCoord.xy + vec2(u_camUp.w * 17.3, u_camUp.w * 31.7));
  float t = t0 + dt * dither;

  float mu = clamp(dot(rd, sunDir), -1.0, 1.0);
  float phase = mix(hgPhase(mu, 0.72), hgPhase(mu, -0.22), 0.30);
  float phase2 = mix(hgPhase(mu, 0.26), hgPhase(mu, -0.08), 0.30);

  float trans = 1.0;
  vec3 acc = vec3(0.0);
  vec3 sunTint = vec3(1.68, 0.96, 0.42) * u_env.y;
  vec3 ambBase = vec3(0.14, 0.18, 0.28) * u_env.y;
  vec3 ambTop  = vec3(0.56, 0.48, 0.46) * u_env.y;

  for (int i = min(int(u_resolution.x), 0); i < 16; i++) {
    if (trans < 0.04) break;
    vec3 p = rd * t;
    float d = cloudDensity(p);
    if (d > 0.008) {
      float od = cloudDensity(p + sunDir * 18.0) * 1.3 + cloudDensity(p + sunDir * 48.0) * 1.5;
      float scatter = exp(-od * 1.05) * phase * 3.4 + 0.48 * exp(-od * 0.34) * phase2 * 2.0;
      float hNorm = clamp((p.y - 82.0) / 88.0, 0.0, 1.0);
      vec3 cCol = mix(ambBase, ambTop, hNorm) + sunTint * min(scatter, 3.2);
      float stepAlpha = 1.0 - exp(-d * dt * 0.036);
      acc += trans * stepAlpha * cCol;
      trans *= (1.0 - stepAlpha);
    }
    t += dt;
  }

  float horizonFade = smoothstep(0.015, 0.11, rd.y);
  vec3 cloudOut = acc + sky * trans;
  return mix(sky, cloudOut, horizonFade);
}

// Multi-material alpine terrain shading
vec3 shadeTerrain(vec3 p, vec3 ro, vec3 rd, float t, float seaY, vec3 sunDir, float fogMul, bool highDetail) {
  vec3 N = sampleTerrainNormal(p.xz, highDetail ? t : 200.0);

  float r = fbm2(p.xz * 0.055) * 0.65 + vnoise(p.xz * 0.28) * 0.35;
  float strata = 0.5 + 0.5 * sin(p.y * 0.85 + fbm2(p.xz * 0.08) * 4.2);

  vec3 rockDark = vec3(0.095, 0.086, 0.078);
  vec3 rockLite = vec3(0.245, 0.212, 0.178);
  vec3 rock = mix(rockDark, rockLite, clamp(r * 0.62 + strata * 0.38, 0.0, 1.0));

  vec3 grass = mix(vec3(0.042, 0.076, 0.026), vec3(0.118, 0.148, 0.048), r);
  float grassMask = smoothstep(0.64, 0.88, N.y) * (1.0 - smoothstep(22.0, 42.0, p.y)) * smoothstep(seaY + 0.5, seaY + 2.8, p.y);
  vec3 albedo = mix(rock, grass, grassMask);

  vec3 sand = mix(vec3(0.24, 0.19, 0.13), vec3(0.36, 0.29, 0.20), r);
  float beachMask = (1.0 - smoothstep(seaY + 0.2, seaY + 2.2, p.y)) * smoothstep(0.58, 0.86, N.y);
  albedo = mix(albedo, sand, beachMask * 0.78);

  float wetMask = 1.0 - smoothstep(seaY + 0.05, seaY + 0.85, p.y);
  albedo *= mix(1.0, 0.52, wetMask);

  float NdotL = max(dot(N, sunDir), 0.0);
  float sh = highDetail
    ? softShadow(p + N * (0.08 + 0.002 * t), sunDir) * cloudShadowAt(p, sunDir)
    : 0.78;
  float sunScale = clamp(u_env.x / 2.4, 0.4, 2.0);
  vec3 sunCol = vec3(1.55, 0.94, 0.45) * sunScale;
  vec3 skyAmb = vec3(0.16, 0.21, 0.30) * u_env.y;
  vec3 bounce = vec3(0.11, 0.085, 0.055) * u_env.y;

  float cavity = clamp(0.65 + 0.35 * N.y, 0.45, 1.0);
  vec3 lit = albedo * (sunCol * NdotL * 1.45 * sh
                     + skyAmb * (0.45 + 0.55 * N.y) * cavity
                     + bounce * max(0.0, 0.5 - 0.5 * N.y));

  if (wetMask > 0.05 && highDetail) {
    vec3 H = normalize(sunDir - rd);
    float spec = pow(max(dot(N, H), 0.0), 48.0) * wetMask * sh;
    lit += sunCol * spec * 0.28;
  }

  return applyAerialFog(lit, ro, rd, t, sunDir, fogMul);
}

float dGGX(float NdotH, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d + 1e-5);
}

void main() {
  int frame = int(u_camUp.w + 0.5);
  float jx = (frame == 0) ? 0.0 : (fract(float(frame) * 0.7548776662) - 0.5);
  float jy = (frame == 0) ? 0.0 : (fract(float(frame) * 0.5698402910) - 0.5);
  vec2 uv = (gl_FragCoord.xy + vec2(jx, jy)) / u_resolution;

  float halfH = u_camFwd.w;
  float halfW = halfH * u_camRight.w;
  float sx = (uv.x * 2.0 - 1.0) * halfW;
  float sy = (uv.y * 2.0 - 1.0) * halfH;

  vec3 ro = (u_camPos.w > 0.5) ? (u_camPos.xyz + u_camRight.xyz * sx + u_camUp.xyz * sy) : u_camPos.xyz;
  vec3 rd = (u_camPos.w > 0.5) ? normalize(u_camFwd.xyz) : normalize(u_camFwd.xyz + u_camRight.xyz * sx + u_camUp.xyz * sy);

  float seaY = u_seaMountains[0].x;
  bool seaVis = u_seaMountains[0].y > 0.5;
  vec3 sunDir = normalize(u_sunDir.xyz);
  float fogMul = max(0.15, u_env.z / 0.014);

  float tSea = (seaVis && rd.y < -1e-4) ? (seaY - ro.y) / rd.y : -1.0;
  float tMax = (tSea > 0.0) ? min(tSea, 680.0) : 680.0;

  float tHit = raymarchTerrain(ro, rd, 0.1, tMax, 196);
  vec3 col = vec3(0.0);

  if (tHit > 0.0) {
    vec3 p = ro + rd * tHit;
    col = shadeTerrain(p, ro, rd, tHit, seaY, sunDir, fogMul, true);
  } else if (tSea > 0.0) {
    vec3 p = ro + rd * tSea;
    float e = max(0.03, 0.045 + tSea * 0.0018);
    float h0 = seaWaveHeight(p.xz, tSea);
    float hx = seaWaveHeight(p.xz + vec2(e, 0.0), tSea);
    float hz = seaWaveHeight(p.xz + vec2(0.0, e), tSea);
    float waveAmp = mix(0.16, 0.055, clamp(tSea / 240.0, 0.0, 1.0));
    vec3 N = normalize(vec3(-(hx - h0) / e * waveAmp, 1.0, -(hz - h0) / e * waveAmp));
    vec3 V = normalize(-rd);
    float NdotV = max(dot(N, V), 0.0);
    float F = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);

    vec3 refrDir = refract(rd, N, 1.0 / 1.333);
    float rawDepth = max(0.02, seaY - sampleTerrainHeight(p.xz));
    vec2 floorXZ = p.xz + refrDir.xz * (rawDepth / max(-refrDir.y, 0.22)) * 0.52;
    float depth = max(0.02, seaY - sampleTerrainHeight(floorXZ));

    float path = depth * (1.0 + 1.0 / max(-rd.y, 0.08)) * 0.55;
    vec3 absorb = exp(-path * vec3(0.44, 0.088, 0.050));
    float cShadow = cloudShadowAt(p, sunDir);
    float sandRipple = fbm2(floorXZ * 0.72 + vec2(0.0, floorXZ.x * 0.22));
    float pebbles = vnoise(floorXZ * 3.2);
    float caust = seaCaustics(floorXZ * 0.88) * exp(-depth * 0.40) * clamp(1.0 - tSea / 115.0, 0.0, 1.0);
    vec3 sandBase = mix(vec3(0.38, 0.31, 0.21), vec3(0.56, 0.47, 0.33), sandRipple * 0.7 + pebbles * 0.3);
    vec3 sunL = vec3(1.42, 0.88, 0.44) * clamp(u_env.x / 2.4, 0.4, 2.0);
    vec3 ambL = vec3(0.15, 0.19, 0.26) * u_env.y;
    vec3 floorCol = sandBase * (sunL / PI * max(sunDir.y, 0.25) * cShadow * (1.0 + caust * 2.1) + ambL * 1.25);
    vec3 deepCol  = vec3(0.006, 0.028, 0.052) * (sunL * 0.15 + ambL * 2.2);
    vec3 waterBody = floorCol * absorb + deepCol * (1.0 - absorb.g);

    vec3 r = reflect(rd, N);
    r.y = max(abs(r.y), 0.008);
    r = normalize(r);
    vec3 reflOrigin = p + vec3(0.0, 0.15, 0.0);
    float rHit = raymarchTerrain(reflOrigin, r, 0.6, 440.0, 64);
    vec3 reflCol = (rHit > 0.0)
      ? shadeTerrain(reflOrigin + r * rHit, reflOrigin, r, rHit, seaY, sunDir, fogMul, false)
      : seaReflectSky(r, sunDir);

    vec3 H = normalize(sunDir + V);
    float Fs = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
    float rough = mix(0.055, 0.11, clamp(tSea / 280.0, 0.0, 1.0));
    vec3 sunGlint = vec3(1.35, 0.86, 0.38) * min(dGGX(max(dot(N, H), 0.0), rough) * Fs / PI, 18.0) * cShadow * 0.58
                  + vec3(1.02, 0.64, 0.26) * pow(max(dot(r, sunDir), 0.0), 28.0) * 0.36 * cShadow;

    col = mix(waterBody, reflCol * 0.95, clamp(F, 0.02, 0.97)) + sunGlint;

    float foamLace = fbm2(p.xz * 1.65 + vec2(h0 * 2.4, -h0 * 1.9)) * 0.65 + vnoise(p.xz * 4.8) * 0.35;
    float shoreFoam = smoothstep(0.38, 0.03, rawDepth) * smoothstep(0.44, 0.76, foamLace + (0.38 - rawDepth) * 0.55);
    col = mix(col, vec3(0.95, 0.88, 0.78) * (0.45 + 0.55 * cShadow), clamp(shoreFoam * 0.62, 0.0, 0.65));

    col = applyAerialFog(col, ro, rd, tSea, sunDir, fogMul);
  } else {
    col = seaSky(rd, sunDir);
  }

  if (frame > 0) {
    vec3 prev = texture(u_prevAccum, v_uv).rgb;
    col = mix(prev, col, 1.0 / float(frame + 1));
  }
  fragColor = vec4(col, 1.0);
}
