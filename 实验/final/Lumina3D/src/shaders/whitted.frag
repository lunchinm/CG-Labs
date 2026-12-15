#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_prevAccum;
uniform sampler2D u_triTex;
uniform sampler2D u_bvhTex;
uniform sampler2D u_matTex;
uniform sampler2D u_skyTex;

uniform vec4 u_camPos;     // xyz = pos, w = halfH
uniform vec4 u_camFwd;     // xyz = fwd, w = aspect
uniform vec4 u_camRight;   // xyz = right, w = isOrtho
uniform vec4 u_camUp;      // xyz = up, w = frameIndex
uniform vec4 u_dof;        // x = unused, y = unused, z = maxBounces, w = sceneMode
uniform vec4 u_env;        // x = sunIntensity, y = envIntensity, z = fogDensity, w = hasSkyTex
uniform vec4 u_sunDir;     // xyz = sunDir, w = areaIntensity
uniform vec4 u_texSizes;   // x = triW, y = bvhW, z = matW, w = animTime
uniform vec4 u_resolution; // xy = w,h, z = unused, w = ssaaAccum (0/1)

const float PI = 3.14159265359;
const float INF = 1e20;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = min(int(u_resolution.x), 0); i < 3; i++) {
    v += a * noise3(p);
    p = p * 2.04 + vec3(17.1, 31.7, 11.3);
    a *= 0.5;
  }
  return v;
}

float patternHeight(int texMode, vec3 p) {
  if (texMode == 1) {
    vec3 q = floor(p * 2.4);
    return mod(q.x + q.y + q.z, 2.0);
  }
  if (texMode < 2 || texMode > 4) return 0.0;
  float sc = (texMode == 2) ? 2.0 : ((texMode == 3) ? 2.2 : 5.5);
  float n = fbm3(p * sc);
  if (texMode == 2) return 0.5 + 0.5 * sin(p.x * 2.6 + p.z * 1.9 + n * 5.2);
  if (texMode == 3) return fract(length(p.xz * vec2(1.0, 1.35)) * 7.5 + n * 3.0);
  return n;
}

vec3 evalTextureColor(int texMode, vec3 baseCol, vec3 p) {
  if (texMode == 0) return baseCol;
  float h = patternHeight(texMode, p);
  if (texMode == 1) return mix(baseCol * 0.42, baseCol * 1.06, h);
  if (texMode == 2) return mix(baseCol * 0.62, min(vec3(0.98), baseCol * 1.10), smoothstep(0.18, 0.86, h));
  if (texMode == 3) return mix(baseCol * 0.50, baseCol * 1.12, smoothstep(0.15, 0.85, h));
  return mix(baseCol * 0.72, baseCol * 1.16, h);
}

vec3 evalPlanetAlbedo(vec3 baseCol, vec3 p) {
  vec3 dir = normalize(p);
  float lat = abs(dir.y);
  float band = 0.5 + 0.5 * sin(dir.y * 16.0 + fbm3(dir * 3.5) * 2.5);
  float clouds = fbm3(dir * 4.2 + vec3(u_texSizes.w * 0.08, 0.0, 0.0));
  vec3 col = mix(baseCol * 0.76, baseCol * 1.18, band);
  if (baseCol.b > baseCol.r * 1.15 && baseCol.b > 0.25) {
    float land = smoothstep(0.50, 0.64, fbm3(dir * 3.2));
    col = mix(baseCol, vec3(0.18, 0.42, 0.20), land);
    col = mix(col, vec3(0.92, 0.94, 0.96), smoothstep(0.58, 0.78, clouds) * 0.68);
    col = mix(col, vec3(0.94, 0.96, 0.99), smoothstep(0.76, 0.92, lat));
  }
  return col;
}

