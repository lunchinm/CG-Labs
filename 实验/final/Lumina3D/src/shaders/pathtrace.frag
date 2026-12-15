#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
layout(location = 0) out vec4 fragColor;
layout(location = 1) out vec4 fragAlbedo;

uniform sampler2D u_prevAccum;
uniform sampler2D u_triTex;
uniform sampler2D u_bvhTex;
uniform sampler2D u_matTex;
uniform sampler2D u_skyTex;

uniform vec4 u_camPos;     // xyz = pos, w = tanHalfFov (透视) 或 orthoHalfHeight (正交)
uniform vec4 u_camFwd;     // xyz = forward, w = aspect
uniform vec4 u_camRight;   // xyz = right, w = projMode (0=透视, 1=正交)
uniform vec4 u_camUp;      // xyz = up, w = frameCount
uniform vec4 u_dof;        // x = aperture, y = focusDist, z = maxBounces, w = sceneMode (0=gallery,2=solar,3=sculpture)
uniform vec4 u_env;        // x = sunIntensity, y = envIntensity, z = fogDensity, w = hasSkyTex
uniform vec4 u_sunDir;     // xyz = sunDir, w = areaLightIntensity
uniform vec4 u_texSizes;   // x = triTexW, y = bvhTexW, z = matTexW, w = animTime
uniform vec4 u_resolution; // x = width, y = height, z = interactive(0/1), w = seedOffset

const float PI = 3.14159265359;
const float INF = 1e20;

// ── PCG 伪随机数生成器 ──
uint pcgHash(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float rnd(inout uint st) {
  st = pcgHash(st);
  return float(st) * (1.0 / 4294967296.0);
}

// ── 3D 连续噪声与 fBm（用于大理石/木纹/砂岩/太阳对流/凹凸贴图）──
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0,0,0));
  float n100 = hash31(i + vec3(1,0,0));
  float n010 = hash31(i + vec3(0,1,0));
  float n110 = hash31(i + vec3(1,1,0));
  float n001 = hash31(i + vec3(0,0,1));
  float n101 = hash31(i + vec3(1,0,1));
  float n011 = hash31(i + vec3(0,1,1));
  float n111 = hash31(i + vec3(1,1,1));
  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = min(int(u_resolution.x), 0); i < 4; i++) {
    v += a * vnoise3(p);
    p = p * 2.04 + vec3(13.7, -7.3, 5.1);
    a *= 0.5;
  }
  return v;
}

// ── 3D 程序化纹理与凹凸法线扰动（单 fbm3 入口，避免 FXC 多路内联展开）──
// texMode: 0=none, 1=checker, 2=marble, 3=wood, 4=stone
float patternHeight(int texMode, vec3 p) {
  if (texMode == 1) {
    vec3 c = floor(p * 2.4);
    return mod(c.x + c.y + c.z, 2.0);
  }
  if (texMode < 2 || texMode > 4) return 0.5;
  float sc = (texMode == 2) ? 1.65 : ((texMode == 3) ? 2.2 : 3.4);
  float n = fbm3(p * sc);
  if (texMode == 2) return 0.5 + 0.5 * sin(p.x * 3.8 + p.z * 2.6 + n * 6.5);
  if (texMode == 3) return 0.5 + 0.5 * sin(length(p.xz * vec2(1.0, 0.7)) * 7.5 + n * 3.2);
  return n;
}

vec3 evalTextureColor(int texMode, vec3 baseCol, vec3 p) {
  if (texMode == 0) return baseCol;
  float h = patternHeight(texMode, p);
  if (texMode == 1) return mix(baseCol * 0.42, baseCol * 1.08, h);
  if (texMode == 2) return mix(baseCol * 0.58, baseCol * 1.06, smoothstep(0.12, 0.88, h));
  if (texMode == 3) return mix(baseCol * 0.48, baseCol * 1.12, smoothstep(0.15, 0.85, h));
  return mix(baseCol * 0.72, baseCol * 1.12, h);
}

vec3 perturbNormal(vec3 N, int texMode, float strength, vec3 p) {
  if (strength <= 0.005 || texMode == 0) return N;
  float e = 0.018;
  float h[4];
  for (int i = min(int(u_resolution.x), 0); i < 4; i++) {
    vec3 dp = (i == 1) ? vec3(e, 0.0, 0.0) : ((i == 2) ? vec3(0.0, e, 0.0) : ((i == 3) ? vec3(0.0, 0.0, e) : vec3(0.0)));
    h[i] = patternHeight(texMode, p + dp);
  }
  vec3 grad = vec3(h[1] - h[0], h[2] - h[0], h[3] - h[0]) / e;
  grad -= N * dot(grad, N);
  return normalize(N - grad * strength * 0.34);
}