vec3 evalSolarPlasma(vec3 p) {
  vec3 dir = normalize(p);
  float t = u_texSizes.w * 0.18;
  float g = fbm3(dir * 5.2 + vec3(t, -t * 0.6, t * 0.4));
  float spot = smoothstep(0.68, 0.86, fbm3(dir * 2.8 - vec3(0.0, t * 0.3, 0.0)));
  vec3 hot = mix(vec3(1.0, 0.36, 0.05), vec3(1.0, 0.90, 0.48), g);
  return mix(hot, vec3(0.45, 0.10, 0.02), spot * 0.65) * 6.0;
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

  while (sp > 0) {
    int idx = stack[--sp];
    vec4 n0 = fetchTex(u_bvhTex, idx * 2 + 0, bvhW);
    vec4 n1 = fetchTex(u_bvhTex, idx * 2 + 1, bvhW);
    if (hitAABB(ro, invD, n0.xyz, n1.xyz, res.t) >= INF) continue;

    int count = int(n1.w + 0.5);
    int leftFirst = int(n0.w + 0.5);
    if (count > 0) {
      for (int i = min(int(u_resolution.x), 0); i < count; i++) {
        int base = (leftFirst + i) * 7;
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
        if (t > 0.0008 && t < res.t) {
          res.t = t;
          res.matIdx = int(v0m.w + 0.5);
          if (anyHit) return res;
          vec3 vn0 = fetchTex(u_triTex, base + 3, triW).xyz;
          vec3 vn1 = fetchTex(u_triTex, base + 4, triW).xyz;
          vec3 vn2 = fetchTex(u_triTex, base + 5, triW).xyz;
          res.pos = ro + rd * t;
          res.normal = normalize(vn0 * (1.0 - u - v) + vn1 * u + vn2 * v);
        }
      }
    } else {
      int lIdx = leftFirst;
      int rIdx = leftFirst + 1;
      vec4 l0 = fetchTex(u_bvhTex, lIdx * 2 + 0, bvhW);
      vec4 l1 = fetchTex(u_bvhTex, lIdx * 2 + 1, bvhW);
      vec4 r0 = fetchTex(u_bvhTex, rIdx * 2 + 0, bvhW);
      vec4 r1 = fetchTex(u_bvhTex, rIdx * 2 + 1, bvhW);
      float tl = hitAABB(ro, invD, l0.xyz, l1.xyz, res.t);
      float tr = hitAABB(ro, invD, r0.xyz, r1.xyz, res.t);
      if (tl < tr) {
        if (tr < INF && sp < 23) stack[sp++] = rIdx;
        if (tl < INF && sp < 23) stack[sp++] = lIdx;
      } else {
        if (tl < INF && sp < 23) stack[sp++] = lIdx;
        if (tr < INF && sp < 23) stack[sp++] = rIdx;
      }
    }
  }
  return res;
}

vec3 evalEnvironment(vec3 rd, vec3 ro, int mode) {
  float envI = u_env.y;
  if (mode == 2) {
    vec3 sky = vec3(0.012, 0.016, 0.030);
    if (u_env.w > 0.5) {
      float u = atan(rd.z, rd.x) / (2.0 * PI) + 0.5;
      float v = acos(clamp(rd.y, -1.0, 1.0)) / PI;
      vec3 texCol = texture(u_skyTex, vec2(u, v)).rgb;
      sky = pow(texCol, vec3(1.8)) * (1.25 * envI);
    }
    vec3 toSun = -ro;
    float tClose = max(0.0, dot(toSun, rd));
    float dPerp = length(ro + rd * tClose);
    float corona = exp(-max(0.0, dPerp - 2.1) * 1.15) * 1.5 + exp(-max(0.0, dPerp - 2.1) * 0.28) * 0.25;
    return sky + vec3(1.0, 0.62, 0.22) * corona * 0.55;
  }
  if (mode == 3) {
    float t = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 base = mix(vec3(0.24, 0.26, 0.30), vec3(0.76, 0.78, 0.82), smoothstep(0.32, 0.85, t));
    float keyBox = smoothstep(0.60, 0.90, dot(rd, normalize(vec3(0.65, 0.68, 0.35))));
    float rimBox = smoothstep(0.68, 0.92, dot(rd, normalize(vec3(-0.72, 0.45, -0.52))));
    return (base + vec3(1.5, 1.45, 1.35) * keyBox + vec3(0.75, 0.88, 1.1) * rimBox) * envI;
  }
  return mix(vec3(0.06, 0.055, 0.05), vec3(0.14, 0.13, 0.12), clamp(rd.y * 0.5 + 0.5, 0.0, 1.0)) * envI;
}