vec4 fetchTex(sampler2D tex, int idx, int w) {
  return texelFetch(tex, ivec2(idx % w, idx / w), 0);
}

struct Hit {
  float t;
  vec3 pos;
  vec3 normal;
  int matIdx;
};

float hitAABB(vec3 ro, vec3 invD, vec3 bmin, vec3 bmax, float bestT) {
  vec3 t0 = (bmin - ro) * invD;
  vec3 t1 = (bmax - ro) * invD;
  vec3 mn = min(t0, t1);
  vec3 mx = max(t0, t1);
  float tNear = max(max(mn.x, mn.y), max(mn.z, 0.0));
  float tFar = min(min(mx.x, mx.y), min(mx.z, bestT));
  return tNear <= tFar ? tNear : INF;
}

// ── 单一统一 SAH-BVH 求交器（同时承担主射线与阴影遮挡，避免 D3D11/ANGLE 双份内联编译卡顿）──
Hit traceBVH(vec3 ro, vec3 rd, float maxT, bool anyHit) {
  Hit res;
  res.t = maxT;
  res.matIdx = -1;
  int bvhW = int(u_texSizes.y + 0.5);
  int triW = int(u_texSizes.x + 0.5);
  if (bvhW <= 0 || triW <= 0) return res;

  vec3 invD = 1.0 / (rd + vec3(equal(rd, vec3(0.0))) * 1e-8);
  int stack[24];
  int sp = 0;
  stack[sp++] = 0;

  // 非编译期常量保护，防止 D3D11 FXC 展开整个 BVH 循环导致数秒编译阻塞
  int maxSteps = int(min(u_resolution.x, 1.0)) * 2048;
  for (int step = min(int(u_resolution.x), 0); step < maxSteps; step++) {
    if (sp <= 0 || step >= maxSteps) break;
    int ni = stack[--sp];
    vec4 n0 = fetchTex(u_bvhTex, ni * 2, bvhW);
    vec4 n1 = fetchTex(u_bvhTex, ni * 2 + 1, bvhW);
    if (hitAABB(ro, invD, n0.xyz, n1.xyz, res.t) >= INF) continue;

    int count = int(n1.w + 0.5);
    int leftFirst = int(n0.w + 0.5);
    if (count > 0) {
      for (int k = min(int(u_resolution.x), 0); k < count; k++) {
        int base = (leftFirst + k) * 7;
        vec4 v0m = fetchTex(u_triTex, base + 0, triW);
        vec3 v0 = v0m.xyz;
        vec3 v1 = fetchTex(u_triTex, base + 1, triW).xyz;
        vec3 v2 = fetchTex(u_triTex, base + 2, triW).xyz;
        vec3 e1 = v1 - v0;
        vec3 e2 = v2 - v0;
        vec3 pvec = cross(rd, e2);
        float det = dot(e1, pvec);
        if (abs(det) < 1e-7) continue;
        float invDet = 1.0 / det;
        vec3 tvec = ro - v0;
        float u = dot(tvec, pvec) * invDet;
        if (u < 0.0 || u > 1.0) continue;
        vec3 qvec = cross(tvec, e1);
        float v = dot(rd, qvec) * invDet;
        if (v < 0.0 || u + v > 1.0) continue;
        float t = dot(e2, qvec) * invDet;
        if (t > 0.001 && t < res.t) {
          res.t = t;
          res.matIdx = int(v0m.w + 0.5);
          if (anyHit) return res;
          res.pos = ro + rd * t;
          vec3 na = fetchTex(u_triTex, base + 3, triW).xyz;
          vec3 nb = fetchTex(u_triTex, base + 4, triW).xyz;
          vec3 nc = fetchTex(u_triTex, base + 5, triW).xyz;
          res.normal = normalize(na * (1.0 - u - v) + nb * u + nc * v);
        }
      }
    } else if (sp < 22) {
      vec4 l0 = fetchTex(u_bvhTex, leftFirst * 2, bvhW);
      vec4 l1 = fetchTex(u_bvhTex, leftFirst * 2 + 1, bvhW);
      vec4 r0 = fetchTex(u_bvhTex, (leftFirst + 1) * 2, bvhW);
      vec4 r1 = fetchTex(u_bvhTex, (leftFirst + 1) * 2 + 1, bvhW);
      float dl = hitAABB(ro, invD, l0.xyz, l1.xyz, res.t);
      float dr = hitAABB(ro, invD, r0.xyz, r1.xyz, res.t);
      if (dl < dr) {
        if (dr < INF) stack[sp++] = leftFirst + 1;
        if (dl < INF) stack[sp++] = leftFirst;
      } else {
        if (dl < INF) stack[sp++] = leftFirst;
        if (dr < INF) stack[sp++] = leftFirst + 1;
      }
    }
  }
  return res;
}

bool occluded(vec3 ro, vec3 rd, float maxT) {
  return traceBVH(ro, rd, maxT, true).matIdx >= 0;
}

vec3 cosineHemisphere(vec3 N, inout uint st) {
  float r1 = rnd(st);
  float r2 = rnd(st);
  float phi = 2.0 * PI * r1;
  float s = sqrt(r2);
  vec3 up = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(up, N));
  vec3 B = cross(N, T);
  return normalize(T * (cos(phi) * s) + B * (sin(phi) * s) + N * sqrt(max(0.0, 1.0 - r2)));
}

vec3 sampleCone(vec3 dir, float spread, inout uint st) {
  if (spread <= 0.0005) return dir;
  float r1 = rnd(st);
  float r2 = rnd(st);
  float phi = 2.0 * PI * r1;
  float rad = spread * sqrt(r2);
  vec3 up = abs(dir.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(up, dir));
  vec3 B = cross(dir, T);
  return normalize(dir + T * (cos(phi) * rad) + B * (sin(phi) * rad));
}

// ── 天空与环境贴图 ──
vec3 evalEnvironment(vec3 rd, vec3 ro, int mode) {
  if (mode == 2) {
    vec3 col = vec3(0.008, 0.011, 0.02);
    if (u_env.w > 0.5) {
      float u = atan(rd.z, rd.x) / (2.0 * PI) + 0.5;
      float v = acos(clamp(rd.y, -1.0, 1.0)) / PI;
      vec3 texCol = texture(u_skyTex, vec2(u, v)).rgb;
      col = pow(texCol, vec3(2.15)) * (1.25 * u_env.y);
    }
    float tClosest = max(0.0, dot(-ro, rd));
    vec3 closest = ro + rd * tClosest;
    float dSun = length(closest);
    float corona = exp(-max(0.0, dSun - 2.35) * 0.55) * 0.85 + exp(-max(0.0, dSun - 2.35) * 0.18) * 0.16;
    return col + vec3(1.0, 0.52, 0.14) * corona;
  }
  if (mode == 0) {
    return mix(vec3(0.52, 0.49, 0.44), vec3(0.88, 0.84, 0.78), clamp(rd.y * 0.5 + 0.5, 0.0, 1.0)) * max(u_env.y, 0.65);
  }
  float y = clamp(rd.y, -1.0, 1.0);
  vec3 base = mix(vec3(0.24, 0.25, 0.27), vec3(0.62, 0.65, 0.70), smoothstep(-0.2, 0.75, y));
  vec3 keyDir  = normalize(vec3(0.55, 0.72, 0.42));
  vec3 fillDir = normalize(vec3(-0.76, 0.35, 0.54));
  vec3 rimDir  = normalize(vec3(-0.15, 0.62, -0.77));
  base += vec3(3.4, 3.15, 2.75) * pow(max(dot(rd, keyDir), 0.0), 14.0);
  base += vec3(1.15, 1.38, 1.85) * pow(max(dot(rd, fillDir), 0.0), 8.0);
  base += vec3(2.2, 2.25, 2.4) * pow(max(dot(rd, rimDir), 0.0), 22.0);
  return base * u_env.y;
}