void main() {
  int frame = int(u_camUp.w + 0.5);
  int mode = int(u_dof.w + 0.5);
  int maxBounces = int(clamp(u_dof.z, 1.0, 6.0));
  int matW = int(u_texSizes.z + 0.5);
  bool accumActive = u_resolution.w > 0.5;

  vec2 jitter = accumActive
    ? (fract(vec2(float(frame) * 0.754877666, float(frame) * 0.569840291)) - 0.5)
    : vec2(0.0);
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
    ro = camPos;
    rd = normalize(fwd + right * (ndc.x * aspect * tanHalf) + up * (ndc.y * tanHalf));
  }

  vec3 radiance = vec3(0.0);
  vec3 throughput = vec3(1.0);
  float firstHitDist = 500.0;

  // 延迟到主循环外统一做阴影着色（全着色器仅 2 处 traceBVH 调用，防止 D3D11 编译膨胀）
  bool needShade = false;
  vec3 shPos = vec3(0.0);
  vec3 shN = vec3(0.0, 1.0, 0.0);
  vec3 shV = vec3(0.0, 0.0, 1.0);
  vec3 shAlbedo = vec3(0.8);
  float shRough = 0.5;

  for (int bounce = min(int(u_resolution.x), 0); bounce < maxBounces; bounce++) {
    Hit hit = traceBVH(ro, rd, INF, false);

    float tFloor = INF;
    if (mode == 3 && rd.y < -1e-4) {
      float tf = (-1.0 - ro.y) / rd.y;
      if (tf > 0.001 && tf < hit.t && tf < 140.0) tFloor = tf;
    }

    if (tFloor < hit.t) {
      vec3 fp = ro + rd * tFloor;
      if (bounce == 0) firstHitDist = tFloor;
      float radial = smoothstep(2.0, 26.0, length(fp.xz));
      shPos = fp;
      shN = vec3(0.0, 1.0, 0.0);
      shV = -rd;
      shAlbedo = mix(vec3(0.78, 0.79, 0.81), vec3(0.60, 0.62, 0.66), radial);
      shRough = 0.35;
      needShade = true;
      break;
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

      vec3 reflDir = reflect(rd, ffN);
      if (frontFace) {
        vec3 envRefl = (mode == 0)
          ? mix(vec3(0.16, 0.15, 0.14), vec3(1.45, 1.35, 1.18), smoothstep(0.32, 0.90, reflDir.y))
          : evalEnvironment(reflDir, hit.pos, mode);
        vec3 toLight = normalize((mode == 0) ? (vec3(0.0, 5.18, -0.3) - hit.pos) : u_sunDir.xyz);
        float glassPow = mix(180.0, 12.0, rough);
        float spec = pow(max(dot(reflDir, toLight), 0.0), glassPow) * mix(2.8, 0.65, rough);
        radiance += throughput * (envRefl * F * 0.78 + vec3(1.0, 0.97, 0.90) * spec * max(F, 0.22));
      }
      if (sinT2 > 1.0) {
        rd = reflDir;
        ro = hit.pos + ffN * 0.004;
      } else {
        rd = normalize(refract(rd, ffN, eta));
        ro = hit.pos - ffN * 0.004;
        throughput *= (1.0 - F * 0.55) * mix(vec3(1.0), baseCol, 0.10 + rough * 0.35);
      }
      continue;
    }

    vec3 albedo = (mType == 4) ? evalPlanetAlbedo(baseCol, hit.pos) : evalTextureColor(texMode, baseCol, hit.pos);

    if (mType == 1) {
      float cosV = max(dot(-rd, ffN), 0.0);
      vec3 F = mix(albedo, vec3(1.0), pow(1.0 - cosV, 5.0));
      vec3 toLight = normalize((mode == 0) ? (vec3(0.0, 5.18, -0.3) - hit.pos) : u_sunDir.xyz);
      vec3 H = normalize(toLight - rd);
      float specPow = mix(180.0, 8.0, rough);
      float specInt = mix(1.25, 0.35, rough);
      radiance += throughput * albedo * pow(max(dot(ffN, H), 0.0), specPow) * specInt;
      if (rough > 0.30) {
        float matteMix = smoothstep(0.30, 0.95, rough) * 0.65;
        float ndl = max(dot(ffN, toLight), 0.0);
        radiance += throughput * albedo * (0.22 + 0.78 * ndl) * matteMix;
        throughput *= (1.0 - matteMix);
      }
      throughput *= F;
      ro = hit.pos + ffN * 0.004;
      rd = reflect(rd, ffN);
      continue;
    }

    shPos = hit.pos;
    shN = ffN;
    shV = -rd;
    shAlbedo = albedo;
    shRough = rough;
    needShade = true;
    break;
  }

  // 循环外唯一阴影着色阶段（仅 1 处 traceBVH 调用，彻底杜绝 HLSL 内联爆炸）
  if (needShade) {
    vec3 direct = vec3(0.0);
    vec3 ambient = vec3(0.0);
    int taps = (mode == 0) ? 4 : 1;

    for (int i = min(int(u_resolution.x), 0); i < taps; i++) {
      vec3 L = vec3(0.0, 1.0, 0.0);
      float maxT = 120.0;
      vec3 lightCol = vec3(1.0);
      float weight = 1.0;

      if (mode == 0) {
        float ox = (i == 0 || i == 2) ? -1.15 : 1.15;
        float oz = (i < 2) ? -0.72 : 0.72;
        vec3 lp = vec3(ox, 5.18, -0.3 + oz);
        vec3 toL = lp - shPos;
        float dist2 = dot(toL, toL);
        float dist = sqrt(dist2);
        L = toL / dist;
        maxT = dist - 0.05;
        float cosLight = max(-L.y, 0.0);
        float pdf = dist2 / (4.2 * 2.6 * max(cosLight, 0.05));
        lightCol = vec3(1.0, 0.94, 0.84) * (6.2 * u_sunDir.w / max(pdf, 0.20));
        weight = (cosLight > 0.05) ? 0.25 : 0.0;
      } else if (mode == 2) {
        vec3 toSun = -shPos;
        float d2 = max(dot(toSun, toSun), 1.0);
        float dist = sqrt(d2);
        L = toSun / dist;
        maxT = max(0.1, dist - 2.55);
        lightCol = vec3(1.0, 0.92, 0.78) * (u_env.x * 2.6 * (42.0 / (d2 + 12.0)));
      } else {
        L = normalize(u_sunDir.xyz);
        lightCol = vec3(1.0, 0.96, 0.89) * (u_env.x * 1.45);
      }

      float NdotL = max(dot(shN, L), 0.0);
      if (NdotL > 0.0 && weight > 0.0) {
        bool hitShadow = traceBVH(shPos + shN * 0.01, L, maxT, true).matIdx >= 0;
        if (!hitShadow) {
          vec3 H = normalize(L + shV);
          float specPow = mix(110.0, 10.0, shRough);
          float spec = pow(max(dot(shN, H), 0.0), specPow) * (1.0 - shRough * 0.75) * 0.22;
          direct += (shAlbedo * (1.0 / PI) * NdotL + vec3(spec)) * lightCol * weight;
        }
      }
    }

    if (mode == 0) {
      vec3 leftFill = vec3(0.46, 0.14, 0.08) * max(-shN.x, 0.0) * smoothstep(3.8, -5.0, shPos.x) * 0.42;
      vec3 rightFill = vec3(0.08, 0.34, 0.30) * max(shN.x, 0.0) * smoothstep(-3.8, 5.0, shPos.x) * 0.42;
      vec3 ceilFill = vec3(0.24, 0.22, 0.19) * (0.52 + 0.48 * shN.y);
      float cornerAO = mix(0.68, 1.0, smoothstep(-1.1, 0.8, shPos.y));
      ambient = shAlbedo * (ceilFill + leftFill + rightFill) * (u_sunDir.w * cornerAO);
    } else if (mode == 2) {
      ambient = shAlbedo * 0.05;
    } else {
      vec3 hemi = mix(vec3(0.28, 0.29, 0.32), vec3(0.54, 0.56, 0.60), shN.y * 0.5 + 0.5);
      ambient = shAlbedo * hemi * (u_env.y * 0.65);
    }

    radiance += throughput * (direct + ambient);
  }

  float fogD = u_env.z;
  if (fogD > 0.0005 && mode != 2 && firstHitDist < 499.0) {
    float fogFactor = 1.0 - exp(-firstHitDist * firstHitDist * fogD * 0.015);
    vec3 fogCol = (mode == 0) ? vec3(0.42, 0.39, 0.35) : vec3(0.45, 0.47, 0.50);
    radiance = mix(radiance, fogCol, clamp(fogFactor, 0.0, 0.72));
  }

  vec3 finalRad = min(radiance, vec3(10.0));
  float outDepth = clamp(firstHitDist, 0.0, 500.0);

  if (frame > 0 && accumActive) {
    vec3 prev = texture(u_prevAccum, v_uv).rgb;
    float w = 1.0 / float(frame + 1);
    finalRad = mix(prev, finalRad, w);
  }

  fragColor = vec4(finalRad, outDepth);
}