vec3 evalSolarPlasma(vec3 p) {
  vec3 d = normalize(p);
  float t = u_texSizes.w;
  float g1 = fbm3(d * 7.5 + vec3(t * 0.05, 0.0, -t * 0.04));
  float g2 = fbm3(d * 17.0 - vec3(0.0, t * 0.06, 2.3));
  float plasma = clamp(g1 * 0.65 + g2 * 0.35, 0.0, 1.0);
  float lat = 1.0 - smoothstep(0.15, 0.72, abs(d.y));
  float spot = smoothstep(0.64, 0.76, fbm3(d * 4.6 + vec3(1.4, 0.8, -2.3))) * lat;
  vec3 col = mix(vec3(1.0, 0.38, 0.04), vec3(1.0, 0.86, 0.40), smoothstep(0.24, 0.78, plasma));
  return mix(col, vec3(0.08, 0.02, 0.005), spot * 0.9) * 3.8;
}

vec3 evalPlanetAlbedo(vec3 baseCol, vec3 p) {
  float band = 0.5 + 0.5 * sin(p.y * 6.5 + fbm3(p * 2.2) * 3.2);
  float land = smoothstep(0.44, 0.62, fbm3(p * 1.9 + vec3(2.1, -1.4, 0.7)));
  return mix(baseCol * 0.68, baseCol * 1.22, band * 0.55 + land * 0.45);
}

// ── 确定性 Whitted 直接光（4点固定网格软阴影 + GGX 微表面高光 + 侧墙色溢，零噪点且质感一致）──
vec3 evalPathDirect(vec3 p, vec3 N, vec3 albedo, int mode, float frameF, inout uint st) {
  vec3 L = vec3(0.0, 1.0, 0.0);
  float maxT = 120.0;
  vec3 lightCol = vec3(0.0);
  float NdotL = 0.0;

  if (mode == 2) {
    vec3 toSun = -p;
    float d2 = max(dot(toSun, toSun), 1.0);
    float dist = sqrt(d2);
    L = toSun / dist;
    NdotL = max(dot(N, L), 0.0);
    maxT = max(0.1, dist - 2.55);
    float atten = 42.0 / (d2 + 12.0);
    lightCol = vec3(1.0, 0.92, 0.78) * (u_env.x * 2.6 * atten);
  } else if (mode == 0) {
    vec2 u = fract(vec2(rnd(st), rnd(st)) + vec2(frameF * 0.754877666, frameF * 0.569840291));
    vec3 lp = vec3((u.x - 0.5) * 4.2, 5.18, -0.3 + (u.y - 0.5) * 2.6);
    vec3 toL = lp - p;
    float dist2 = dot(toL, toL);
    float dist = sqrt(dist2);
    L = toL / dist;
    NdotL = max(dot(N, L), 0.0);
    float cosLight = max(-L.y, 0.0);
    if (cosLight <= 0.05) return vec3(0.0);
    maxT = dist - 0.05;
    float pdf = dist2 / (4.2 * 2.6 * cosLight);
    lightCol = vec3(1.0, 0.94, 0.84) * (6.2 * u_sunDir.w / max(pdf, 0.20));
  } else {
    vec3 sDir = normalize(u_sunDir.xyz);
    L = sampleCone(sDir, 0.045, st);
    NdotL = max(dot(N, L), 0.0);
    lightCol = vec3(1.0, 0.96, 0.89) * (u_env.x * 1.45);
  }

  if (NdotL <= 0.0) return vec3(0.0);
  if (occluded(p + N * 0.01, L, maxT)) return vec3(0.0);
  return albedo * (1.0 / PI) * lightCol * NdotL;
}

void main() {
  int frame = int(u_camUp.w + 0.5);
  int mode = int(u_dof.w + 0.5);
  const bool isPathTrace = true; // false = 统一确定性 Whitted 实时光追; true = 导出高清图蒙特卡洛路径追踪
  bool accumActive = u_resolution.w > 0.5;
  int maxBounces = clamp(int(u_dof.z + 0.5), 1, 6);
  int matW = int(u_texSizes.z + 0.5);

  uint px = uint(gl_FragCoord.x);
  uint py = uint(gl_FragCoord.y);
  uint st = pcgHash(px + py * 4099u + uint(frame) * 16777619u + 97u);

  // 静止时采用 R2 低差异子像素抖动实现 8x SSAA 抗锯齿；运动时关闭抖动保证画面稳如磐石
  vec2 jitter = (!accumActive && !isPathTrace)
    ? vec2(0.0)
    : (fract(vec2(float(frame) * 0.7548776662, float(frame) * 0.5698402909)) - 0.5);
  vec2 ndc = ((gl_FragCoord.xy + jitter) / u_resolution.xy) * 2.0 - 1.0;

  vec3 camPos = u_camPos.xyz;
  vec3 fwd = normalize(u_camFwd.xyz);
  vec3 right = normalize(u_camRight.xyz);
  vec3 up = normalize(u_camUp.xyz);
  float aspect = u_camFwd.w;
  bool isOrtho = u_camRight.w > 0.5;

  vec3 ro, rd;
  if (isOrtho) {
    float halfH = u_camPos.w;
    ro = camPos + right * (ndc.x * aspect * halfH) + up * (ndc.y * halfH);
    rd = fwd;
  } else {
    float tanHalf = u_camPos.w;
    vec3 dir = normalize(fwd + right * (ndc.x * aspect * tanHalf) + up * (ndc.y * tanHalf));
    ro = camPos;
    rd = dir;
    float aperture = isPathTrace ? u_dof.x : 0.0;
    if (aperture > 0.0005) {
      float focusDist = max(0.5, u_dof.y);
      vec3 focusPoint = camPos + dir * focusDist;
      float r = aperture * sqrt(rnd(st));
      float a = 2.0 * PI * rnd(st);
      ro = camPos + right * (cos(a) * r) + up * (sin(a) * r);
      rd = normalize(focusPoint - ro);
    }
  }

  vec3 radiance = vec3(0.0);
  vec3 throughput = vec3(1.0);
  float firstHitDist = 500.0;
  vec3 firstAlbedo = vec3(1.0);
  float firstIsSpec = 1.0;
  bool lastWasSpecular = true;

  for (int bounce = min(int(u_resolution.x), 0); bounce < maxBounces; bounce++) {
    Hit hit = traceBVH(ro, rd, INF, false);

    // 实验几何展示棚（mode == 3）无限地台平面（y = -1.0）
    float tFloor = INF;
    if (mode == 3 && rd.y < -1e-4) {
      float tf = (-1.0 - ro.y) / rd.y;
      if (tf > 0.001 && tf < hit.t && tf < 140.0) tFloor = tf;
    }

    if (tFloor < hit.t) {
      vec3 fp = ro + rd * tFloor;
      vec3 fn = vec3(0.0, 1.0, 0.0);
      float radial = smoothstep(2.0, 26.0, length(fp.xz));
      vec3 fCol = mix(vec3(0.78, 0.79, 0.81), vec3(0.60, 0.62, 0.66), radial);
      if (bounce == 0) { firstHitDist = tFloor; firstAlbedo = fCol; firstIsSpec = 0.0; }

      vec3 dLight = evalPathDirect(fp, fn, fCol, mode, float(frame), st);
      if (bounce > 0) dLight = min(dLight, vec3(5.0));
      radiance += throughput * dLight;
      ro = fp + fn * 0.004;
      if (rnd(st) < 0.22) {
        rd = sampleCone(reflect(rd, fn), 0.14, st);
        throughput *= vec3(0.75);
        lastWasSpecular = true;
      } else {
        rd = cosineHemisphere(fn, st);
        throughput *= fCol * 0.60;
        lastWasSpecular = false;
      }
      continue;
    }

    if (hit.matIdx < 0) {
      radiance += throughput * evalEnvironment(rd, ro, mode);
      break;
    }
    if (bounce == 0) firstHitDist = hit.t;

    vec4 m0 = fetchTex(u_matTex, hit.matIdx * 3 + 0, matW);
    vec4 m1 = fetchTex(u_matTex, hit.matIdx * 3 + 1, matW);
    vec4 m2 = fetchTex(u_matTex, hit.matIdx * 3 + 2, matW);

    vec3 baseCol = m0.rgb;
    int mType = int(m0.w + 0.5);
    float rough = clamp(m1.x, 0.005, 1.0);
    float ior = max(1.02, m1.y);
    float emission = m1.z;
    int texMode = int(m1.w + 0.5);
    float bump = m2.x;

    vec3 N = hit.normal;
    bool frontFace = dot(rd, N) < 0.0;
    vec3 ffN = frontFace ? N : -N;
    if (bounce == 0) ffN = perturbNormal(ffN, texMode, bump, hit.pos);

    if (mType == 3) {
      if (isPathTrace && mode == 0 && bounce > 0 && !lastWasSpecular) break;
      vec3 emitCol = (mode == 2) ? evalSolarPlasma(hit.pos) : (baseCol * emission * u_sunDir.w);
      radiance += throughput * emitCol;
      break;
    }

    if (mType == 2) {
      float eta = frontFace ? (1.0 / ior) : ior;
      float cosI = min(dot(-rd, ffN), 1.0);
      float sinT2 = eta * eta * (1.0 - cosI * cosI);
      float r0 = (1.0 - ior) / (1.0 + ior);
      r0 = r0 * r0;
      float F = r0 + (1.0 - r0) * pow(1.0 - cosI, 5.0);

      if (!frontFace) {
        vec3 sigma = (vec3(1.0) - clamp(baseCol, 0.15, 0.99)) * 0.18;
        throughput *= exp(-sigma * hit.t);
      }

      lastWasSpecular = true;
      // 光滑玻璃（rough < 0.06）采用确定性菲涅耳高光 + 锐利折射，消除随机二值反射噪点
      if (rough < 0.06 && sinT2 <= 1.0) {
        vec3 reflDir = reflect(rd, ffN);
        if (frontFace) {
          vec3 envRefl = (mode == 0)
            ? mix(vec3(0.16, 0.15, 0.14), vec3(1.45, 1.35, 1.18), smoothstep(0.32, 0.90, reflDir.y))
            : evalEnvironment(reflDir, hit.pos, mode);
          radiance += throughput * envRefl * F * 0.72;
        }
        rd = normalize(refract(rd, ffN, eta));
        ro = hit.pos - ffN * 0.004;
        throughput *= (1.0 - F * 0.50);
      } else if (sinT2 > 1.0 || rnd(st) < F) {
        rd = sampleCone(reflect(rd, ffN), rough * 0.25, st);
        ro = hit.pos + ffN * 0.004;
      } else {
        vec3 refr = refract(rd, ffN, eta);
        rd = sampleCone(normalize(refr), rough * 0.15, st);
        ro = hit.pos - ffN * 0.004;
      }
      continue;
    }

    vec3 albedo = (mType == 4) ? evalPlanetAlbedo(baseCol, hit.pos) : evalTextureColor(texMode, baseCol, hit.pos);
    if (bounce == 0 && mType != 1) { firstAlbedo = albedo; firstIsSpec = 0.0; }

    if (mType == 1) {
      float cosV = max(dot(-rd, ffN), 0.0);
      vec3 F = mix(albedo, vec3(1.0), pow(1.0 - cosV, 5.0));
      vec3 refl = (!isPathTrace)
        ? reflect(rd, ffN)
        : rough < 0.09 ? reflect(rd, ffN) : sampleCone(reflect(rd, ffN), rough * rough * 0.65, st);
      if (dot(refl, ffN) <= 0.0) refl = reflect(rd, ffN);
      throughput *= F;
      ro = hit.pos + ffN * 0.004;
      rd = refl;
      lastWasSpecular = true;
      continue;
    }



    vec3 dLight = evalPathDirect(hit.pos, ffN, albedo, mode, float(frame), st);
    if (bounce > 0) dLight = min(dLight, vec3(5.0));
    radiance += throughput * dLight;
    if (mode == 2) {
      radiance += throughput * albedo * 0.045;
    }

    ro = hit.pos + ffN * 0.004;
    rd = cosineHemisphere(ffN, st);
    throughput *= albedo;
    lastWasSpecular = false;

    if (bounce >= 2) {
      float pSurv = clamp(max(throughput.r, max(throughput.g, throughput.b)), 0.08, 0.95);
      if (rnd(st) > pSurv) break;
      throughput /= pSurv;
    }
  }

  float fogD = u_env.z;
  if (fogD > 0.0005 && mode != 2 && firstHitDist < 499.0) {
    float fogFactor = 1.0 - exp(-firstHitDist * firstHitDist * fogD * 0.015);
    vec3 fogCol = (mode == 0) ? vec3(0.42, 0.39, 0.35) : vec3(0.45, 0.47, 0.50);
    radiance = mix(radiance, fogCol, clamp(fogFactor, 0.0, 0.72));
  }

  vec3 finalRad = min(radiance, vec3(10.0));
  float outDepth = clamp(firstHitDist, 0.0, 500.0);

  if (frame > 0 && (isPathTrace || accumActive)) {
    vec3 prev = texture(u_prevAccum, v_uv).rgb;
    float w = 1.0 / float(frame + 1);
    finalRad = mix(prev, finalRad, w);
  }

  fragColor = vec4(finalRad, outDepth);
  fragAlbedo = vec4(firstAlbedo, firstIsSpec);
}
