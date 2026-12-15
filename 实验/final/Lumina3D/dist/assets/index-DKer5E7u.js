var Qt=Object.defineProperty;var te=(m,t,n)=>t in m?Qt(m,t,{enumerable:!0,configurable:!0,writable:!0,value:n}):m[t]=n;var y=(m,t,n)=>te(m,typeof t!="symbol"?t+"":t,n);(function(){const t=document.createElement("link").relList;if(t&&t.supports&&t.supports("modulepreload"))return;for(const s of document.querySelectorAll('link[rel="modulepreload"]'))e(s);new MutationObserver(s=>{for(const a of s)if(a.type==="childList")for(const r of a.addedNodes)r.tagName==="LINK"&&r.rel==="modulepreload"&&e(r)}).observe(document,{childList:!0,subtree:!0});function n(s){const a={};return s.integrity&&(a.integrity=s.integrity),s.referrerPolicy&&(a.referrerPolicy=s.referrerPolicy),s.crossOrigin==="use-credentials"?a.credentials="include":s.crossOrigin==="anonymous"?a.credentials="omit":a.credentials="same-origin",a}function e(s){if(s.ep)return;s.ep=!0;const a=n(s);fetch(s.href,a)}})();const Q=`#version 300 es
precision highp float;

out vec2 v_uv;

void main() {
  // 全屏大三角形（零顶点缓冲开销）
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  v_uv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`,ee=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec3 a_color;

uniform vec4 u_camPos;   // xyz = pos, w = halfH
uniform vec4 u_camFwd;   // xyz = fwd, w = aspect
uniform vec4 u_camRight; // xyz = right, w = isOrtho
uniform vec4 u_camUp;    // xyz = up, w = unused

out vec3 v_worldPos;
out vec3 v_normal;
out vec3 v_color;

void main() {
  v_worldPos = a_pos;
  v_normal = normalize(a_normal);
  v_color = a_color;

  vec3 rel = a_pos - u_camPos.xyz;
  float vx = dot(rel, u_camRight.xyz);
  float vy = dot(rel, u_camUp.xyz);
  float vz = dot(rel, u_camFwd.xyz);

  float halfH = u_camPos.w;
  float aspect = u_camFwd.w;
  bool isOrtho = u_camRight.w > 0.5;

  float nearP = 0.05;
  float farP = 200.0;

  if (isOrtho) {
    float nx = vx / (halfH * aspect);
    float ny = vy / halfH;
    float nz = (vz - nearP) / (farP - nearP) * 2.0 - 1.0;
    gl_Position = vec4(nx, ny, nz, 1.0);
  } else {
    float cx = vx / (halfH * aspect);
    float cy = vy / halfH;
    float cz = ((farP + nearP) * vz - 2.0 * farP * nearP) / (farP - nearP);
    gl_Position = vec4(cx, cy, cz, vz);
  }
}
`,ne=`#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_color;

uniform vec4 u_camPos;
uniform vec4 u_sunDir;
uniform vec4 u_env; // x = sunIntensity, y = envIntensity, z = mode, w = exposure

out vec4 fragColor;

vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_camPos.xyz - v_worldPos);
  if (dot(N, V) < 0.0) N = -N;

  int mode = int(u_env.z + 0.5);
  vec3 L = (mode == 0)
    ? normalize(vec3(0.0, 5.18, -0.3) - v_worldPos)
    : ((mode == 2) ? normalize(-v_worldPos + vec3(1e-4)) : normalize(u_sunDir.xyz));

  float ndl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 42.0) * 0.25;

  vec3 amb = mix(vec3(0.18, 0.17, 0.16), vec3(0.38, 0.36, 0.34), N.y * 0.5 + 0.5);
  vec3 col = v_color * (amb + vec3(1.0, 0.96, 0.90) * ndl * 0.95) + vec3(spec);
  col = acesToneMap(col * u_env.w);
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}
`,Bt=`#version 300 es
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
`,Lt=`#version 300 es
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
`,se=`#version 300 es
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
`,ae=`#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform vec2 u_resolution;
uniform vec4 u_seaMountains[6]; // [0].x=seaY, [0].y=seaVisible; [1..5]=(x,z,height,radius)

const mat2 ROT2 = mat2(0.80, -0.60, 0.60, 0.80);
const float WORLD_HALF = 700.0;
const float H_MIN = -40.0;
const float H_SPAN = 180.0;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

vec3 noised(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = hash21(i + vec2(0.0, 0.0));
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = a - b - c + d;
  return vec3(
    k0 + k1 * u.x + k2 * u.y + k3 * u.x * u.y,
    du * vec2(k1 + k3 * u.y, k2 + k3 * u.x)
  );
}

float erodedFbm(vec2 x, int octaves) {
  vec2 p = x;
  float h = 0.0;
  float a = 0.5;
  vec2 d = vec2(0.0);
  for (int i = min(int(u_resolution.x), 0); i < 8; i++) {
    if (i >= octaves) break;
    vec3 n = noised(p);
    d += n.yz;
    h += a * n.x / (1.0 + dot(d, d));
    p = ROT2 * p * 2.02 + vec2(17.3, 11.9);
    a *= 0.48;
  }
  return h;
}

float terrainHeight(vec2 xz) {
  vec2 q = xz * 0.0095 + vec2(2.35, -1.45);
  float baseF = erodedFbm(q, 8);
  float ridgeF = erodedFbm(xz * 0.022 + vec2(-3.2, 4.7), 6);
  float rangeH = pow(max(baseF, 0.0), 1.38) * 92.0 + ridgeF * 15.0 - 16.5;

  vec2 bayCenter = vec2(8.0, -42.0);
  vec2 bd = (xz - bayCenter) * vec2(0.0112, 0.0076);
  float bayMask = exp(-dot(bd, bd) * 1.28);

  vec2 camZone = (xz - vec2(0.0, 12.0)) * vec2(0.022, 0.020);
  float camBay = exp(-dot(camZone, camZone) * 1.8);

  float sunCorridor = exp(-pow((xz.x - 16.0) / 56.0, 2.0)) * smoothstep(-60.0, -160.0, xz.y);
  float distBoost = smoothstep(-80.0, -280.0, xz.y) * 12.0 * (1.0 - 0.65 * sunCorridor);
  float sideBoost = smoothstep(42.0, 165.0, abs(xz.x)) * 12.0;

  float mountainField = (rangeH + distBoost + sideBoost) * (1.0 - 0.42 * sunCorridor);
  float h = mix(mountainField, -7.8 + (baseF - 0.35) * 4.2, clamp(bayMask * 0.95 + camBay * 0.85, 0.0, 0.98));

  vec4 m1 = u_seaMountains[1];
  if (m1.z > 0.001) {
    vec2 d1 = (xz - m1.xy) / max(m1.w, 1.0);
    vec2 s1 = vec2(d1.x * 0.84 + d1.y * 0.26, d1.y * 1.06 - d1.x * 0.18);
    float env1 = exp(-dot(s1, s1) * 1.02);
    if (env1 > 0.005) {
      float crag1 = erodedFbm(xz * 0.032 + vec2(4.1, 2.3), 8);
      h = max(h, -6.2 + m1.z * env1 * (0.42 + 1.08 * crag1));
    }
  }

  vec4 m2 = u_seaMountains[2];
  if (m2.z > 0.001) {
    vec2 d2 = (xz - m2.xy) / max(m2.w, 1.0);
    vec2 s2 = vec2(d2.x * 0.95 - d2.y * 0.22, d2.y * 1.15 + d2.x * 0.15);
    float env2 = exp(-dot(s2, s2) * 1.20);
    if (env2 > 0.005) {
      float crag2 = erodedFbm(xz * 0.044 + vec2(9.2, 1.7), 8);
      h = max(h, -5.2 + m2.z * env2 * (0.38 + 1.05 * crag2));
    }
  }

  for (int i = min(int(u_resolution.x), 0) + 3; i <= 5; i++) {
    vec4 m = u_seaMountains[i];
    if (m.z <= 0.001) continue;
    vec2 dm = (xz - m.xy) / max(m.w, 1.0);
    float envm = exp(-dot(dm, dm) * 0.95);
    if (envm > 0.01) {
      float cragm = erodedFbm(xz * 0.022 + vec2(float(i) * 3.1, float(i) * 1.7), 6);
      h = max(h, -6.0 + m.z * envm * (0.42 + 1.05 * cragm));
    }
  }

  return h;
}

void main() {
  vec2 xz = (v_uv * 2.0 - 1.0) * WORLD_HALF;
  float eps = 0.75;
  float h0 = terrainHeight(xz);
  float hx = terrainHeight(xz + vec2(eps, 0.0));
  float hz = terrainHeight(xz + vec2(0.0, eps));
  vec3 N = normalize(vec3(-(hx - h0), eps, -(hz - h0)));
  float hNorm = clamp((h0 - H_MIN) / H_SPAN, 0.0, 1.0);
  fragColor = vec4(hNorm, N * 0.5 + 0.5);
}
`,Ut=`#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform sampler2D u_albedoTex;
uniform vec2 u_texelSize;
uniform vec4 u_params; // x = stepSize (1, 2, 4, 8), y = strength (0..1), z = passIdx (0..3), w = lastPassIdx (3)

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 readSignal(vec2 uv, float passIdx, out float depth, out vec3 alb, out float isSpec) {
  vec4 s = texture(u_inputTex, uv);
  vec4 a = texture(u_albedoTex, uv);
  depth = s.a;
  alb = max(a.rgb, vec3(0.04));
  isSpec = a.a;
  if (passIdx < 0.5 && isSpec < 0.5) {
    return s.rgb / alb;
  }
  return s.rgb;
}

void main() {
  float stepSize = u_params.x;
  float strength = u_params.y;
  float passIdx = u_params.z;
  float lastPass = u_params.w;

  float centerDepth, centerSpec;
  vec3 centerAlb;
  vec3 center = readSignal(v_uv, passIdx, centerDepth, centerAlb, centerSpec);

  if (strength <= 0.01) {
    vec3 finalCol = (passIdx >= lastPass - 0.5 && centerSpec < 0.5) ? (center * centerAlb) : center;
    fragColor = vec4(finalCol, centerDepth);
    return;
  }

  // 镜面/玻璃像素：第 0 遍做萤火虫钳位 + 窄色彩保边双边，第 1 遍再做一次窄色彩步长 2 双边
  // 跳过第 2~3 遍大半径模糊，从而在去除水晶球/金属颗粒的同时保留锐利倒影与折射轮廓
  if (centerSpec > 0.5) {
    vec3 base = min(center, vec3(12.0));
    if (passIdx >= 1.5) {
      fragColor = vec4(base, centerDepth);
      return;
    }

    vec3 refSpec = base;
    vec3 cMin = vec3(0.0);
    vec3 cMax = vec3(12.0);
    if (passIdx < 0.5) {
      vec3 m1 = vec3(0.0);
      vec3 m2 = vec3(0.0);
      float ws = 0.0;
      for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
          float sd, ss; vec3 sa;
          vec3 c = min(readSignal(v_uv + vec2(float(dx), float(dy)) * u_texelSize, passIdx, sd, sa, ss), vec3(12.0));
          if (ss < 0.5) continue;
          float dErr = abs(sd - centerDepth) / max(centerDepth, 0.15);
          float wd = exp(-dErr * 28.0);
          m1 += c * wd; m2 += c * c * wd; ws += wd;
        }
      }
      if (ws > 0.5) {
        vec3 meanS = m1 / ws;
        vec3 stdS = sqrt(max(m2 / ws - meanS * meanS, vec3(0.0)));
        float k = mix(2.2, 1.35, strength);
        cMin = max(vec3(0.0), meanS - stdS * k);
        cMax = meanS + stdS * k;
        base = clamp(base, cMin, cMax);
        refSpec = mix(base, meanS, strength * 0.45);
      }
    }

    // 窄色彩保边双边权重：反射/折射高对比边缘权重骤降，平滑噪点区域被抹平
    float sigSpec = (passIdx < 0.5) ? mix(0.28, 0.68, strength) : mix(0.20, 0.48, strength);
    float inv2SigS = 1.0 / (2.0 * sigSpec * sigSpec);
    vec3 accS = base * 0.28;
    float wSumS = 0.28;

    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        if (dx == 0 && dy == 0) continue;
        float kW = ((dx == 0 || dy == 0) ? 0.12 : 0.06);
        vec2 off = vec2(float(dx), float(dy)) * u_texelSize * stepSize;
        float sd, ss; vec3 sa;
        vec3 c = min(readSignal(v_uv + off, passIdx, sd, sa, ss), vec3(12.0));
        if (ss < 0.5) continue;
        if (passIdx < 0.5) c = clamp(c, cMin, cMax);

        float dErr = abs(sd - centerDepth) / max(centerDepth, 0.15);
        float wd = exp(-dErr * 28.0);

        vec3 diff = (c - refSpec) / (vec3(0.18) + max(refSpec, c));
        float wc = exp(-dot(diff, diff) * inv2SigS);

        float lDiff = abs(luma(c) - luma(refSpec)) / (0.16 + max(luma(c), luma(refSpec)));
        float wl = exp(-lDiff * lDiff * inv2SigS * 0.9);

        float w = kW * wd * wc * wl;
        accS += c * w;
        wSumS += w;
      }
    }

    float blendS = (passIdx < 0.5) ? (strength * 0.96) : (strength * 0.80);
    vec3 outSpec = mix(base, accS / max(wSumS, 1e-4), blendS);
    fragColor = vec4(outSpec, centerDepth);
    return;
  }

  // 漫反射像素第 0 遍：深度+反照率加权 3x3 方差钳位去萤火虫
  vec3 refCol = center;
  vec3 clampMin = vec3(0.0);
  vec3 clampMax = vec3(18.0);
  if (passIdx < 0.5) {
    vec3 m1 = vec3(0.0);
    vec3 m2 = vec3(0.0);
    float wSum3 = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        float sd, ss; vec3 sa;
        vec3 c = min(readSignal(v_uv + vec2(float(dx), float(dy)) * u_texelSize, passIdx, sd, sa, ss), vec3(18.0));
        if (ss > 0.5) continue;
        float dErr = abs(sd - centerDepth) / max(centerDepth, 0.18);
        float aErr = length(sa - centerAlb);
        float wd = exp(-dErr * 18.0 - aErr * 10.0);
        m1 += c * wd; m2 += c * c * wd; wSum3 += wd;
      }
    }
    if (wSum3 > 1e-4) {
      vec3 mean3 = m1 / wSum3;
      vec3 std3 = sqrt(max(m2 / wSum3 - mean3 * mean3, vec3(0.0)));
      float k = mix(1.9, 1.1, strength);
      clampMin = max(vec3(0.0), mean3 - std3 * k);
      clampMax = mean3 + std3 * k;
      center = clamp(center, clampMin, clampMax);
      refCol = mix(center, mean3, strength * 0.72);
    }
  }

  // 4 遍扩展 À-Trous（步长 1, 2, 4, 8）：对解调后的纯光照做大半径保边平滑
  float sigmaC = mix(0.38, 1.15, strength) * (1.0 + passIdx * 0.22);
  float inv2SigC = 1.0 / (2.0 * sigmaC * sigmaC);
  float depthK = mix(22.0, 14.0, strength);

  vec3 acc = center * 0.25;
  float wSum = 0.25;

  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      if (dx == 0 && dy == 0) continue;
      float ws = ((dx == 0 || dy == 0) ? 0.125 : 0.0625);
      vec2 off = vec2(float(dx), float(dy)) * u_texelSize * stepSize;
      float sd, ss; vec3 sa;
      vec3 c = readSignal(v_uv + off, passIdx, sd, sa, ss);
      if (ss > 0.5) continue;
      if (passIdx < 0.5) c = clamp(c, clampMin, clampMax);

      float dErr = abs(sd - centerDepth) / max(centerDepth, 0.18);
      float wd = exp(-dErr * depthK);

      float aErr = length(sa - centerAlb);
      float wa = exp(-aErr * 8.0);

      vec3 diff = (c - refCol) / (vec3(0.35) + max(refCol, c));
      float wc = exp(-dot(diff, diff) * inv2SigC);

      float lumDiff = abs(luma(c) - luma(refCol)) / (0.30 + max(luma(c), luma(refCol)));
      float wl = exp(-lumDiff * lumDiff * inv2SigC * 0.75);

      float w = ws * wd * wa * wc * wl;
      acc += c * w;
      wSum += w;
    }
  }

  vec3 filtered = mix(center, acc / max(wSum, 1e-4), strength);
  vec3 outCol = (passIdx >= lastPass - 0.5) ? (filtered * centerAlb) : filtered;
  fragColor = vec4(outCol, centerDepth);
}
`,ie=`#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_accumTex;
uniform vec2 u_texelSize;
uniform vec4 u_post; // x = exposure, y = bloomStrength, z = vignetteStrength, w = styleMode (0..4)

vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 sampleToneMapped(vec2 uv) {
  vec3 hdr = texture(u_accumTex, uv).rgb * u_post.x;
  vec3 col = acesToneMap(hdr);
  return pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
}

float sampleDepthEdge(vec2 uv, vec2 stepUv) {
  float dL = texture(u_accumTex, uv - vec2(stepUv.x, 0.0)).a;
  float dR = texture(u_accumTex, uv + vec2(stepUv.x, 0.0)).a;
  float dD = texture(u_accumTex, uv - vec2(0.0, stepUv.y)).a;
  float dU = texture(u_accumTex, uv + vec2(0.0, stepUv.y)).a;
  float dC = max(texture(u_accumTex, uv).a, 0.25);
  float gx = abs(dR - dL) / dC;
  float gy = abs(dU - dD) / dC;
  return sqrt(gx * gx + gy * gy);
}

float sampleLumaEdge(vec2 uv, vec2 stepUv) {
  float lL = luma(sampleToneMapped(uv - vec2(stepUv.x, 0.0)));
  float lR = luma(sampleToneMapped(uv + vec2(stepUv.x, 0.0)));
  float lD = luma(sampleToneMapped(uv - vec2(0.0, stepUv.y)));
  float lU = luma(sampleToneMapped(uv + vec2(0.0, stepUv.y)));
  float dx = lR - lL;
  float dy = lU - lD;
  return sqrt(dx * dx + dy * dy);
}

float bayer4x4(ivec2 p) {
  int x = p.x & 3;
  int y = p.y & 3;
  int b0 = ((x ^ y) & 1);
  int b1 = (y & 1);
  int b2 = (((x >> 1) ^ (y >> 1)) & 1);
  int b3 = ((y >> 1) & 1);
  float v = float((b0 << 3) | (b1 << 2) | (b2 << 1) | b3);
  return (v + 0.5) / 16.0 - 0.5;
}

vec3 kuwaharaFilter(vec2 uv, vec2 stepUv) {
  vec3 mean[4];
  vec3 sqMean[4];
  for (int k = 0; k < 4; k++) {
    mean[k] = vec3(0.0);
    sqMean[k] = vec3(0.0);
  }
  const int R = 3;
  float invN = 1.0 / float((R + 1) * (R + 1));

  for (int dy = -R; dy <= 0; dy++) {
    for (int dx = -R; dx <= 0; dx++) {
      vec3 c = sampleToneMapped(uv + vec2(float(dx), float(dy)) * stepUv);
      mean[0] += c; sqMean[0] += c * c;
    }
  }
  for (int dy = -R; dy <= 0; dy++) {
    for (int dx = 0; dx <= R; dx++) {
      vec3 c = sampleToneMapped(uv + vec2(float(dx), float(dy)) * stepUv);
      mean[1] += c; sqMean[1] += c * c;
    }
  }
  for (int dy = 0; dy <= R; dy++) {
    for (int dx = -R; dx <= 0; dx++) {
      vec3 c = sampleToneMapped(uv + vec2(float(dx), float(dy)) * stepUv);
      mean[2] += c; sqMean[2] += c * c;
    }
  }
  for (int dy = 0; dy <= R; dy++) {
    for (int dx = 0; dx <= R; dx++) {
      vec3 c = sampleToneMapped(uv + vec2(float(dx), float(dy)) * stepUv);
      mean[3] += c; sqMean[3] += c * c;
    }
  }

  float minVar = 1e9;
  vec3 bestCol = mean[0] * invN;
  for (int k = 0; k < 4; k++) {
    vec3 m = mean[k] * invN;
    vec3 v = abs(sqMean[k] * invN - m * m);
    float s2 = v.r + v.g + v.b;
    if (s2 < minVar) {
      minVar = s2;
      bestCol = m;
    }
  }
  return bestCol;
}

void main() {
  int style = int(u_post.w + 0.5);
  vec4 raw = texture(u_accumTex, v_uv);
  vec3 hdr = raw.rgb;

  // 高光泛光（仅写实与卡通保留）
  float bloomStr = u_post.y;
  if (bloomStr > 0.005 && (style == 0 || style == 2)) {
    vec3 bloom = vec3(0.0);
    float wSum = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec2 off = vec2(float(dx), float(dy)) * u_texelSize * 3.5;
        vec3 s = texture(u_accumTex, v_uv + off).rgb;
        float lum = luma(s);
        float soft = smoothstep(0.95, 2.6, lum);
        float w = (dx == 0 && dy == 0) ? 4.0 : ((dx == 0 || dy == 0) ? 2.0 : 1.0);
        bloom += s * soft * w;
        wSum += w;
      }
    }
    hdr += (bloom / wSum) * bloomStr;
  }

  vec3 col = pow(acesToneMap(hdr * u_post.x), vec3(1.0 / 2.2));

  if (style == 1) {
    // 像素风：低分辨率量化 + 4x4 Bayer 抖动 + 调色板量化 + 深度描边
    vec2 res = 1.0 / max(u_texelSize, vec2(1e-5));
    float targetH = 180.0;
    float targetW = max(160.0, floor(targetH * (res.x / res.y)));
    vec2 grid = vec2(targetW, targetH);
    vec2 cell = floor(v_uv * grid);
    vec2 qUv = (cell + 0.5) / grid;
    vec3 c = sampleToneMapped(qUv);
    float dither = bayer4x4(ivec2(cell)) * 0.11;
    c = floor(clamp(c + dither, 0.0, 1.0) * 6.0 + 0.5) / 6.0;
    float dEdge = sampleDepthEdge(qUv, 1.0 / grid);
    if (dEdge > 0.14) c *= 0.35;
    col = c;
  } else if (style == 2) {
    // 卡通渲染：3 阶色带量化 + 深度与亮度双边缘描边
    float lum = max(luma(col), 1e-4);
    float band = (lum < 0.28) ? 0.22 : ((lum < 0.62) ? 0.58 : 0.94);
    vec3 toon = clamp((col / lum) * band, 0.0, 1.0);
    toon = mix(vec3(luma(toon)), toon, 1.18);
    float dEdge = sampleDepthEdge(v_uv, u_texelSize * 1.4);
    float lEdge = sampleLumaEdge(v_uv, u_texelSize * 1.4);
    float outline = smoothstep(0.10, 0.26, dEdge) + smoothstep(0.24, 0.45, lEdge) * 0.65;
    col = mix(toon, vec3(0.08, 0.09, 0.11), clamp(outline, 0.0, 0.92));
  } else if (style == 3) {
    // 油画：Kuwahara 4 象限最小方差保边滤波 + 轻微色彩提纯
    vec3 oil = kuwaharaFilter(v_uv, u_texelSize * 1.25);
    float lum = luma(oil);
    col = clamp(mix(vec3(lum), oil, 1.15), 0.0, 1.0);
  } else if (style == 4) {
    // 水墨：宣纸留白 + 远淡近浓 + 飞白边缘 + 亮部朱砂点缀
    float depth = raw.a;
    float farFade = clamp(1.0 - exp(-depth * 0.032), 0.0, 0.85);
    float lum = luma(col);
    float ink = mix(smoothstep(0.05, 0.88, lum), 0.96, farFade * 0.62);
    float grain = (hash21(floor(v_uv / u_texelSize * 0.5)) - 0.5) * 0.045;
    float dEdge = sampleDepthEdge(v_uv, u_texelSize * 1.5);
    float lEdge = sampleLumaEdge(v_uv, u_texelSize * 1.5);
    float jitter = hash21(floor(v_uv * 220.0));
    float stroke = smoothstep(0.11, 0.30, dEdge + lEdge * 0.45) * (0.55 + 0.45 * jitter);
    vec3 paper = vec3(0.955, 0.940, 0.905) + grain;
    vec3 darkInk = vec3(0.12, 0.13, 0.14);
    vec3 wash = mix(darkInk, paper, clamp(ink, 0.0, 1.0));
    wash = mix(wash, darkInk, clamp(stroke * 0.72, 0.0, 0.85));
    // 极亮太阳/光源处点缀朱砂红
    float rawLum = luma(raw.rgb * u_post.x);
    float sunSpot = smoothstep(2.2, 4.5, rawLum) * smoothstep(0.15, 0.35, raw.r - raw.b * 0.5);
    col = mix(wash, vec3(0.82, 0.17, 0.12), clamp(sunSpot, 0.0, 0.92));
  } else {
    // 写实：柔和暗角
    vec2 centered = v_uv - 0.5;
    float vig = 1.0 - dot(centered, centered) * u_post.z;
    col *= clamp(vig, 0.75, 1.0);
  }

  fragColor = vec4(col, 1.0);
}
`;function X(m,t,n,e,s,a,r,c){m.push(n[0],n[1],n[2],e[0],e[1],e[2],s[0],s[1],s[2]),t.push(a[0],a[1],a[2],r[0],r[1],r[2],c[0],c[1],c[2])}function tt(m){const t=Math.sqrt(m[0]*m[0]+m[1]*m[1]+m[2]*m[2])||1;return[m[0]/t,m[1]/t,m[2]/t]}function ut(m,t){return[m[1]*t[2]-m[2]*t[1],m[2]*t[0]-m[0]*t[2],m[0]*t[1]-m[1]*t[0]]}function oe(m=44,t=44){const n=[],e=[],s=[];for(let r=0;r<m;r++){s[r]=[];for(let c=0;c<t;c++){const i=c*2/(t-1)-1,o=r*2/(m-1)-1,u=Math.sqrt(i*i+o*o);s[r][c]=u===0?1:Math.sin(Math.PI*u)/(Math.PI*u)}}const a=(r,c)=>{const i=Math.sqrt(r*r+c*c);let o=0;return i>1e-6&&(o=(Math.PI*i*Math.cos(Math.PI*i)-Math.sin(Math.PI*i))/(Math.PI*i*i)),i>1e-6?tt([-o*r/i,1,-o*c/i]):[0,1,0]};for(let r=0;r<m-1;r++)for(let c=0;c<t-1;c++){const i=c*2/(t-1)-1,o=(c+1)*2/(t-1)-1,u=r*2/(m-1)-1,h=(r+1)*2/(m-1)-1,l=[i,s[r][c],u],d=[o,s[r][c+1],u],f=[o,s[r+1][c+1],h],p=[i,s[r+1][c],h];X(n,e,l,p,f,a(i,u),a(i,h),a(o,h)),X(n,e,l,f,d,a(i,u),a(o,h),a(o,u))}return{positions:n,normals:e}}function re(m=180,t=28){const n=[],e=[],i=2*Math.PI*2,o=u=>{const h=1.35+Math.cos(3*u);return[h*Math.cos(u),-Math.sin(3*u),h*Math.sin(u)]};for(let u=0;u<m;u++){const h=i*u/m,l=i*(u+1)/m,d=o(h),f=o(l),p=1e-4,x=tt([o(h+p)[0]-o(h-p)[0],o(h+p)[1]-o(h-p)[1],o(h+p)[2]-o(h-p)[2]]),v=tt([o(l+p)[0]-o(l-p)[0],o(l+p)[1]-o(l-p)[1],o(l+p)[2]-o(l-p)[2]]),g=Math.abs(x[1])>.95?[1,0,0]:[0,1,0],b=Math.abs(v[1])>.95?[1,0,0]:[0,1,0],_=tt(ut(x,g)),T=ut(x,_),E=tt(ut(v,b)),S=ut(v,E);for(let M=0;M<t;M++){const C=2*Math.PI*M/t,F=2*Math.PI*(M+1)/t,A=(q,V,$,O)=>{const D=Math.cos(O),W=Math.sin(O),Y=V[0]*D+$[0]*W,Z=V[1]*D+$[1]*W,K=V[2]*D+$[2]*W;return{p:[q[0]+Y*.4,q[1]+Z*.4,q[2]+K*.4],n:[Y,Z,K]}},P=A(d,_,T,C),w=A(d,_,T,F),I=A(f,E,S,F),z=A(f,E,S,C);X(n,e,P.p,w.p,I.p,P.n,w.n,I.n),X(n,e,P.p,I.p,z.p,P.n,I.n,z.n)}}return me(n,e,2.6)}const ce=[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,3,16,17,18,7,19,20,21,11,22,23,24,15,25,26,27,18,28,29,30,21,31,32,33,24,34,35,36,27,37,38,39,30,40,41,0,33,42,43,4,36,44,45,8,39,46,47,12,12,13,14,15,48,49,50,51,52,53,54,55,56,57,58,59,15,25,26,27,51,60,61,62,55,63,64,65,59,66,67,68,27,37,38,39,62,69,70,71,65,72,73,74,68,75,76,77,39,46,47,12,71,78,79,48,74,80,81,52,77,82,83,56,56,57,58,59,84,85,86,87,88,89,90,91,92,93,94,95,59,66,67,68,87,96,97,98,91,99,100,101,95,102,103,104,68,75,76,77,98,105,106,107,101,108,109,110,104,111,112,113,77,82,83,56,107,114,115,84,110,116,117,88,113,118,119,92,120,121,122,123,124,125,126,127,128,129,130,131,132,133,134,135,123,136,137,120,127,138,139,124,131,140,141,128,135,142,143,132,132,133,134,135,144,145,146,147,148,149,150,151,68,152,153,154,135,142,143,132,147,155,156,144,151,157,158,148,154,159,160,68,161,162,163,164,165,166,167,168,169,170,171,172,173,174,175,176,164,177,178,161,168,179,180,165,172,181,182,169,176,183,184,173,173,174,175,176,185,186,187,188,189,190,191,192,193,194,195,196,176,183,184,173,188,197,198,185,192,199,200,189,196,201,202,193,203,203,203,203,204,205,206,207,208,208,208,208,209,210,211,212,203,203,203,203,207,213,214,215,208,208,208,208,212,216,217,218,203,203,203,203,215,219,220,221,208,208,208,208,218,222,223,224,203,203,203,203,221,225,226,204,208,208,208,208,224,227,228,209,209,210,211,212,229,230,231,232,233,234,235,236,237,238,239,240,212,216,217,218,232,241,242,243,236,244,245,246,240,247,248,249,218,222,223,224,243,250,251,252,246,253,254,255,249,256,257,258,224,227,228,209,252,259,260,229,255,261,262,233,258,263,264,237,265,265,265,265,266,267,268,269,270,271,272,273,92,119,118,113,265,265,265,265,269,274,275,276,273,277,278,279,113,112,111,104,265,265,265,265,276,280,281,282,279,283,284,285,104,103,102,95,265,265,265,265,282,286,287,266,285,288,289,270,95,94,93,92],Et=[1.4,0,2.4,1.4,-.784,2.4,.784,-1.4,2.4,0,-1.4,2.4,1.3375,0,2.53125,1.3375,-.749,2.53125,.749,-1.3375,2.53125,0,-1.3375,2.53125,1.4375,0,2.53125,1.4375,-.805,2.53125,.805,-1.4375,2.53125,0,-1.4375,2.53125,1.5,0,2.4,1.5,-.84,2.4,.84,-1.5,2.4,0,-1.5,2.4,-.784,-1.4,2.4,-1.4,-.784,2.4,-1.4,0,2.4,-.749,-1.3375,2.53125,-1.3375,-.749,2.53125,-1.3375,0,2.53125,-.805,-1.4375,2.53125,-1.4375,-.805,2.53125,-1.4375,0,2.53125,-.84,-1.5,2.4,-1.5,-.84,2.4,-1.5,0,2.4,-1.4,.784,2.4,-.784,1.4,2.4,0,1.4,2.4,-1.3375,.749,2.53125,-.749,1.3375,2.53125,0,1.3375,2.53125,-1.4375,.805,2.53125,-.805,1.4375,2.53125,0,1.4375,2.53125,-1.5,.84,2.4,-.84,1.5,2.4,0,1.5,2.4,.784,1.4,2.4,1.4,.784,2.4,.749,1.3375,2.53125,1.3375,.749,2.53125,.805,1.4375,2.53125,1.4375,.805,2.53125,.84,1.5,2.4,1.5,.84,2.4,1.75,0,1.875,1.75,-.98,1.875,.98,-1.75,1.875,0,-1.75,1.875,2,0,1.35,2,-1.12,1.35,1.12,-2,1.35,0,-2,1.35,2,0,.9,2,-1.12,.9,1.12,-2,.9,0,-2,.9,-.98,-1.75,1.875,-1.75,-.98,1.875,-1.75,0,1.875,-1.12,-2,1.35,-2,-1.12,1.35,-2,0,1.35,-1.12,-2,.9,-2,-1.12,.9,-2,0,.9,-1.75,.98,1.875,-.98,1.75,1.875,0,1.75,1.875,-2,1.12,1.35,-1.12,2,1.35,0,2,1.35,-2,1.12,.9,-1.12,2,.9,0,2,.9,.98,1.75,1.875,1.75,.98,1.875,1.12,2,1.35,2,1.12,1.35,1.12,2,.9,2,1.12,.9,2,0,.45,2,-1.12,.45,1.12,-2,.45,0,-2,.45,1.5,0,.225,1.5,-.84,.225,.84,-1.5,.225,0,-1.5,.225,1.5,0,.15,1.5,-.84,.15,.84,-1.5,.15,0,-1.5,.15,-1.12,-2,.45,-2,-1.12,.45,-2,0,.45,-.84,-1.5,.225,-1.5,-.84,.225,-1.5,0,.225,-.84,-1.5,.15,-1.5,-.84,.15,-1.5,0,.15,-2,1.12,.45,-1.12,2,.45,0,2,.45,-1.5,.84,.225,-.84,1.5,.225,0,1.5,.225,-1.5,.84,.15,-.84,1.5,.15,0,1.5,.15,1.12,2,.45,2,1.12,.45,.84,1.5,.225,1.5,.84,.225,.84,1.5,.15,1.5,.84,.15,-1.6,0,2.025,-1.6,-.3,2.025,-1.5,-.3,2.25,-1.5,0,2.25,-2.3,0,2.025,-2.3,-.3,2.025,-2.5,-.3,2.25,-2.5,0,2.25,-2.7,0,2.025,-2.7,-.3,2.025,-3,-.3,2.25,-3,0,2.25,-2.7,0,1.8,-2.7,-.3,1.8,-3,-.3,1.8,-3,0,1.8,-1.5,.3,2.25,-1.6,.3,2.025,-2.5,.3,2.25,-2.3,.3,2.025,-3,.3,2.25,-2.7,.3,2.025,-3,.3,1.8,-2.7,.3,1.8,-2.7,0,1.575,-2.7,-.3,1.575,-3,-.3,1.35,-3,0,1.35,-2.5,0,1.125,-2.5,-.3,1.125,-2.65,-.3,.9375,-2.65,0,.9375,-2,-.3,.9,-1.9,-.3,.6,-1.9,0,.6,-3,.3,1.35,-2.7,.3,1.575,-2.65,.3,.9375,-2.5,.3,1.125,-1.9,.3,.6,-2,.3,.9,1.7,0,1.425,1.7,-.66,1.425,1.7,-.66,.6,1.7,0,.6,2.6,0,1.425,2.6,-.66,1.425,3.1,-.66,.825,3.1,0,.825,2.3,0,2.1,2.3,-.25,2.1,2.4,-.25,2.025,2.4,0,2.025,2.7,0,2.4,2.7,-.25,2.4,3.3,-.25,2.4,3.3,0,2.4,1.7,.66,.6,1.7,.66,1.425,3.1,.66,.825,2.6,.66,1.425,2.4,.25,2.025,2.3,.25,2.1,3.3,.25,2.4,2.7,.25,2.4,2.8,0,2.475,2.8,-.25,2.475,3.525,-.25,2.49375,3.525,0,2.49375,2.9,0,2.475,2.9,-.15,2.475,3.45,-.15,2.5125,3.45,0,2.5125,2.8,0,2.4,2.8,-.15,2.4,3.2,-.15,2.4,3.2,0,2.4,3.525,.25,2.49375,2.8,.25,2.475,3.45,.15,2.5125,2.9,.15,2.475,3.2,.15,2.4,2.8,.15,2.4,0,0,3.15,.8,0,3.15,.8,-.45,3.15,.45,-.8,3.15,0,-.8,3.15,0,0,2.85,.2,0,2.7,.2,-.112,2.7,.112,-.2,2.7,0,-.2,2.7,-.45,-.8,3.15,-.8,-.45,3.15,-.8,0,3.15,-.112,-.2,2.7,-.2,-.112,2.7,-.2,0,2.7,-.8,.45,3.15,-.45,.8,3.15,0,.8,3.15,-.2,.112,2.7,-.112,.2,2.7,0,.2,2.7,.45,.8,3.15,.8,.45,3.15,.112,.2,2.7,.2,.112,2.7,.4,0,2.55,.4,-.224,2.55,.224,-.4,2.55,0,-.4,2.55,1.3,0,2.55,1.3,-.728,2.55,.728,-1.3,2.55,0,-1.3,2.55,1.3,0,2.4,1.3,-.728,2.4,.728,-1.3,2.4,0,-1.3,2.4,-.224,-.4,2.55,-.4,-.224,2.55,-.4,0,2.55,-.728,-1.3,2.55,-1.3,-.728,2.55,-1.3,0,2.55,-.728,-1.3,2.4,-1.3,-.728,2.4,-1.3,0,2.4,-.4,.224,2.55,-.224,.4,2.55,0,.4,2.55,-1.3,.728,2.55,-.728,1.3,2.55,0,1.3,2.55,-1.3,.728,2.4,-.728,1.3,2.4,0,1.3,2.4,.224,.4,2.55,.4,.224,2.55,.728,1.3,2.55,1.3,.728,2.55,.728,1.3,2.4,1.3,.728,2.4,0,0,0,1.425,0,0,1.425,.798,0,.798,1.425,0,0,1.425,0,1.5,0,.075,1.5,.84,.075,.84,1.5,.075,0,1.5,.075,-.798,1.425,0,-1.425,.798,0,-1.425,0,0,-.84,1.5,.075,-1.5,.84,.075,-1.5,0,.075,-1.425,-.798,0,-.798,-1.425,0,0,-1.425,0,-1.5,-.84,.075,-.84,-1.5,.075,0,-1.5,.075,.798,-1.425,0,1.425,-.798,0,.84,-1.5,.075,1.5,-.84,.075];function Ot(m,t,n){const e=1-m;t[0]=e*e*e,t[1]=3*m*e*e,t[2]=3*m*m*e,t[3]=m*m*m,n[0]=-3*e*e,n[1]=3*e*e-6*m*e,n[2]=6*m*e-3*m*m,n[3]=3*m*m}function Pt(m,t,n){const e=[0,0,0,0],s=[0,0,0,0],a=[0,0,0,0],r=[0,0,0,0];Ot(t,e,s),Ot(n,a,r);const c=[0,0,0],i=[0,0,0],o=[0,0,0];for(let h=0;h<4;h++)for(let l=0;l<4;l++){const d=m[h][l],f=e[h]*a[l],p=s[h]*a[l],x=e[h]*r[l];c[0]+=d[0]*f,c[1]+=d[1]*f,c[2]+=d[2]*f,i[0]+=d[0]*p,i[1]+=d[1]*p,i[2]+=d[2]*p,o[0]+=d[0]*x,o[1]+=d[1]*x,o[2]+=d[2]*x}let u=ut(i,o);return u[0]*c[0]+u[1]*c[1]+u[2]*c[2]<0&&(u=[-u[0],-u[1],-u[2]]),{p:c,n:tt(u)}}function le(m=12){const t=[],n=[],e=[];let s=1e9,a=-1e9,r=1e9,c=-1e9,i=1e9,o=-1e9;for(let p=0;p<Et.length;p+=3){const x=Et[p],v=Et[p+2],g=Et[p+1];e.push([x,v,g]),x<s&&(s=x),x>a&&(a=x),v<r&&(r=v),v>c&&(c=v),g<i&&(i=g),g>o&&(o=g)}const u=(s+a)*.5,h=(r+c)*.5,l=(i+o)*.5,f=2.6/Math.max(a-s,c-r,o-i);for(const p of e)p[0]=(p[0]-u)*f,p[1]=(p[1]-h)*f,p[2]=(p[2]-l)*f;for(let p=0;p<32;p++){const x=[];for(let v=0;v<4;v++){const g=[];for(let b=0;b<4;b++)g.push(e[ce[p*16+v*4+b]]);x.push(g)}for(let v=0;v<m;v++)for(let g=0;g<m;g++){const b=v/m,_=(v+1)/m,T=g/m,E=(g+1)/m,S=Pt(x,b,T),M=Pt(x,_,T),C=Pt(x,_,E),F=Pt(x,b,E);X(t,n,S.p,M.p,C.p,S.n,M.n,C.n),X(t,n,S.p,C.p,F.p,S.n,C.n,F.n)}}return{positions:t,normals:n}}const Wt=[{radius:1,teeth:20,pos:[0,0],phase:0,color:[.74,.62,.44]},{radius:.75,teeth:15,pos:[1.75,0],phase:Math.PI-Math.PI/15,color:[.52,.63,.78]},{radius:.6,teeth:12,pos:[1.35,1.2894],phase:17.25*Math.PI/180,color:[.58,.7,.52]}];function he(m,t,n,e,s,a,r){const c=e,i=2*Math.PI/c,o=n*.8,u=s*.5,h=Math.max(n*.2,.02),l=s*1.2,d=[];for(let T=0;T<c;T++){const E=T*i+a;d.push([o,E-.3*i]),d.push([n,E-.12*i]),d.push([n,E+.12*i]),d.push([o,E+.3*i])}const f=d.length,p=(T,E)=>{const S=d[T][0],M=d[T][1];return[S*Math.cos(M),E,S*Math.sin(M)]},x=[0,1,0],v=[0,-1,0],g=[0,u,0],b=[0,-u,0];for(let T=0;T<f;T++){const E=(T+1)%f,S=p(T,u),M=p(E,u),C=p(T,-u),F=p(E,-u);X(m,t,g,M,S,x,x,x),X(m,t,b,C,F,v,v,v);const A=.5*(d[T][1]+d[E][1]),P=tt([Math.cos(A),0,Math.sin(A)]);X(m,t,C,M,F,P,P,P),X(m,t,C,S,M,P,P,P)}const _=24;for(let T=0;T<_;T++){const E=2*Math.PI*T/_,S=2*Math.PI*(T+1)/_,M=tt([Math.cos(E),0,Math.sin(E)]),C=tt([Math.cos(S),0,Math.sin(S)]),F=[h*M[0],-l,h*M[2]],A=[h*C[0],-l,h*C[2]],P=[h*C[0],l,h*C[2]],w=[h*M[0],l,h*M[2]];X(m,t,F,P,A,M,C,C),X(m,t,F,w,P,M,M,C);const I=[0,l,0],z=[0,-l,0];X(m,t,I,P,w,x,x,x),X(m,t,z,F,A,v,v,v)}}function ue(){const m=[],t=[];let n=1e9,e=-1e9,s=1e9,a=-1e9;for(const u of Wt)n=Math.min(n,u.pos[0]-u.radius),e=Math.max(e,u.pos[0]+u.radius),s=Math.min(s,u.pos[1]-u.radius),a=Math.max(a,u.pos[1]+u.radius);const r=(n+e)*.5,c=(s+a)*.5,o=2.6/(Math.max(e-n,a-s)||1);for(const u of Wt){const h=(u.pos[0]-r)*o,l=(u.pos[1]-c)*o,d=m.length/3;he(m,t,u.radius*o,u.teeth,.22*o,u.phase,u.color);for(let f=d;f<m.length/3;f++)m[f*3]+=h,m[f*3+2]+=l}return{positions:m,normals:t}}function me(m,t,n){let e=1e9,s=-1e9,a=1e9,r=-1e9,c=1e9,i=-1e9;for(let f=0;f<m.length;f+=3){const p=m[f],x=m[f+1],v=m[f+2];p<e&&(e=p),p>s&&(s=p),x<a&&(a=x),x>r&&(r=x),v<c&&(c=v),v>i&&(i=v)}const o=(e+s)*.5,u=(a+r)*.5,h=(c+i)*.5,l=Math.max(s-e,r-a,i-c)||1,d=n/l;for(let f=0;f<m.length;f+=3)m[f]=(m[f]-o)*d,m[f+1]=(m[f+1]-u)*d,m[f+2]=(m[f+2]-h)*d;return{positions:m,normals:t}}const St={teapot:le,hat:oe,torusKnot:re,gearTrain:ue};function rt(m,t){return[m[0]-t[0],m[1]-t[1],m[2]-t[2]]}function mt(m,t){return[m[1]*t[2]-m[2]*t[1],m[2]*t[0]-m[0]*t[2],m[0]*t[1]-m[1]*t[0]]}function j(m){const t=Math.hypot(m[0],m[1],m[2])||1;return[m[0]/t,m[1]/t,m[2]/t]}function L(m,t,n,e,s){const a=j(mt(rt(e,n),rt(s,n)));m.push(n[0],n[1],n[2],e[0],e[1],e[2],s[0],s[1],s[2]),t.push(a[0],a[1],a[2],a[0],a[1],a[2],a[0],a[1],a[2])}function nt(m,t,n,e,s,a,r,c){m.push(n[0],n[1],n[2],e[0],e[1],e[2],s[0],s[1],s[2]),t.push(a[0],a[1],a[2],r[0],r[1],r[2],c[0],c[1],c[2])}function It(m,t){const n=[],e=[],s=m.length,a=[];for(let r=0;r<s;r++){const c=m[Math.max(0,r-1)],i=m[Math.min(s-1,r+1)],o=i[0]-c[0],u=i[1]-c[1],h=Math.hypot(u,o)||1;a.push([u/h,-o/h])}for(let r=0;r<s-1;r++){const[c,i]=m[r],[o,u]=m[r+1],[h,l]=a[r],[d,f]=a[r+1];for(let p=0;p<t;p++){const x=p/t*Math.PI*2,v=(p+1)/t*Math.PI*2,g=Math.cos(x),b=Math.sin(x),_=Math.cos(v),T=Math.sin(v),E=[c*g,i,c*b],S=[c*_,i,c*T],M=[o*g,u,o*b],C=[o*_,u,o*T],F=j([h*g,l,h*b]),A=j([h*_,l,h*T]),P=j([d*g,f,d*b]),w=j([d*_,f,d*T]);c>1e-4&&nt(n,e,E,M,S,F,P,A),o>1e-4&&nt(n,e,S,M,C,A,P,w)}}return{positions:new Float32Array(n),normals:new Float32Array(e)}}function de(){const m=[],t=[],h=[0,.36,0],l=[0,-.52,0],d=(g,b,_=0)=>{const T=[];for(let E=0;E<16;E++){const S=(E+_)/16*Math.PI*2;T.push([g*Math.cos(S),b,g*Math.sin(S)])}return T},f=d(.34,.36,0),p=d(.46,.24,.5),x=d(.56,.1,0),v=d(.56,.05,0);for(let g=0;g<16;g++){const b=(g+1)%16;L(m,t,h,f[b],f[g]),L(m,t,f[g],f[b],p[g]),L(m,t,f[b],x[b],p[g]),L(m,t,f[g],p[g],x[g]),L(m,t,p[g],x[b],x[g]),L(m,t,x[g],x[b],v[g]),L(m,t,x[b],v[b],v[g]),L(m,t,v[g],v[b],l)}return{positions:new Float32Array(m),normals:new Float32Array(t)}}function fe(){return It([[.001,-.58],[.28,-.58],[.3,-.56],[.29,-.53],[.18,-.51],[.07,-.47],[.042,-.4],[.036,-.18],[.045,-.06],[.085,0],[.19,.06],[.3,.16],[.36,.28],[.38,.4],[.365,.5],[.345,.58],[.332,.592],[.32,.578],[.338,.49],[.352,.39],[.332,.28],[.275,.17],[.175,.085],[.07,.035],[.001,.02]],56)}function pe(){return It([[.001,-.55],[.22,-.55],[.25,-.52],[.21,-.47],[.19,-.42],[.27,-.32],[.37,-.16],[.42,.02],[.4,.16],[.32,.27],[.21,.35],[.165,.42],[.175,.49],[.23,.54],[.26,.57],[.245,.585],[.2,.555],[.145,.48],[.135,.4],[.18,.3],[.26,.16],[.001,-.46]],56)}function ve(){const e=(i,o)=>{const u=i*2.65*Math.PI*2,h=Math.exp(.165*u),l=1+.085*Math.sin(u*9)*Math.sin(o),d=.042*h*l,f=.068*h,p=-.32+.032*h*.65,x=o,v=f*Math.cos(u),g=f*Math.sin(u),b=d*Math.cos(x),_=d*Math.sin(x);return[(v+b*Math.cos(u))*.52,(p+_)*.52,(g+b*Math.sin(u))*.52]},s=[],a=[];for(let i=0;i<=96;i++){const o=i/96,u=[],h=[];for(let l=0;l<=28;l++){const d=l/28*Math.PI*2,f=e(o,d),p=.002,x=.01,v=rt(e(Math.min(1,o+p),d),e(Math.max(0,o-p),d)),g=rt(e(o,d+x),e(o,d-x));u.push(f),h.push(j(mt(g,v)))}s.push(u),a.push(h)}const r=[],c=[];for(let i=0;i<96;i++)for(let o=0;o<28;o++){const u=s[i][o],h=s[i+1][o],l=s[i][o+1],d=s[i+1][o+1],f=a[i][o],p=a[i+1][o],x=a[i][o+1],v=a[i+1][o+1];nt(r,c,u,l,h,f,x,p),nt(r,c,h,l,d,p,x,v)}return{positions:new Float32Array(r),normals:new Float32Array(c)}}function xe(m,t,n,e,s,a,r,c){const i=j(e),o=Math.abs(i[1])<.9?[0,1,0]:[1,0,0],u=j(mt(o,i)),h=mt(i,u),l=6,d=[],f=[];for(let x=0;x<l;x++){const v=c+x/l*Math.PI*2,g=Math.cos(v),b=Math.sin(v),_=[(u[0]*g+h[0]*b)*s,(u[1]*g+h[1]*b)*s,(u[2]*g+h[2]*b)*s];d.push([n[0]+_[0],n[1]+_[1],n[2]+_[2]]),f.push([n[0]+_[0]*.92+i[0]*a,n[1]+_[1]*.92+i[1]*a,n[2]+_[2]*.92+i[2]*a])}const p=[n[0]+i[0]*(a+r),n[1]+i[1]*(a+r),n[2]+i[2]*(a+r)];for(let x=0;x<l;x++){const v=(x+1)%l;L(m,t,d[x],d[v],f[x]),L(m,t,d[v],f[v],f[x]),L(m,t,f[x],f[v],p),L(m,t,n,d[v],d[x])}}function ge(){const m=[],t=[],n=[{base:[0,-.42,0],dir:[.05,1,-.04],r:.145,body:.72,tip:.24,twist:.2},{base:[.16,-.44,.06],dir:[.34,.92,.15],r:.11,body:.56,tip:.2,twist:.7},{base:[-.15,-.44,.1],dir:[-.32,.9,.26],r:.105,body:.52,tip:.19,twist:1.1},{base:[-.12,-.45,-.15],dir:[-.26,.88,-.38],r:.1,body:.48,tip:.18,twist:.4},{base:[.13,-.45,-.14],dir:[.3,.86,-.34],r:.095,body:.44,tip:.17,twist:1.5},{base:[.02,-.46,.2],dir:[.08,.76,.62],r:.08,body:.36,tip:.15,twist:.9},{base:[-.24,-.46,-.02],dir:[-.58,.78,-.08],r:.078,body:.34,tip:.14,twist:.1}];for(const l of n)xe(m,t,l.base,l.dir,l.r,l.body,l.tip,l.twist);const e=8,s=.36,a=.44,r=-.38,c=-.52,i=[0,r,0],o=[0,c,0],u=[],h=[];for(let l=0;l<e;l++){const d=l/e*Math.PI*2,f=.92+.16*Math.sin(l*2.7);u.push([s*f*Math.cos(d),r,s*f*Math.sin(d)]),h.push([a*f*Math.cos(d),c,a*f*Math.sin(d)])}for(let l=0;l<e;l++){const d=(l+1)%e;L(m,t,i,u[d],u[l]),L(m,t,h[l],h[d],u[l]),L(m,t,h[d],u[d],u[l]),L(m,t,o,h[l],h[d])}return{positions:new Float32Array(m),normals:new Float32Array(t)}}function Xt(m,t,n,e,s,a,r,c){const i=a*.5,o=r*.5,u=c*.5,h=(d,f,p)=>[n+d,e+f,s+p],l=[[h(-i,-o,u),h(i,-o,u),h(i,o,u),h(-i,o,u)],[h(i,-o,-u),h(-i,-o,-u),h(-i,o,-u),h(i,o,-u)],[h(i,-o,u),h(i,-o,-u),h(i,o,-u),h(i,o,u)],[h(-i,-o,-u),h(-i,-o,u),h(-i,o,u),h(-i,o,-u)],[h(-i,o,u),h(i,o,u),h(i,o,-u),h(-i,o,-u)],[h(-i,-o,-u),h(i,-o,-u),h(i,-o,u),h(-i,-o,u)]];for(const[d,f,p,x]of l)L(m,t,d,f,p),L(m,t,d,p,x)}function be(){const m=[],t=[];Xt(m,t,0,-.56,0,.54,.08,.54),Xt(m,t,0,.56,0,.52,.07,.52);const n=It([[.26,-.52],[.27,-.49],[.24,-.46],[.25,-.43],[.21,-.4]],48),e=It([[.18,.41],[.2,.44],[.25,.49],[.26,.525]],48);for(let u=0;u<n.positions.length;u++)m.push(n.positions[u]),t.push(n.normals[u]);for(let u=0;u<e.positions.length;u++)m.push(e.positions[u]),t.push(e.normals[u]);const s=16,a=s*4,r=12,c=-.4,i=.41,o=(u,h)=>{const l=u/r,d=c+(i-c)*l,f=.21-.03*l+.008*Math.sin(l*Math.PI),p=Math.sin(Math.min(1,Math.max(0,(l-.04)/.92))*Math.PI),x=h/a*Math.PI*2,v=Math.max(0,Math.cos(x*s)),g=f-.016*p*Math.pow(v,1.4),b=.004,_=x+b,E=(f-.016*p*Math.pow(Math.max(0,Math.cos(_*s)),1.4)-g)/b,S=Math.cos(x),M=Math.sin(x),C=-g*M+E*S,F=g*S+E*M,A=j([F,.035,-C]);return[[g*S,d,g*M],A]};for(let u=0;u<r;u++)for(let h=0;h<a;h++){const[l,d]=o(u,h),[f,p]=o(u,h+1),[x,v]=o(u+1,h),[g,b]=o(u+1,h+1);nt(m,t,l,x,f,d,v,p),nt(m,t,f,x,g,p,v,b)}return{positions:new Float32Array(m),normals:new Float32Array(t)}}function ye(m,t,n){const e=Math.sin(m*3.1+.4)*Math.cos(t*2.7-.8)*Math.sin(n*2.9+1.2),s=Math.sin(m*6.5-n*5.2+.9)*Math.cos(t*5.8+m*3.1),a=Math.cos(m*11.3+t*9.7-n*10.1);let r=.46+.095*e+.042*s+.018*a;const c=[[j([.6,.5,.6]),.48,.085],[j([-.7,.2,.65]),.38,.068],[j([.1,-.8,.55]),.42,.072],[j([-.3,.45,-.82]),.4,.065]];for(const[i,o,u]of c){const h=Math.hypot(m-i[0],t-i[1],n-i[2]);if(h<o*1.25){const l=h/o;if(l<1)r-=u*(1-l*l);else{const d=1-(l-1)/.25;r+=u*.22*d*d}}}return r}function Te(){const m=[],t=[],s=(i,o)=>{const u=Math.sin(i)*Math.cos(o),h=Math.cos(i),l=Math.sin(i)*Math.sin(o),d=ye(u,h,l);return[u*d*1.15,h*d*.88,l*d*1.02]},a=[];for(let i=0;i<=16;i++){const o=i/16*Math.PI,u=[];for(let h=0;h<=28;h++){const l=h/28*Math.PI*2;u.push(s(o,l))}a.push(u)}const r=Array.from({length:17},()=>Array.from({length:29},()=>[0,0,0])),c=(i,o,u,h,l,d)=>{const f=a[i][o],p=a[u][h],x=a[l][d],v=mt(rt(p,f),rt(x,f));for(const[g,b]of[[i,o],[u,h],[l,d]])r[g][b][0]+=v[0],r[g][b][1]+=v[1],r[g][b][2]+=v[2]};for(let i=0;i<16;i++)for(let o=0;o<28;o++)i>0&&c(i,o,i,o+1,i+1,o),i<15&&c(i,o+1,i+1,o+1,i+1,o);for(let i=0;i<=16;i++){const o=r[i][0][0]+r[i][28][0],u=r[i][0][1]+r[i][28][1],h=r[i][0][2]+r[i][28][2];r[i][0]=[o,u,h],r[i][28]=[o,u,h];for(let l=0;l<=28;l++)r[i][l]=j(r[i][l])}for(let i=0;i<16;i++)for(let o=0;o<28;o++)i>0&&nt(m,t,a[i][o],a[i][o+1],a[i+1][o],r[i][o],r[i][o+1],r[i+1][o]),i<15&&nt(m,t,a[i][o+1],a[i+1][o+1],a[i+1][o],r[i][o+1],r[i+1][o+1],r[i+1][o]);return{positions:new Float32Array(m),normals:new Float32Array(t)}}const jt=new Map;function at(m,t){return()=>{let n=jt.get(m);return n||(n=t(),jt.set(m,n)),n}}const _e={diamond:at("diamond",de),goblet:at("goblet",fe),vase:at("vase",pe),seashell:at("seashell",ve),crystal:at("crystal",ge),pillar:at("pillar",be),asteroid:at("asteroid",Te)};function it(m,t){return[m[0]+t[0],m[1]+t[1],m[2]+t[2]]}function et(m,t){return[m[0]-t[0],m[1]-t[1],m[2]-t[2]]}function ht(m,t){return[m[0]*t,m[1]*t,m[2]*t]}function ot(m,t){return m[0]*t[0]+m[1]*t[1]+m[2]*t[2]}function ct(m,t){return[m[1]*t[2]-m[2]*t[1],m[2]*t[0]-m[0]*t[2],m[0]*t[1]-m[1]*t[0]]}function k(m){const t=Math.hypot(m[0],m[1],m[2])||1;return[m[0]/t,m[1]/t,m[2]/t]}function Me(m){const t=m.replace("#","").trim(),n=t.length===3?t.split("").map(r=>r+r).join(""):t.padEnd(6,"0"),e=parseInt(n.slice(0,2),16)/255,s=parseInt(n.slice(2,4),16)/255,a=parseInt(n.slice(4,6),16)/255;return[Math.pow(e,2.2),Math.pow(s,2.2),Math.pow(a,2.2)]}function Ee(m,t,n){const e=t[0]*Math.PI/180,s=t[1]*Math.PI/180,a=t[2]*Math.PI/180,r=Math.cos(e),c=Math.sin(e),i=Math.cos(s),o=Math.sin(s),u=Math.cos(a),h=Math.sin(a),l=i*u,d=u*c*o-r*h,f=r*u*o+c*h,p=i*h,x=r*u+c*o*h,v=r*o*h-u*c,g=-o,b=i*c,_=r*i,[T,E,S]=n,M=T!==0?1/T:1,C=E!==0?1/E:1,F=S!==0?1/S:1;return{transformPoint(A){const P=A[0]*T,w=A[1]*E,I=A[2]*S;return[l*P+d*w+f*I+m[0],p*P+x*w+v*I+m[1],g*P+b*w+_*I+m[2]]},transformNormal(A){const P=A[0]*M,w=A[1]*C,I=A[2]*F;return k([l*P+d*w+f*I,p*P+x*w+v*I,g*P+b*w+_*I])}}}function Ct(m,t,n,e,s){const a=k(et(t,m)),r=Math.abs(a[1])>.985?[0,0,-1]:[0,1,0],c=k(ct(a,r)),i=k(ct(c,a));return{pos:m,target:t,forward:a,right:c,up:i,fov:n,projection:e,orthoHalfHeight:s}}function Pe(m,t,n,e){let s=-1/0,a=1/0;for(let r=0;r<3;r++){const c=1/(Math.abs(t[r])<1e-8?1e-8:t[r]);let i=(n[r]-m[r])*c,o=(e[r]-m[r])*c;if(c<0){const u=i;i=o,o=u}if(i>s&&(s=i),o<a&&(a=o),a<s)return-1}return a>=0?s>=0?s:a:-1}function H(m,t,n,e,s,a,r,c){m.push(n[0],n[1],n[2],e[0],e[1],e[2],s[0],s[1],s[2]),t.push(a[0],a[1],a[2],r[0],r[1],r[2],c[0],c[1],c[2])}function kt(m,t,n,e,s){const a=k(ct(et(e,n),et(s,n)));H(m,t,n,e,s,a,a,a)}function Se(m){const t=Math.max(6,Math.min(64,Math.round(m))),n=Math.max(5,Math.round(t*.55)),e=[],s=[],a=(r,c)=>{const i=r/n*Math.PI,o=c/t*Math.PI*2,u=Math.sin(i)*Math.cos(o),h=Math.cos(i),l=Math.sin(i)*Math.sin(o);return[[u*.5,h*.5,l*.5],[u,h,l]]};for(let r=0;r<n;r++)for(let c=0;c<t;c++){const[i,o]=a(r,c),[u,h]=a(r+1,c),[l,d]=a(r+1,c+1),[f,p]=a(r,c+1);r>0&&H(e,s,i,f,u,o,p,h),r<n-1&&H(e,s,f,l,u,p,d,h)}return{positions:new Float32Array(e),normals:new Float32Array(s)}}function we(m){const t=Math.max(1,Math.min(12,Math.round(m/8))),n=[],e=[],s=.5,a=[[[-s,-s,s],[1,0,0],[0,1,0],[0,0,1]],[[s,-s,-s],[-1,0,0],[0,1,0],[0,0,-1]],[[s,-s,s],[0,0,-1],[0,1,0],[1,0,0]],[[-s,-s,-s],[0,0,1],[0,1,0],[-1,0,0]],[[-s,s,s],[1,0,0],[0,0,-1],[0,1,0]],[[-s,-s,-s],[1,0,0],[0,0,1],[0,-1,0]]];for(const[r,c,i,o]of a)for(let u=0;u<t;u++)for(let h=0;h<t;h++){const l=h/t,d=(h+1)/t,f=u/t,p=(u+1)/t,x=(T,E)=>[r[0]+c[0]*T+i[0]*E,r[1]+c[1]*T+i[1]*E,r[2]+c[2]*T+i[2]*E],v=x(l,f),g=x(d,f),b=x(d,p),_=x(l,p);H(n,e,v,g,b,o,o,o),H(n,e,v,b,_,o,o,o)}return{positions:new Float32Array(n),normals:new Float32Array(e)}}function Ae(){const m=[0,1,0],t=[],n=[];return H(t,n,[-1,0,1],[1,0,1],[1,0,-1],m,m,m),H(t,n,[-1,0,1],[1,0,-1],[-1,0,-1],m,m,m),{positions:new Float32Array(t),normals:new Float32Array(n)}}function Fe(m){const t=Math.max(12,Math.min(72,Math.round(m))),n=[],e=[],s=.62,a=1.05,r=[0,1,0];for(let c=0;c<t;c++){const i=c/t*Math.PI*2,o=(c+1)/t*Math.PI*2,u=Math.cos(i),h=Math.sin(i),l=Math.cos(o),d=Math.sin(o),f=[s*u,0,s*h],p=[a*u,0,a*h],x=[a*l,0,a*d],v=[s*l,0,s*d];H(n,e,f,v,x,r,r,r),H(n,e,f,x,p,r,r,r)}return{positions:new Float32Array(n),normals:new Float32Array(e)}}function Ce(m){const t=Math.max(12,Math.min(64,Math.round(m))),n=Math.max(8,Math.min(36,Math.round(m*.6))),e=.42,s=.16,a=[],r=[],c=(i,o)=>{const u=i/t*Math.PI*2,h=o/n*Math.PI*2,l=Math.cos(u),d=Math.sin(u),f=Math.cos(h),p=Math.sin(h),x=e+s*f;return[[x*l,s*p,x*d],[f*l,p,f*d]]};for(let i=0;i<t;i++)for(let o=0;o<n;o++){const[u,h]=c(i,o),[l,d]=c(i+1,o),[f,p]=c(i+1,o+1),[x,v]=c(i,o+1);H(a,r,u,l,f,h,d,p),H(a,r,u,f,x,h,p,v)}return{positions:new Float32Array(a),normals:new Float32Array(r)}}function Ie(m){const t=Math.max(8,Math.min(64,Math.round(m))),n=.48,e=1,s=-.5,a=.5,r=[],c=[],i=[0,a,0],o=[0,s,0],u=[0,-1,0],h=n/e;for(let l=0;l<t;l++){const d=l/t*Math.PI*2,f=(l+1)/t*Math.PI*2,p=(d+f)*.5,x=[n*Math.cos(d),s,n*Math.sin(d)],v=[n*Math.cos(f),s,n*Math.sin(f)],g=k([Math.cos(d),h,Math.sin(d)]),b=k([Math.cos(f),h,Math.sin(f)]),_=k([Math.cos(p),h,Math.sin(p)]);H(r,c,x,v,i,g,b,_),H(r,c,o,v,x,u,u,u)}return{positions:new Float32Array(r),normals:new Float32Array(c)}}function Re(m){const t=Math.max(8,Math.min(64,Math.round(m))),n=.42,e=-.5,s=.5,a=[],r=[],c=[0,s,0],i=[0,e,0],o=[0,1,0],u=[0,-1,0];for(let h=0;h<t;h++){const l=h/t*Math.PI*2,d=(h+1)/t*Math.PI*2,f=[Math.cos(l),0,Math.sin(l)],p=[Math.cos(d),0,Math.sin(d)],x=[n*f[0],e,n*f[2]],v=[n*p[0],e,n*p[2]],g=[n*f[0],s,n*f[2]],b=[n*p[0],s,n*p[2]];H(a,r,x,v,b,f,p,p),H(a,r,x,b,g,f,p,f),H(a,r,c,g,b,o,o,o),H(a,r,i,v,x,u,u,u)}return{positions:new Float32Array(a),normals:new Float32Array(r)}}function De(m){const t=m<16?0:m<36?1:2,n=(1+Math.sqrt(5))/2,e=[[-1,n,0],[1,n,0],[-1,-n,0],[1,-n,0],[0,-1,n],[0,1,n],[0,-1,-n],[0,1,-n],[n,0,-1],[n,0,1],[-n,0,-1],[-n,0,1]].map(i=>{const o=k(i);return[o[0]*.52,o[1]*.52,o[2]*.52]});let s=[[e[0],e[11],e[5]],[e[0],e[5],e[1]],[e[0],e[1],e[7]],[e[0],e[7],e[10]],[e[0],e[10],e[11]],[e[1],e[5],e[9]],[e[5],e[11],e[4]],[e[11],e[10],e[2]],[e[10],e[7],e[6]],[e[7],e[1],e[8]],[e[3],e[9],e[4]],[e[3],e[4],e[2]],[e[3],e[2],e[6]],[e[3],e[6],e[8]],[e[3],e[8],e[9]],[e[4],e[9],e[5]],[e[2],e[4],e[11]],[e[6],e[2],e[10]],[e[8],e[6],e[7]],[e[9],e[8],e[1]]];const a=(i,o)=>{const u=k([(i[0]+o[0])*.5,(i[1]+o[1])*.5,(i[2]+o[2])*.5]);return[u[0]*.52,u[1]*.52,u[2]*.52]};for(let i=0;i<t;i++){const o=[];for(const[u,h,l]of s){const d=a(u,h),f=a(h,l),p=a(l,u);o.push([u,d,p],[h,f,d],[l,p,f],[d,f,p])}s=o}const r=[],c=[];for(const[i,o,u]of s)kt(r,c,i,o,u);return{positions:new Float32Array(r),normals:new Float32Array(c)}}function ze(m){const t=Math.max(24,Math.min(96,Math.round(m*2))),n=8,e=.45,s=.16,a=[],r=[],c=(i,o)=>{const u=Math.cos(i),h=Math.sin(i),l=Math.cos(i*.5),d=Math.sin(i*.5),f=e+o*l;return[f*u,o*d,f*h]};for(let i=0;i<t;i++){const o=i/t*Math.PI*2,u=(i+1)/t*Math.PI*2;for(let h=0;h<n;h++){const l=-s+h/n*(s*2),d=-s+(h+1)/n*(s*2),f=c(o,l),p=c(u,l),x=c(u,d),v=c(o,d);kt(a,r,f,p,x),kt(a,r,f,x,v)}}return{positions:new Float32Array(a),normals:new Float32Array(r)}}function ke(m){const t=Math.max(48,Math.min(180,Math.round(m*3))),n=Math.max(8,Math.min(20,Math.round(m*.45))),e=3,s=.36,a=.085,r=.96,c=[],i=[],o=h=>{const l=h*e*Math.PI*2,d=Math.cos(l),f=Math.sin(l),p=[s*d,(h-.5)*r,s*f],x=k([-s*f*e*Math.PI*2,r,s*d*e*Math.PI*2]),v=k([-d,0,-f]),g=k(ct(x,v));return{c:p,n:v,b:g}},u=(h,l)=>{const d=o(h/t),f=l/n*Math.PI*2,p=Math.cos(f),x=Math.sin(f),v=k([d.n[0]*p+d.b[0]*x,d.n[1]*p+d.b[1]*x,d.n[2]*p+d.b[2]*x]);return[[d.c[0]+v[0]*a,d.c[1]+v[1]*a,d.c[2]+v[2]*a],v]};for(let h=0;h<t;h++)for(let l=0;l<n;l++){const[d,f]=u(h,l),[p,x]=u(h+1,l),[v,g]=u(h+1,l+1),[b,_]=u(h,l+1);H(c,i,d,p,v,f,x,g),H(c,i,d,v,b,f,g,_)}return{positions:new Float32Array(c),normals:new Float32Array(i)}}const Gt=new Map;function Ne(m,t=32){const n=`${m}:${t}`,e=Gt.get(n);if(e)return e;let s;switch(m){case"sphere":s=Se(t);break;case"cube":s=we(t);break;case"plane":s=Ae();break;case"ring":s=Fe(t);break;case"torus":s=Ce(t);break;case"cone":s=Ie(t);break;case"cylinder":s=Re(t);break;case"icosahedron":s=De(t);break;case"mobius":s=ze(t);break;case"helix":s=ke(t);break;case"teapot":s=St.teapot(Math.max(4,Math.min(18,Math.round(t/3))));break;case"hat":s=St.hat(Math.max(12,Math.min(56,Math.round(t))),Math.max(12,Math.min(56,Math.round(t))));break;case"torusKnot":s=St.torusKnot(Math.max(48,Math.min(200,Math.round(t*4))),Math.max(8,Math.min(28,Math.round(t*.6))));break;case"gearTrain":s=St.gearTrain();break;default:s=_e[m]();break}const a=s.normals;if(a.length>=3&&Math.abs(Math.hypot(a[0],a[1],a[2])-1)>.1){const r=new Float32Array(a.length);for(let c=0;c<a.length;c+=3){const i=k([a[c],a[c+1],a[c+2]]);r[c]=i[0],r[c+1]=i[1],r[c+2]=i[2]}s={positions:s.positions,normals:r}}return Gt.set(n,s),s}const He={diffuse:0,metal:1,glass:2,emissive:3,planet:4},Be={none:0,checker:1,marble:2,wood:3,stone:4};function Dt(m,t){const n=Math.max(1,m),e=Math.min(t,Math.max(1,n)),s=Math.ceil(n/e);return{data:new Float32Array(e*s*4),width:e,height:s}}function Le(m,t=2048){const n=[],e=[],s=[],a=new Float32Array(24);let r=0,c=0,i=1;for(const g of m){if(!g.visible)continue;if(g.seaAnchor==="water"){r=g.position[1],c=1;continue}if(g.seaAnchor==="mountain"){i<=5&&(a[i*4+0]=g.position[0],a[i*4+1]=g.position[2],a[i*4+2]=g.scale[1],a[i*4+3]=Math.max(g.scale[0],g.scale[2]),i++);continue}const b=e.length/12,_=Me(g.color);e.push(_[0],_[1],_[2],He[g.material],g.roughness,g.ior,g.emission,Be[g.texture],g.bumpStrength,0,0,0);const T=Ne(g.kind,g.subdivision),{transformPoint:E,transformNormal:S}=Ee(g.position,g.rotation,g.scale),M=T.positions,C=T.normals,F=[1/0,1/0,1/0],A=[-1/0,-1/0,-1/0];for(let P=0;P<M.length;P+=9){const w=E([M[P],M[P+1],M[P+2]]),I=E([M[P+3],M[P+4],M[P+5]]),z=E([M[P+6],M[P+7],M[P+8]]),q=S([C[P],C[P+1],C[P+2]]),V=S([C[P+3],C[P+4],C[P+5]]),$=S([C[P+6],C[P+7],C[P+8]]),O=Math.min(w[0],I[0],z[0]),D=Math.min(w[1],I[1],z[1]),W=Math.min(w[2],I[2],z[2]),Y=Math.max(w[0],I[0],z[0]),Z=Math.max(w[1],I[1],z[1]),K=Math.max(w[2],I[2],z[2]);O<F[0]&&(F[0]=O),D<F[1]&&(F[1]=D),W<F[2]&&(F[2]=W),Y>A[0]&&(A[0]=Y),Z>A[1]&&(A[1]=Z),K>A[2]&&(A[2]=K),n.push({v0:w,v1:I,v2:z,n0:q,n1:V,n2:$,cx:(w[0]+I[0]+z[0])/3,cy:(w[1]+I[1]+z[1])/3,cz:(w[2]+I[2]+z[2])/3,minX:O,minY:D,minZ:W,maxX:Y,maxY:Z,maxZ:K,matIdx:b})}F[0]<1/0&&s.push({id:g.id,min:F,max:A})}a[0]=r,a[1]=c;const o=n.length,u=new Int32Array(o);for(let g=0;g<o;g++)u[g]=g;const h=[];if(o>0){const g=()=>(h.push({minX:1/0,minY:1/0,minZ:1/0,maxX:-1/0,maxY:-1/0,maxZ:-1/0,leftFirst:0,count:0}),h.length-1),b=(C,F,A)=>{const P=h[C];let w=1/0,I=1/0,z=1/0,q=-1/0,V=-1/0,$=-1/0;for(let O=F;O<F+A;O++){const D=n[u[O]];D.minX<w&&(w=D.minX),D.minY<I&&(I=D.minY),D.minZ<z&&(z=D.minZ),D.maxX>q&&(q=D.maxX),D.maxY>V&&(V=D.maxY),D.maxZ>$&&($=D.maxZ)}P.minX=w,P.minY=I,P.minZ=z,P.maxX=q,P.maxY=V,P.maxZ=$},T=new Float32Array(24),E=new Float32Array(24),S=new Int32Array(8),M=(C,F,A,P)=>{const w=h[C];if(b(C,F,A),A<=4||P>=26){w.leftFirst=F,w.count=A;return}const I=w.maxX-w.minX,z=w.maxY-w.minY,q=w.maxZ-w.minZ,V=I*z+z*q+q*I;let $=A*V,O=-1,D=0;for(let G=0;G<3;G++){const dt=G===0?w.minX:G===1?w.minY:w.minZ,Rt=(G===0?w.maxX:G===1?w.maxY:w.maxZ)-dt;if(Rt<1e-5)continue;S.fill(0);for(let B=0;B<8;B++)T[B*3]=T[B*3+1]=T[B*3+2]=1/0,E[B*3]=E[B*3+1]=E[B*3+2]=-1/0;const Zt=8/Rt;for(let B=F;B<F+A;B++){const N=n[u[B]],lt=G===0?N.cx:G===1?N.cy:N.cz,st=Math.min(7,Math.max(0,Math.floor((lt-dt)*Zt)));S[st]++;const U=st*3;N.minX<T[U]&&(T[U]=N.minX),N.minY<T[U+1]&&(T[U+1]=N.minY),N.minZ<T[U+2]&&(T[U+2]=N.minZ),N.maxX>E[U]&&(E[U]=N.maxX),N.maxY>E[U+1]&&(E[U+1]=N.maxY),N.maxZ>E[U+2]&&(E[U+2]=N.maxZ)}for(let B=1;B<8;B++){let N=0,lt=0,st=1/0,U=1/0,ft=1/0,pt=-1/0,vt=-1/0,xt=-1/0,gt=1/0,bt=1/0,yt=1/0,Tt=-1/0,_t=-1/0,Mt=-1/0;for(let J=0;J<B;J++){if(!S[J])continue;N+=S[J];const R=J*3;T[R]<st&&(st=T[R]),T[R+1]<U&&(U=T[R+1]),T[R+2]<ft&&(ft=T[R+2]),E[R]>pt&&(pt=E[R]),E[R+1]>vt&&(vt=E[R+1]),E[R+2]>xt&&(xt=E[R+2])}for(let J=B;J<8;J++){if(!S[J])continue;lt+=S[J];const R=J*3;T[R]<gt&&(gt=T[R]),T[R+1]<bt&&(bt=T[R+1]),T[R+2]<yt&&(yt=T[R+2]),E[R]>Tt&&(Tt=E[R]),E[R+1]>_t&&(_t=E[R+1]),E[R+2]>Mt&&(Mt=E[R+2])}if(!N||!lt)continue;const Jt=(pt-st)*(vt-U)+(vt-U)*(xt-ft)+(xt-ft)*(pt-st),Kt=(Tt-gt)*(_t-bt)+(_t-bt)*(Mt-yt)+(Mt-yt)*(Tt-gt),Ht=.5*V+N*Jt+lt*Kt;Ht<$&&($=Ht,O=G,D=dt+B/8*Rt)}}if(O<0){w.leftFirst=F,w.count=A;return}let W=F,Y=F+A-1;for(;W<=Y;){const G=n[u[W]];if((O===0?G.cx:O===1?G.cy:G.cz)<D)W++;else{const Nt=u[W];u[W]=u[Y],u[Y]=Nt,Y--}}const Z=W-F;if(Z===0||Z===A){w.leftFirst=F,w.count=A;return}const K=g(),Yt=g();w.leftFirst=K,w.count=0,M(K,F,Z,P+1),M(Yt,W,A-Z,P+1)};g(),M(0,0,o,0)}const l=Dt(o*7,t);for(let g=0;g<o;g++){const b=n[u[g]],_=g*28;l.data[_+0]=b.v0[0],l.data[_+1]=b.v0[1],l.data[_+2]=b.v0[2],l.data[_+3]=b.matIdx,l.data[_+4]=b.v1[0],l.data[_+5]=b.v1[1],l.data[_+6]=b.v1[2],l.data[_+7]=0,l.data[_+8]=b.v2[0],l.data[_+9]=b.v2[1],l.data[_+10]=b.v2[2],l.data[_+11]=0,l.data[_+12]=b.n0[0],l.data[_+13]=b.n0[1],l.data[_+14]=b.n0[2],l.data[_+15]=0,l.data[_+16]=b.n1[0],l.data[_+17]=b.n1[1],l.data[_+18]=b.n1[2],l.data[_+19]=0,l.data[_+20]=b.n2[0],l.data[_+21]=b.n2[1],l.data[_+22]=b.n2[2],l.data[_+23]=0,l.data[_+24]=b.matIdx}const d=Dt(h.length*2,t);for(let g=0;g<h.length;g++){const b=h[g],_=g*8;d.data[_+0]=b.minX,d.data[_+1]=b.minY,d.data[_+2]=b.minZ,d.data[_+3]=b.leftFirst,d.data[_+4]=b.maxX,d.data[_+5]=b.maxY,d.data[_+6]=b.maxZ,d.data[_+7]=b.count}const f=Math.max(1,e.length/12),p=Dt(f*3,t);p.data.set(e);const x=o*3,v=new Float32Array(x*9);for(let g=0;g<o;g++){const b=n[g],_=b.matIdx*12,T=e[_+0]??.7,E=e[_+1]??.7,S=e[_+2]??.7,M=g*27;v[M+0]=b.v0[0],v[M+1]=b.v0[1],v[M+2]=b.v0[2],v[M+3]=b.n0[0],v[M+4]=b.n0[1],v[M+5]=b.n0[2],v[M+6]=T,v[M+7]=E,v[M+8]=S,v[M+9]=b.v1[0],v[M+10]=b.v1[1],v[M+11]=b.v1[2],v[M+12]=b.n1[0],v[M+13]=b.n1[1],v[M+14]=b.n1[2],v[M+15]=T,v[M+16]=E,v[M+17]=S,v[M+18]=b.v2[0],v[M+19]=b.v2[1],v[M+20]=b.v2[2],v[M+21]=b.n2[0],v[M+22]=b.n2[1],v[M+23]=b.n2[2],v[M+24]=T,v[M+25]=E,v[M+26]=S}return{triTex:l,bvhTex:d,matTex:p,triCount:o,bvhNodeCount:h.length,matCount:f,objectBounds:s,seaY:r,seaMountains:a,rasterData:v,rasterVertCount:x}}const wt={gallery:0,sea:1,solar:2,sculpture:3},qt={realistic:0,pixel:1,toon:2,oil:3,ink:4},At=["u_prevAccum","u_triTex","u_bvhTex","u_matTex","u_skyTex","u_camPos","u_camFwd","u_camRight","u_camUp","u_dof","u_env","u_sunDir","u_texSizes","u_resolution"],Vt=["u_inputTex","u_albedoTex","u_texelSize","u_params"];class Ue{constructor(t){y(this,"canvas");y(this,"gl");y(this,"quadVao");y(this,"rasterVao");y(this,"rasterVbo");y(this,"floatFboExt");y(this,"parallelExt");y(this,"displayProg");y(this,"rasterProg");y(this,"whittedAsync",null);y(this,"pathAsync",null);y(this,"atrousAsync",null);y(this,"seaAsync",null);y(this,"seaHeightAsync",null);y(this,"seaHeightTex",null);y(this,"seaHeightFbo",null);y(this,"seaHeightDirty",!0);y(this,"precompileStarted",!1);y(this,"warmupFbo",null);y(this,"warmupTex",null);y(this,"warmupTex2",null);y(this,"pathWarmed",!1);y(this,"atrousWarmed",!1);y(this,"seaWarmed",!1);y(this,"pathWarmSync",null);y(this,"atrousWarmSync",null);y(this,"seaWarmSync",null);y(this,"pathWarmStartedAt",0);y(this,"accumTex",[null,null]);y(this,"albedoTex",[null,null]);y(this,"accumFbo",[null,null]);y(this,"denoiseTex",[null,null]);y(this,"denoiseFbo",[null,null]);y(this,"ping",0);y(this,"fboW",0);y(this,"fboH",0);y(this,"ptAccumTex",[null,null]);y(this,"ptAlbedoTex",[null,null]);y(this,"ptAccumFbo",[null,null]);y(this,"ptDenoiseTex",[null,null]);y(this,"ptDenoiseFbo",[null,null]);y(this,"ptOutTex",null);y(this,"ptOutFbo",null);y(this,"ptFboW",0);y(this,"ptFboH",0);y(this,"ptJob",null);y(this,"ptReadCanvas",null);y(this,"triTex",null);y(this,"bvhTex",null);y(this,"matTex",null);y(this,"skyTex",null);y(this,"skyLoaded",!1);y(this,"packed",null);y(this,"sceneMode","gallery");y(this,"camera");y(this,"renderParams");y(this,"lightParams");y(this,"frameCount",0);y(this,"renderMode","whitted");y(this,"animTime",0);y(this,"interacting",!1);y(this,"animating",!1);y(this,"maxAccumSamples",256);y(this,"rasterFallbackActive",!1);this.canvas=t;const n=t.getContext("webgl2",{alpha:!1,antialias:!0,depth:!0,stencil:!1,preserveDrawingBuffer:!0});if(!n)throw new Error("当前浏览器不支持 WebGL2");this.gl=n,this.floatFboExt=n.getExtension("EXT_color_buffer_float"),n.getExtension("OES_texture_float_linear"),this.parallelExt=n.getExtension("KHR_parallel_shader_compile"),this.quadVao=n.createVertexArray(),this.rasterVao=n.createVertexArray(),this.rasterVbo=n.createBuffer(),n.bindVertexArray(this.rasterVao),n.bindBuffer(n.ARRAY_BUFFER,this.rasterVbo);const e=36;n.enableVertexAttribArray(0),n.vertexAttribPointer(0,3,n.FLOAT,!1,e,0),n.enableVertexAttribArray(1),n.vertexAttribPointer(1,3,n.FLOAT,!1,e,12),n.enableVertexAttribArray(2),n.vertexAttribPointer(2,3,n.FLOAT,!1,e,24),n.bindVertexArray(this.quadVao),this.displayProg=this.compileProgramSync(Q,ie,["u_accumTex","u_texelSize","u_post"]),this.rasterProg=this.compileProgramSync(ee,ne,["u_camPos","u_camFwd","u_camRight","u_camUp","u_sunDir","u_env"])}compileProgramSync(t,n,e){const s=this.gl,a=s.createShader(s.VERTEX_SHADER);if(s.shaderSource(a,t),s.compileShader(a),!s.getShaderParameter(a,s.COMPILE_STATUS))throw new Error(`顶点着色器编译失败: ${s.getShaderInfoLog(a)}`);const r=s.createShader(s.FRAGMENT_SHADER);if(s.shaderSource(r,n),s.compileShader(r),!s.getShaderParameter(r,s.COMPILE_STATUS))throw new Error(`片元着色器编译失败: ${s.getShaderInfoLog(r)}`);const c=s.createProgram();if(s.attachShader(c,a),s.attachShader(c,r),s.linkProgram(c),s.deleteShader(a),s.deleteShader(r),!s.getProgramParameter(c,s.LINK_STATUS))throw new Error(`着色器链接失败: ${s.getProgramInfoLog(c)}`);const i={};for(const o of e)i[o]=s.getUniformLocation(c,o);return{prog:c,u:i}}startCompileAsync(t,n,e){const s=this.gl,a=s.createShader(s.VERTEX_SHADER);s.shaderSource(a,t),s.compileShader(a);const r=s.createShader(s.FRAGMENT_SHADER);s.shaderSource(r,n),s.compileShader(r);const c=s.createProgram();return s.attachShader(c,a),s.attachShader(c,r),s.linkProgram(c),{prog:c,vs:a,fs:r,uniformNames:e,info:null}}pollAsyncProgram(t){if(t.info)return t.info;const n=this.gl;if(this.parallelExt&&!n.getProgramParameter(t.prog,this.parallelExt.COMPLETION_STATUS_KHR))return null;if(!n.getProgramParameter(t.prog,n.LINK_STATUS)){const s=n.getShaderInfoLog(t.vs)||"",a=n.getShaderInfoLog(t.fs)||"",r=n.getProgramInfoLog(t.prog)||"";throw new Error(`着色器编译失败: ${a||s||r}`)}n.deleteShader(t.vs),n.deleteShader(t.fs);const e={};for(const s of t.uniformNames)e[s]=n.getUniformLocation(t.prog,s);return t.info={prog:t.prog,u:e},t.info}isSyncSignaled(t){return t?this.gl.getSyncParameter(t,this.gl.SYNC_STATUS)===this.gl.SIGNALED:!0}warmupProgram1x1(t,n){const e=this.gl;if(this.warmupFbo||(this.warmupTex=this.createColorTex(1,1),this.warmupTex2=this.createColorTex(1,1),this.warmupFbo=e.createFramebuffer(),e.bindFramebuffer(e.FRAMEBUFFER,this.warmupFbo),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,this.warmupTex,0),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT1,e.TEXTURE_2D,this.warmupTex2,0)),e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,null),e.bindFramebuffer(e.FRAMEBUFFER,this.warmupFbo),e.drawBuffers(n==="path"?[e.COLOR_ATTACHMENT0,e.COLOR_ATTACHMENT1]:[e.COLOR_ATTACHMENT0]),e.viewport(0,0,1,1),e.disable(e.DEPTH_TEST),e.bindVertexArray(this.quadVao),e.useProgram(t.prog),n==="path"){e.activeTexture(e.TEXTURE1),e.bindTexture(e.TEXTURE_2D,this.triTex),e.activeTexture(e.TEXTURE2),e.bindTexture(e.TEXTURE_2D,this.bvhTex),e.activeTexture(e.TEXTURE3),e.bindTexture(e.TEXTURE_2D,this.matTex),e.activeTexture(e.TEXTURE4),e.bindTexture(e.TEXTURE_2D,this.skyTex),e.uniform1i(t.u.u_prevAccum,0),e.uniform1i(t.u.u_triTex,1),e.uniform1i(t.u.u_bvhTex,2),e.uniform1i(t.u.u_matTex,3),e.uniform1i(t.u.u_skyTex,4),e.uniform4f(t.u.u_camPos,0,2.5,6.5,.45),e.uniform4f(t.u.u_camFwd,0,0,-1,1),e.uniform4f(t.u.u_camRight,1,0,0,0),e.uniform4f(t.u.u_camUp,0,1,0,0),e.uniform4f(t.u.u_dof,0,6,1,wt[this.sceneMode]),e.uniform4f(t.u.u_env,1.5,1,0,0),e.uniform4f(t.u.u_sunDir,.4,.8,.4,1);const a=this.packed&&this.packed.triCount>0?this.packed.triTex.width:1,r=this.packed&&this.packed.bvhNodeCount>0?this.packed.bvhTex.width:1,c=this.packed?this.packed.matTex.width:1;e.uniform4f(t.u.u_texSizes,a,r,c,0),e.uniform4f(t.u.u_resolution,1,1,1,0)}else n==="atrous"?(e.activeTexture(e.TEXTURE1),e.bindTexture(e.TEXTURE_2D,this.warmupTex2),e.uniform1i(t.u.u_inputTex,0),e.uniform1i(t.u.u_albedoTex,1),e.uniform2f(t.u.u_texelSize,1,1),e.uniform4f(t.u.u_params,1,.85,0,3)):(e.activeTexture(e.TEXTURE1),e.bindTexture(e.TEXTURE_2D,this.seaHeightTex??this.warmupTex2),e.uniform1i(t.u.u_prevAccum,0),e.uniform1i(t.u.u_heightTex,1),e.uniform4f(t.u.u_camPos,.5,4.8,14,0),e.uniform4f(t.u.u_camFwd,0,0,-1,.46),e.uniform4f(t.u.u_camRight,1,0,0,1.25),e.uniform4f(t.u.u_camUp,0,1,0,0),e.uniform4f(t.u.u_env,2.5,1,.014,0),e.uniform4f(t.u.u_sunDir,.14,.1,-.98,1),e.uniform4f(t.u.u_texSizes,0,0,0,0),e.uniform2f(t.u.u_resolution,1,1));e.drawArrays(e.TRIANGLES,0,3),e.bindFramebuffer(e.FRAMEBUFFER,null);const s=e.fenceSync(e.SYNC_GPU_COMMANDS_COMPLETE,0);return e.flush(),s}pollWarmupFences(){const t=this.gl;if(this.atrousWarmSync&&this.isSyncSignaled(this.atrousWarmSync)&&(t.deleteSync(this.atrousWarmSync),this.atrousWarmSync=null,this.atrousWarmed=!0),this.seaWarmSync&&this.isSyncSignaled(this.seaWarmSync)&&(t.deleteSync(this.seaWarmSync),this.seaWarmSync=null,this.seaWarmed=!0),this.pathWarmSync&&this.isSyncSignaled(this.pathWarmSync)){t.deleteSync(this.pathWarmSync),this.pathWarmSync=null,this.pathWarmed=!0;const n=Math.round(performance.now()-this.pathWarmStartedAt);console.info(`[Lumina PT] pathtrace GPU warmup fence SIGNALED in ${n} ms`)}}startBackgroundPrecompile(){if(this.precompileStarted)return;this.precompileStarted=!0,this.ensureSeaHeightProgram(),this.ensureSeaProgram(),this.atrousAsync||(this.atrousAsync=this.startCompileAsync(Q,Ut,Vt)),this.pathAsync||(this.pathAsync=this.startCompileAsync(Q,Lt,At));const t=window.setInterval(()=>{try{if(this.pollWarmupFences(),!this.atrousWarmed&&!this.atrousWarmSync&&this.atrousAsync){const n=this.pollAsyncProgram(this.atrousAsync);if(n){this.atrousWarmSync=this.warmupProgram1x1(n,"atrous");return}}if(!this.seaWarmed&&!this.seaWarmSync&&this.seaAsync){const n=this.pollAsyncProgram(this.seaAsync);if(n){this.seaWarmSync=this.warmupProgram1x1(n,"sea");return}}if(!this.pathWarmed&&!this.pathWarmSync&&this.pathAsync){const n=this.pollAsyncProgram(this.pathAsync);if(n){this.pathWarmStartedAt=performance.now(),this.pathWarmSync=this.warmupProgram1x1(n,"path");return}}this.atrousWarmed&&this.seaWarmed&&this.pathWarmed&&window.clearInterval(t)}catch{window.clearInterval(t)}},250)}ensureWhittedProgram(){this.whittedAsync||(this.whittedAsync=this.startCompileAsync(Q,Bt,At));const t=this.pollAsyncProgram(this.whittedAsync);return t&&this.startBackgroundPrecompile(),t}ensurePathProgram(){return this.pathAsync||(this.pathAsync=this.startCompileAsync(Q,Lt,At)),this.pollAsyncProgram(this.pathAsync)}ensureAtrousProgram(){return this.atrousAsync||(this.atrousAsync=this.startCompileAsync(Q,Ut,Vt)),this.pollAsyncProgram(this.atrousAsync)}ensureSeaHeightProgram(){return this.seaHeightAsync||(this.seaHeightAsync=this.startCompileAsync(Q,ae,["u_resolution","u_seaMountains[0]"])),this.pollAsyncProgram(this.seaHeightAsync)}ensureSeaProgram(){return this.seaAsync||(this.seaAsync=this.startCompileAsync(Q,se,["u_prevAccum","u_heightTex","u_camPos","u_camFwd","u_camRight","u_camUp","u_env","u_sunDir","u_texSizes","u_resolution","u_seaMountains[0]"])),this.pollAsyncProgram(this.seaAsync)}ensureSeaHeightBaked(){if(!this.seaHeightDirty&&this.seaHeightTex)return!0;const t=this.ensureSeaHeightProgram();if(!t||!this.packed)return!1;const n=this.gl,e=1024;return(!this.seaHeightTex||!this.seaHeightFbo)&&(this.seaHeightTex=this.createColorTex(e,e),this.seaHeightFbo=n.createFramebuffer(),n.bindFramebuffer(n.FRAMEBUFFER,this.seaHeightFbo),n.framebufferTexture2D(n.FRAMEBUFFER,n.COLOR_ATTACHMENT0,n.TEXTURE_2D,this.seaHeightTex,0)),n.activeTexture(n.TEXTURE1),n.bindTexture(n.TEXTURE_2D,null),n.bindFramebuffer(n.FRAMEBUFFER,this.seaHeightFbo),n.drawBuffers([n.COLOR_ATTACHMENT0]),n.viewport(0,0,e,e),n.disable(n.DEPTH_TEST),n.bindVertexArray(this.quadVao),n.useProgram(t.prog),n.uniform2f(t.u.u_resolution,e,e),n.uniform4fv(t.u["u_seaMountains[0]"],this.packed.seaMountains),n.drawArrays(n.TRIANGLES,0,3),n.bindFramebuffer(n.FRAMEBUFFER,null),this.seaHeightDirty=!1,!0}createColorTex(t,n,e=!1){const s=this.gl,a=s.createTexture();s.bindTexture(s.TEXTURE_2D,a);const r=!e&&this.floatFboExt?s.RGBA16F:s.RGBA8,c=!e&&this.floatFboExt?s.HALF_FLOAT:s.UNSIGNED_BYTE;return s.texImage2D(s.TEXTURE_2D,0,r,t,n,0,s.RGBA,c,null),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_MIN_FILTER,s.LINEAR),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_MAG_FILTER,s.LINEAR),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_WRAP_S,s.CLAMP_TO_EDGE),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_WRAP_T,s.CLAMP_TO_EDGE),a}ensureAccumFBOs(t,n){if(this.fboW===t&&this.fboH===n&&this.accumFbo[0]&&this.accumFbo[1])return;const e=this.gl;for(let s=0;s<2;s++){this.accumTex[s]&&e.deleteTexture(this.accumTex[s]),this.albedoTex[s]&&e.deleteTexture(this.albedoTex[s]),this.accumFbo[s]&&e.deleteFramebuffer(this.accumFbo[s]),this.denoiseTex[s]&&e.deleteTexture(this.denoiseTex[s]),this.denoiseFbo[s]&&e.deleteFramebuffer(this.denoiseFbo[s]);const a=this.createColorTex(t,n),r=this.createColorTex(t,n),c=e.createFramebuffer();e.bindFramebuffer(e.FRAMEBUFFER,c),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,a,0),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT1,e.TEXTURE_2D,r,0),this.accumTex[s]=a,this.albedoTex[s]=r,this.accumFbo[s]=c;const i=this.createColorTex(t,n),o=e.createFramebuffer();e.bindFramebuffer(e.FRAMEBUFFER,o),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,i,0),this.denoiseTex[s]=i,this.denoiseFbo[s]=o}e.bindFramebuffer(e.FRAMEBUFFER,null),this.fboW=t,this.fboH=n,this.frameCount=0}ensureOffscreenPTFBOs(t,n){if(this.ptFboW===t&&this.ptFboH===n&&this.ptAccumFbo[0]&&this.ptOutFbo)return;const e=this.gl;for(let s=0;s<2;s++){this.ptAccumTex[s]&&e.deleteTexture(this.ptAccumTex[s]),this.ptAlbedoTex[s]&&e.deleteTexture(this.ptAlbedoTex[s]),this.ptAccumFbo[s]&&e.deleteFramebuffer(this.ptAccumFbo[s]),this.ptDenoiseTex[s]&&e.deleteTexture(this.ptDenoiseTex[s]),this.ptDenoiseFbo[s]&&e.deleteFramebuffer(this.ptDenoiseFbo[s]);const a=this.createColorTex(t,n),r=this.createColorTex(t,n),c=e.createFramebuffer();e.bindFramebuffer(e.FRAMEBUFFER,c),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,a,0),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT1,e.TEXTURE_2D,r,0),this.ptAccumTex[s]=a,this.ptAlbedoTex[s]=r,this.ptAccumFbo[s]=c;const i=this.createColorTex(t,n),o=e.createFramebuffer();e.bindFramebuffer(e.FRAMEBUFFER,o),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,i,0),this.ptDenoiseTex[s]=i,this.ptDenoiseFbo[s]=o}this.ptOutTex&&e.deleteTexture(this.ptOutTex),this.ptOutFbo&&e.deleteFramebuffer(this.ptOutFbo),this.ptOutTex=this.createColorTex(t,n,!0),this.ptOutFbo=e.createFramebuffer(),e.bindFramebuffer(e.FRAMEBUFFER,this.ptOutFbo),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,this.ptOutTex,0),e.bindFramebuffer(e.FRAMEBUFFER,null),this.ptFboW=t,this.ptFboH=n}uploadFloatTex(t,n){const e=this.gl,s=t??e.createTexture();return e.bindTexture(e.TEXTURE_2D,s),e.texImage2D(e.TEXTURE_2D,0,e.RGBA32F,n.width,n.height,0,e.RGBA,e.FLOAT,n.data),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.NEAREST),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),s}loadSkyTexture(t){if(this.skyLoaded)return;const n=new Image;n.crossOrigin="anonymous",n.onload=()=>{const e=this.gl,s=this.skyTex??e.createTexture();e.bindTexture(e.TEXTURE_2D,s),e.texImage2D(e.TEXTURE_2D,0,e.RGBA,e.RGBA,e.UNSIGNED_BYTE,n),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.REPEAT),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),this.skyTex=s,this.skyLoaded=!0,this.resetAccumulation()},n.src=t}setScene(t,n){this.sceneMode=t,t==="solar"&&this.loadSkyTexture("./textures/milkyway_real_2k.jpg");const e=this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE),s=Le(n,Math.min(2048,e));return this.packed=s,t!=="sea"?(this.triTex=this.uploadFloatTex(this.triTex,s.triTex),this.bvhTex=this.uploadFloatTex(this.bvhTex,s.bvhTex),this.matTex=this.uploadFloatTex(this.matTex,s.matTex),this.gl.bindBuffer(this.gl.ARRAY_BUFFER,this.rasterVbo),this.gl.bufferData(this.gl.ARRAY_BUFFER,s.rasterData,this.gl.STATIC_DRAW),this.whittedAsync||(this.whittedAsync=this.startCompileAsync(Q,Bt,At))):(this.seaHeightDirty=!0,this.ensureSeaHeightProgram(),this.ensureSeaProgram()),this.resetAccumulation(),s.triCount}setParams(t,n,e){this.camera=t,this.renderParams=n,this.lightParams=e,this.resetAccumulation()}setInteracting(t){this.interacting!==t&&(this.interacting=t,this.resetAccumulation())}setAnimating(t){this.animating=t,t||this.resetAccumulation()}setAnimTime(t){this.animTime=t,this.resetAccumulation()}setRenderMode(t){this.renderMode!==t&&(this.renderMode=t,this.resetAccumulation())}getRenderMode(){return this.renderMode}isUsingRasterPreview(){return this.rasterFallbackActive}resetAccumulation(){this.frameCount=0}getSampleCount(){return this.frameCount}startOffscreenPathTrace(t=128){const n=Math.max(320,this.canvas.width),e=Math.max(240,this.canvas.height);this.ptJob?.batchSync&&(this.gl.deleteSync(this.ptJob.batchSync),this.ptJob.batchSync=null),this.pollWarmupFences();const s=!!(this.ensurePathProgram()&&this.ensureAtrousProgram()&&this.pathWarmed&&this.atrousWarmed);return this.ptJob={active:!0,compiling:!s,done:!1,spp:0,targetSpp:t,width:n,height:e,ping:0,sceneMode:this.sceneMode,camera:{...this.camera,position:[...this.camera.position],target:[...this.camera.target]},renderParams:{...this.renderParams},lightParams:{...this.lightParams},animTime:this.animTime,batchSync:null,batchStartedAt:0,batchCount:0,startedAt:performance.now()},console.info(`[Lumina PT] startOffscreenPathTrace target=${t} alreadyReady=${s} (pathWarmed=${this.pathWarmed}, atrousWarmed=${this.atrousWarmed})`),this.getOffscreenPTState()}cancelOffscreenPathTrace(){this.ptJob&&(this.ptJob.batchSync&&(this.gl.deleteSync(this.ptJob.batchSync),this.ptJob.batchSync=null),this.ptJob.active=!1)}getOffscreenPTState(){return this.ptJob?{active:this.ptJob.active,compiling:this.ptJob.compiling,done:this.ptJob.done,spp:this.ptJob.spp,targetSpp:this.ptJob.targetSpp,width:this.ptJob.width,height:this.ptJob.height}:{active:!1,compiling:!1,done:!1,spp:0,targetSpp:128,width:0,height:0}}stepOffscreenPathTrace(t=2){const n=this.ptJob;if(!n||!n.active||!this.packed)return this.getOffscreenPTState();const e=this.gl;this.pollWarmupFences();const s=this.ensurePathProgram(),a=this.ensureAtrousProgram();if(!s||!a)return n.compiling=!0,this.getOffscreenPTState();if(!this.atrousWarmed)return this.atrousWarmSync||(this.atrousWarmSync=this.warmupProgram1x1(a,"atrous")),n.compiling=!0,this.getOffscreenPTState();if(!this.pathWarmed)return this.pathWarmSync||(this.pathWarmStartedAt=performance.now(),this.pathWarmSync=this.warmupProgram1x1(s,"path")),n.compiling=!0,this.getOffscreenPTState();if(n.compiling=!1,n.batchSync){if(!this.isSyncSignaled(n.batchSync))return this.getOffscreenPTState();if(e.deleteSync(n.batchSync),n.batchSync=null,n.batchCount<=3||n.spp>=n.targetSpp){const d=Math.round(performance.now()-n.batchStartedAt),f=Math.round(performance.now()-n.startedAt);console.info(`[Lumina PT] batch #${n.batchCount} GPU done in ${d} ms (spp=${n.spp}/${n.targetSpp}, elapsed=${f} ms)`)}if(n.spp>=n.targetSpp)return n.active=!1,n.done=!0,this.getOffscreenPTState()}this.ensureOffscreenPTFBOs(n.width,n.height);const r=Ct(n.camera.position,n.camera.target,n.camera.fov,n.camera.projection,n.camera.orthoHalfHeight),c=n.width/n.height,i=r.projection==="orthographic"?r.orthoHalfHeight:Math.tan(r.fov*Math.PI/360),o=n.lightParams.sunAzimuth*Math.PI/180,u=n.lightParams.sunElevation*Math.PI/180,h=[Math.cos(u)*Math.sin(o),Math.sin(u),Math.cos(u)*Math.cos(o)];e.disable(e.DEPTH_TEST),e.bindVertexArray(this.quadVao),e.viewport(0,0,n.width,n.height),e.useProgram(s.prog),e.activeTexture(e.TEXTURE1),e.bindTexture(e.TEXTURE_2D,this.triTex),e.activeTexture(e.TEXTURE2),e.bindTexture(e.TEXTURE_2D,this.bvhTex),e.activeTexture(e.TEXTURE3),e.bindTexture(e.TEXTURE_2D,this.matTex),e.activeTexture(e.TEXTURE4),e.bindTexture(e.TEXTURE_2D,this.skyTex),e.uniform1i(s.u.u_prevAccum,0),e.uniform1i(s.u.u_triTex,1),e.uniform1i(s.u.u_bvhTex,2),e.uniform1i(s.u.u_matTex,3),e.uniform1i(s.u.u_skyTex,4),e.uniform4f(s.u.u_camPos,r.pos[0],r.pos[1],r.pos[2],i),e.uniform4f(s.u.u_camFwd,r.forward[0],r.forward[1],r.forward[2],c),e.uniform4f(s.u.u_camRight,r.right[0],r.right[1],r.right[2],r.projection==="orthographic"?1:0),e.uniform4f(s.u.u_dof,n.renderParams.aperture,n.renderParams.focusDist,n.renderParams.maxBounces,wt[n.sceneMode]),e.uniform4f(s.u.u_env,n.lightParams.sunIntensity,n.lightParams.envIntensity,n.renderParams.fogDensity,this.skyLoaded?1:0),e.uniform4f(s.u.u_sunDir,h[0],h[1],h[2],n.lightParams.areaIntensity),e.uniform4f(s.u.u_texSizes,this.packed.triCount>0?this.packed.triTex.width:0,this.packed.bvhNodeCount>0?this.packed.bvhTex.width:0,this.packed.matTex.width,n.animTime);const l=Math.min(t,n.targetSpp-n.spp);for(let d=0;d<l;d++){const f=1-n.ping;e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,null),e.bindFramebuffer(e.FRAMEBUFFER,this.ptAccumFbo[f]),e.drawBuffers([e.COLOR_ATTACHMENT0,e.COLOR_ATTACHMENT1]),e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,this.ptAccumTex[n.ping]),e.uniform4f(s.u.u_camUp,r.up[0],r.up[1],r.up[2],n.spp),e.uniform4f(s.u.u_resolution,n.width,n.height,1,n.spp>0?1:0),e.drawArrays(e.TRIANGLES,0,3),n.ping=f,n.spp++}return e.bindFramebuffer(e.FRAMEBUFFER,null),n.batchStartedAt=performance.now(),n.batchCount++,n.batchSync=e.fenceSync(e.SYNC_GPU_COMMANDS_COMPLETE,0),e.flush(),this.getOffscreenPTState()}renderOffscreenPreview(t,n,e){const s=this.ptJob;if(!s||!s.done||!this.ptOutFbo)return null;const a=this.gl,r=s.width,c=s.height;a.disable(a.DEPTH_TEST),a.bindVertexArray(this.quadVao);let i=this.ptAccumTex[s.ping];const o=n>.01?this.ensureAtrousProgram():null;if(o&&this.ptDenoiseFbo[0]&&this.ptDenoiseFbo[1]){a.useProgram(o.prog),a.viewport(0,0,r,c),a.uniform2f(o.u.u_texelSize,1/r,1/c),a.activeTexture(a.TEXTURE1),a.bindTexture(a.TEXTURE_2D,this.ptAlbedoTex[s.ping]),a.uniform1i(o.u.u_albedoTex,1);const x=[1,2,4,8];let v=i;for(let g=0;g<4;g++){const b=g%2;a.activeTexture(a.TEXTURE0),a.bindTexture(a.TEXTURE_2D,null),a.bindFramebuffer(a.FRAMEBUFFER,this.ptDenoiseFbo[b]),a.drawBuffers([a.COLOR_ATTACHMENT0]),a.activeTexture(a.TEXTURE0),a.bindTexture(a.TEXTURE_2D,v),a.uniform1i(o.u.u_inputTex,0),a.uniform4f(o.u.u_params,x[g],n,g,3),a.drawArrays(a.TRIANGLES,0,3),v=this.ptDenoiseTex[b]}i=v}a.bindFramebuffer(a.FRAMEBUFFER,this.ptOutFbo),a.drawBuffers([a.COLOR_ATTACHMENT0]),a.viewport(0,0,r,c),a.useProgram(this.displayProg.prog),a.activeTexture(a.TEXTURE0),a.bindTexture(a.TEXTURE_2D,i),a.uniform1i(this.displayProg.u.u_accumTex,0),a.uniform2f(this.displayProg.u.u_texelSize,1/r,1/c);const u=qt[e??s.renderParams.style??"realistic"]??0;a.uniform4f(this.displayProg.u.u_post,t,s.renderParams.bloom,.24,u),a.drawArrays(a.TRIANGLES,0,3);const h=new Uint8Array(r*c*4);a.readPixels(0,0,r,c,a.RGBA,a.UNSIGNED_BYTE,h),a.bindFramebuffer(a.FRAMEBUFFER,null),this.ptReadCanvas||(this.ptReadCanvas=document.createElement("canvas"));const l=this.ptReadCanvas;(l.width!==r||l.height!==c)&&(l.width=r,l.height=c);const d=l.getContext("2d"),f=d.createImageData(r,c),p=r*4;for(let x=0;x<c;x++){const v=(c-1-x)*p,g=x*p;f.data.set(h.subarray(v,v+p),g)}return d.putImageData(f,0,0),l.toDataURL("image/png")}pickObject(t,n){if(!this.packed||!this.camera)return null;const e=this.canvas.width/Math.max(1,this.canvas.height),s=Ct(this.camera.position,this.camera.target,this.camera.fov,this.camera.projection,this.camera.orthoHalfHeight),a=s.projection==="orthographic"?s.orthoHalfHeight:Math.tan(s.fov*Math.PI/360),r=a*e,c=t*r,i=n*a;let o,u;s.projection==="orthographic"?(o=[s.pos[0]+s.right[0]*c+s.up[0]*i,s.pos[1]+s.right[1]*c+s.up[1]*i,s.pos[2]+s.right[2]*c+s.up[2]*i],u=s.forward):(o=s.pos,u=k([s.forward[0]+s.right[0]*c+s.up[0]*i,s.forward[1]+s.right[1]*c+s.up[1]*i,s.forward[2]+s.right[2]*c+s.up[2]*i]));let h=null,l=1/0;for(const d of this.packed.objectBounds){const f=Pe(o,u,d.min,d.max);f>0&&f<l&&(l=f,h=d.id)}return h}renderRasterPreview(t,n,e,s,a,r){const c=this.gl;c.bindFramebuffer(c.FRAMEBUFFER,null),c.viewport(0,0,t,n);const i=this.sceneMode==="solar"?[.02,.025,.045]:this.sceneMode==="sculpture"?[.76,.77,.8]:[.16,.15,.14];c.clearColor(i[0],i[1],i[2],1),c.clear(c.COLOR_BUFFER_BIT|c.DEPTH_BUFFER_BIT),c.enable(c.DEPTH_TEST),c.depthFunc(c.LESS),this.packed&&this.packed.rasterVertCount>0&&(c.useProgram(this.rasterProg.prog),c.bindVertexArray(this.rasterVao),c.uniform4f(this.rasterProg.u.u_camPos,e.pos[0],e.pos[1],e.pos[2],s),c.uniform4f(this.rasterProg.u.u_camFwd,e.forward[0],e.forward[1],e.forward[2],a),c.uniform4f(this.rasterProg.u.u_camRight,e.right[0],e.right[1],e.right[2],e.projection==="orthographic"?1:0),c.uniform4f(this.rasterProg.u.u_camUp,e.up[0],e.up[1],e.up[2],0),c.uniform4f(this.rasterProg.u.u_sunDir,r[0],r[1],r[2],this.lightParams.areaIntensity),c.uniform4f(this.rasterProg.u.u_env,this.lightParams.sunIntensity,this.lightParams.envIntensity,wt[this.sceneMode],this.renderParams.exposure),c.drawArrays(c.TRIANGLES,0,this.packed.rasterVertCount)),c.disable(c.DEPTH_TEST),c.bindVertexArray(this.quadVao)}renderFrame(){if(!this.packed||!this.camera||!this.renderParams||!this.lightParams)return!1;const t=this.gl,n=Math.min(window.devicePixelRatio||1,1.5),e=Math.max(1,this.canvas.clientWidth),s=Math.max(1,this.canvas.clientHeight),a=Math.round(e*n),r=Math.round(s*n);(this.canvas.width!==a||this.canvas.height!==r)&&(this.canvas.width=a,this.canvas.height=r,this.frameCount=0);const c=this.renderMode==="pathtrace"&&this.sceneMode!=="sea",i=!c&&this.renderParams.dynamicScale&&(this.interacting||this.animating)?.65:1,o=Math.max(160,Math.round(a*i)),u=Math.max(120,Math.round(r*i));this.ensureAccumFBOs(o,u);const h=Ct(this.camera.position,this.camera.target,this.camera.fov,this.camera.projection,this.camera.orthoHalfHeight),l=o/u,d=h.projection==="orthographic"?h.orthoHalfHeight:Math.tan(h.fov*Math.PI/360),f=this.lightParams.sunAzimuth*Math.PI/180,p=this.lightParams.sunElevation*Math.PI/180,x=[Math.cos(p)*Math.sin(f),Math.sin(p),this.sceneMode==="sea"?-Math.cos(p)*Math.cos(f):Math.cos(p)*Math.cos(f)];let v=null;if(this.sceneMode==="sea"?v=this.ensureSeaHeightBaked()?this.ensureSeaProgram():null:c?(v=this.ensurePathProgram(),this.ensureAtrousProgram()):v=this.ensureWhittedProgram(),!v)return this.rasterFallbackActive=!0,this.sceneMode!=="sea"&&this.renderRasterPreview(a,r,h,d,l,x),!0;this.rasterFallbackActive&&(this.rasterFallbackActive=!1,this.frameCount=0);const g=this.sceneMode==="sea"?16:c?this.maxAccumSamples:8;if(this.frameCount>=g&&!this.interacting&&!this.animating)return!1;const b=1-this.ping,_=this.accumTex[this.ping],T=this.accumFbo[b];if(t.disable(t.DEPTH_TEST),t.bindVertexArray(this.quadVao),t.bindFramebuffer(t.FRAMEBUFFER,T),t.viewport(0,0,o,u),this.sceneMode==="sea")t.drawBuffers([t.COLOR_ATTACHMENT0]),t.useProgram(v.prog),t.activeTexture(t.TEXTURE0),t.bindTexture(t.TEXTURE_2D,_),t.activeTexture(t.TEXTURE1),t.bindTexture(t.TEXTURE_2D,this.seaHeightTex),t.uniform1i(v.u.u_prevAccum,0),t.uniform1i(v.u.u_heightTex,1),t.uniform4f(v.u.u_camPos,h.pos[0],h.pos[1],h.pos[2],h.projection==="orthographic"?1:0),t.uniform4f(v.u.u_camFwd,h.forward[0],h.forward[1],h.forward[2],d),t.uniform4f(v.u.u_camRight,h.right[0],h.right[1],h.right[2],l),t.uniform4f(v.u.u_camUp,h.up[0],h.up[1],h.up[2],this.frameCount),t.uniform4f(v.u.u_env,this.lightParams.sunIntensity,this.lightParams.envIntensity,this.renderParams.fogDensity,0),t.uniform4f(v.u.u_sunDir,x[0],x[1],x[2],this.lightParams.areaIntensity),t.uniform4f(v.u.u_texSizes,0,0,0,this.animTime),t.uniform2f(v.u.u_resolution,o,u),t.uniform4fv(v.u["u_seaMountains[0]"],this.packed.seaMountains),t.drawArrays(t.TRIANGLES,0,3);else{t.drawBuffers(c?[t.COLOR_ATTACHMENT0,t.COLOR_ATTACHMENT1]:[t.COLOR_ATTACHMENT0]),t.useProgram(v.prog),t.activeTexture(t.TEXTURE0),t.bindTexture(t.TEXTURE_2D,_),t.activeTexture(t.TEXTURE1),t.bindTexture(t.TEXTURE_2D,this.triTex),t.activeTexture(t.TEXTURE2),t.bindTexture(t.TEXTURE_2D,this.bvhTex),t.activeTexture(t.TEXTURE3),t.bindTexture(t.TEXTURE_2D,this.matTex),t.activeTexture(t.TEXTURE4),t.bindTexture(t.TEXTURE_2D,this.skyTex),t.uniform1i(v.u.u_prevAccum,0),t.uniform1i(v.u.u_triTex,1),t.uniform1i(v.u.u_bvhTex,2),t.uniform1i(v.u.u_matTex,3),t.uniform1i(v.u.u_skyTex,4);const F=this.interacting||this.animating,A=h.projection==="orthographic"?1:0,P=!F&&this.frameCount>0?1:0;t.uniform4f(v.u.u_camPos,h.pos[0],h.pos[1],h.pos[2],d),t.uniform4f(v.u.u_camFwd,h.forward[0],h.forward[1],h.forward[2],l),t.uniform4f(v.u.u_camRight,h.right[0],h.right[1],h.right[2],A),t.uniform4f(v.u.u_camUp,h.up[0],h.up[1],h.up[2],this.frameCount),t.uniform4f(v.u.u_dof,c?this.renderParams.aperture:0,this.renderParams.focusDist,this.renderParams.maxBounces,wt[this.sceneMode]),t.uniform4f(v.u.u_env,this.lightParams.sunIntensity,this.lightParams.envIntensity,this.renderParams.fogDensity,this.skyLoaded?1:0),t.uniform4f(v.u.u_sunDir,x[0],x[1],x[2],this.lightParams.areaIntensity),t.uniform4f(v.u.u_texSizes,this.packed.triCount>0?this.packed.triTex.width:0,this.packed.bvhNodeCount>0?this.packed.bvhTex.width:0,this.packed.matTex.width,this.animTime),t.uniform4f(v.u.u_resolution,o,u,c?1:0,P),t.drawArrays(t.TRIANGLES,0,3)}let E=this.accumTex[b];const S=c?Math.max(.45,Math.min(.96,1-this.frameCount/190)):0,M=S>.015?this.ensureAtrousProgram():null;if(M&&this.denoiseFbo[0]&&this.denoiseFbo[1]){t.useProgram(M.prog),t.viewport(0,0,o,u),t.uniform2f(M.u.u_texelSize,1/o,1/u),t.activeTexture(t.TEXTURE1),t.bindTexture(t.TEXTURE_2D,this.albedoTex[b]),t.uniform1i(M.u.u_albedoTex,1);const F=[1,2,4,8];let A=E;for(let P=0;P<4;P++){const w=P%2;t.bindFramebuffer(t.FRAMEBUFFER,this.denoiseFbo[w]),t.drawBuffers([t.COLOR_ATTACHMENT0]),t.activeTexture(t.TEXTURE0),t.bindTexture(t.TEXTURE_2D,A),t.uniform1i(M.u.u_inputTex,0),t.uniform4f(M.u.u_params,F[P],S,P,3),t.drawArrays(t.TRIANGLES,0,3),A=this.denoiseTex[w]}E=A}t.bindFramebuffer(t.FRAMEBUFFER,null),t.viewport(0,0,a,r),t.useProgram(this.displayProg.prog),t.activeTexture(t.TEXTURE0),t.bindTexture(t.TEXTURE_2D,E),t.uniform1i(this.displayProg.u.u_accumTex,0),t.uniform2f(this.displayProg.u.u_texelSize,1/o,1/u);const C=qt[this.renderParams.style??"realistic"]??0;return t.uniform4f(this.displayProg.u.u_post,this.renderParams.exposure,this.renderParams.bloom,.24,C),t.drawArrays(t.TRIANGLES,0,3),this.ping=b,this.frameCount++,!0}getObjectBounds(t){if(!this.packed)return null;const n=this.packed.objectBounds.find(i=>i.id===t);if(!n)return null;const e=[(n.min[0]+n.max[0])*.5,(n.min[1]+n.max[1])*.5,(n.min[2]+n.max[2])*.5],s=n.max[0]-n.min[0],a=n.max[1]-n.min[1],r=n.max[2]-n.min[2],c=Math.max(.25,Math.hypot(s,a,r)*.5);return{center:e,radius:c}}exportPNG(){return this.canvas.toDataURL("image/png")}getCameraDistance(){const t=et(this.camera.position,this.camera.target);return Math.hypot(t[0],t[1],t[2])}}const Ft=[{axis:0,label:"X",dir:[1,0,0],color:"#B84A39",hoverColor:"#D65A47"},{axis:1,label:"Y",dir:[0,1,0],color:"#4B7B58",hoverColor:"#5D986D"},{axis:2,label:"Z",dir:[0,0,1],color:"#3E6B9C",hoverColor:"#4E85C2"}];class Oe{constructor(t){y(this,"canvas");y(this,"ctx");y(this,"cssW",1);y(this,"cssH",1);y(this,"dpr",1);y(this,"orientBox",{x:0,y:0,size:92});y(this,"orientTips",[]);y(this,"projectedTransform",null);y(this,"hoverOrient",null);y(this,"hoverAxis",null);y(this,"activeAxis",null);y(this,"dragDelta",0);this.canvas=t;const n=t.getContext("2d");if(!n)throw new Error("无法创建 Gizmo 2D 画布上下文");this.ctx=n}projectPoint(t,n,e,s){const a=et(t,n.pos),r=ot(a,n.forward),c=e/Math.max(1,s),i=n.projection==="orthographic"?n.orthoHalfHeight:Math.tan(n.fov*Math.PI/360),o=i*c,u=ot(a,n.right),h=ot(a,n.up);let l,d;if(n.projection==="orthographic")l=u/Math.max(1e-4,o),d=h/Math.max(1e-4,i);else{if(r<=.05)return null;l=u/(r*o),d=h/(r*i)}return[(l*.5+.5)*e,(.5-d*.5)*s,r]}render(t,n,e){const s=this.canvas.getBoundingClientRect(),a=Math.max(1,Math.round(s.width)),r=Math.max(1,Math.round(s.height)),c=Math.min(window.devicePixelRatio||1,2);(a!==this.cssW||r!==this.cssH||c!==this.dpr)&&(this.cssW=a,this.cssH=r,this.dpr=c,this.canvas.width=Math.round(a*c),this.canvas.height=Math.round(r*c));const i=this.ctx;i.setTransform(c,0,0,c,0,0),i.clearRect(0,0,a,r);const o=Ct(t.position,t.target,t.fov,t.projection,t.orthoHalfHeight);if(this.projectedTransform=null,e&&n){const u=this.projectPoint(n,o,a,r);if(u){const h=o.projection==="orthographic"?o.orthoHalfHeight*2.1:Math.max(.5,u[2]),l=Math.max(.28,h*.16),d=[];let f=!0;for(const p of Ft){const x=[n[0]+p.dir[0]*l,n[1]+p.dir[1]*l,n[2]+p.dir[2]*l],v=this.projectPoint(x,o,a,r);if(!v){f=!1;break}d.push([v[0],v[1]])}f&&(this.projectedTransform={origin:[u[0],u[1]],tips:d,worldLen:l},this.drawTransformGizmo(i,this.projectedTransform))}}this.drawCornerGizmo(i,o,a,r)}drawCornerGizmo(t,n,e,s){const c=e-92-14,i=s-92-14;this.orientBox={x:c,y:i,size:92};const o=c+92*.5,u=i+92*.5,h=29;t.save(),t.fillStyle="rgba(248, 245, 238, 0.86)",t.fillRect(c,i,92,92),t.strokeStyle="rgba(35, 33, 27, 0.20)",t.lineWidth=1,t.strokeRect(c+.5,i+.5,91,91),t.beginPath(),t.moveTo(o-10,u),t.lineTo(o+10,u),t.moveTo(o,u-10),t.lineTo(o,u+10),t.strokeStyle="rgba(35, 33, 27, 0.08)",t.lineWidth=1,t.stroke();const l=[];for(const d of Ft){const f=ot(d.dir,n.right),p=ot(d.dir,n.up),x=-ot(d.dir,n.forward);l.push({x:o+f*h,y:u-p*h,z:x,label:d.label,dir:d.dir,color:d.color,positive:!0}),l.push({x:o-f*(h*.55),y:u+p*(h*.55),z:-x,label:`-${d.label}`,dir:[-d.dir[0],-d.dir[1],-d.dir[2]],color:d.color,positive:!1})}l.sort((d,f)=>d.z-f.z),this.orientTips=l;for(const d of l){const f=this.hoverOrient===d.label,p=d.x-o,x=d.y-u,v=Math.hypot(p,x);if(!d.positive){v>3&&(t.save(),t.setLineDash([2.5,2.5]),t.beginPath(),t.moveTo(o,u),t.lineTo(d.x,d.y),t.strokeStyle=d.color,t.globalAlpha=f?.85:.28,t.lineWidth=f?1.5:1,t.stroke(),t.restore()),f&&(t.beginPath(),t.arc(d.x,d.y,4.5,0,Math.PI*2),t.fillStyle=d.color,t.fill());continue}if(t.globalAlpha=d.z>=-.25||f?1:.45,v>2.5){const g=p/v,b=x/v,_=Math.min(7.5,v*.45),T=d.x-g*_,E=d.y-b*_;t.beginPath(),t.moveTo(o,u),t.lineTo(T,E),t.strokeStyle=d.color,t.lineWidth=f?2.4:1.75,t.lineCap="round",t.stroke();const S=f?4.4:3.4,M=-b,C=g;t.beginPath(),t.moveTo(d.x,d.y),t.lineTo(T+M*S,E+C*S),t.lineTo(T-M*S,E-C*S),t.closePath(),t.fillStyle=d.color,t.fill();const F=Math.max(c+10,Math.min(c+92-10,d.x+g*9.5)),A=Math.max(i+10,Math.min(i+92-10,d.y+b*9.5));t.font=f?"700 11px ui-monospace, SFMono-Regular, Menlo, monospace":"600 10px ui-monospace, SFMono-Regular, Menlo, monospace",t.textAlign="center",t.textBaseline="middle",t.fillStyle=d.color,t.fillText(d.label,F,A)}else t.beginPath(),t.arc(o,u,f?4.5:3.2,0,Math.PI*2),t.fillStyle=d.color,t.fill()}t.globalAlpha=1,t.beginPath(),t.arc(o,u,2.2,0,Math.PI*2),t.fillStyle="#23211B",t.fill(),t.restore()}drawTransformGizmo(t,n){const[e,s]=n.origin;t.save();for(let a=0;a<3;a++){const r=Ft[a],[c,i]=n.tips[a],o=c-e,u=i-s,h=Math.hypot(o,u);if(h<6)continue;const l=this.activeAxis===a,d=this.hoverAxis===a,f=l||d?r.hoverColor:r.color,p=o/h,x=u/h;t.beginPath(),t.moveTo(e,s),t.lineTo(c,i),t.strokeStyle="rgba(250, 248, 242, 0.76)",t.lineWidth=l||d?5:3.6,t.lineCap="round",t.stroke(),t.beginPath(),t.moveTo(e,s),t.lineTo(c,i),t.strokeStyle=f,t.lineWidth=l||d?2.8:2,t.stroke();const v=l||d?10.5:8.8,g=l||d?4.8:3.9,b=c-p*v,_=i-x*v,T=-x,E=p;t.beginPath(),t.moveTo(c,i),t.lineTo(b+T*g,_+E*g),t.lineTo(b-T*g,_-E*g),t.closePath(),t.fillStyle=f,t.fill();const S=c+p*11,M=i+x*11;t.font="700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace",t.textAlign="center",t.textBaseline="middle",t.lineWidth=3,t.strokeStyle="rgba(250, 248, 242, 0.9)",t.strokeText(r.label,S,M),t.fillStyle=f,t.fillText(r.label,S,M)}if(t.beginPath(),t.arc(e,s,4,0,Math.PI*2),t.fillStyle="#FAF8F2",t.fill(),t.strokeStyle="#23211B",t.lineWidth=1.5,t.stroke(),this.activeAxis!==null){const a=Ft[this.activeAxis],r=this.dragDelta>=0?"+":"",c=`Δ${a.label} ${r}${this.dragDelta.toFixed(2)}`;t.font="600 11px ui-monospace, SFMono-Regular, Menlo, monospace";const i=t.measureText(c).width+12,o=e+12,u=s-26;t.fillStyle="rgba(250, 248, 242, 0.94)",t.strokeStyle=a.color,t.lineWidth=1.2,t.fillRect(o,u,i,20),t.strokeRect(o,u,i,20),t.fillStyle="#23211B",t.textAlign="left",t.textBaseline="middle",t.fillText(c,o+6,u+10.5)}t.restore()}hitTestOrientation(t,n){const e=this.orientBox;if(t<e.x||t>e.x+e.size||n<e.y||n>e.y+e.size)return null;for(let s=this.orientTips.length-1;s>=0;s--){const a=this.orientTips[s],r=a.positive?13:9;if(Math.hypot(t-a.x,n-a.y)<=r)return{label:a.label,dir:a.dir}}return null}hitTestTransform(t,n){if(!this.projectedTransform)return null;const[e,s]=this.projectedTransform.origin;let a=null,r=11;for(let c=0;c<3;c++){const[i,o]=this.projectedTransform.tips[c],u=i-e,h=o-s,l=u*u+h*h;if(l<36)continue;const d=Math.max(.12,Math.min(1.15,((t-e)*u+(n-s)*h)/l)),f=e+u*d,p=s+h*d,x=Math.hypot(t-f,n-p);x<r&&(r=x,a=c)}return a}computeAxisDelta(t,n,e){if(!this.projectedTransform)return 0;const[s,a]=this.projectedTransform.origin,[r,c]=this.projectedTransform.tips[t],i=r-s,o=c-a,u=i*i+o*o;return u<16?0:(n*i+e*o)/u*this.projectedTransform.worldLen}}function zt(m,t,n,e=0){const s=n*Math.PI/180;return[m[0]+t*Math.cos(s),m[1]+e,m[2]+t*Math.sin(s)]}function We(){let m=0;const t=n=>({id:`gal_${++m}`,...n});return[t({name:"大理石展台地面",kind:"cube",modelingTag:"基础网格",position:[0,-1.15,0],rotation:[0,0,0],scale:[12,.3,10],subdivision:1,material:"diffuse",color:"#dcd6ca",roughness:.28,ior:1.5,emission:0,texture:"marble",bumpStrength:.35,visible:!0,locked:!0}),t({name:"展馆后墙",kind:"cube",modelingTag:"基础网格",position:[0,2.2,-3.6],rotation:[0,0,0],scale:[12,7,.3],subdivision:1,material:"diffuse",color:"#e6e0d4",roughness:.85,ior:1.5,emission:0,texture:"stone",bumpStrength:.22,visible:!0,locked:!0}),t({name:"暖陶色左墙",kind:"cube",modelingTag:"基础网格",position:[-5.2,2.2,.2],rotation:[0,0,0],scale:[.3,7,9],subdivision:1,material:"diffuse",color:"#c45b3e",roughness:.88,ior:1.5,emission:0,texture:"stone",bumpStrength:.18,visible:!0,locked:!0}),t({name:"青釉色右墙",kind:"cube",modelingTag:"基础网格",position:[5.2,2.2,.2],rotation:[0,0,0],scale:[.3,7,9],subdivision:1,material:"diffuse",color:"#3b7a75",roughness:.88,ior:1.5,emission:0,texture:"stone",bumpStrength:.18,visible:!0,locked:!0}),t({name:"展馆顶棚",kind:"cube",modelingTag:"基础网格",position:[0,5.5,.2],rotation:[0,0,0],scale:[12,.3,9.5],subdivision:1,material:"diffuse",color:"#ece7dd",roughness:.9,ior:1.5,emission:0,texture:"none",bumpStrength:0,visible:!0,locked:!0}),t({name:"顶部柔光面光源",kind:"cube",modelingTag:"区域光源",position:[0,5.28,-.3],rotation:[0,0,0],scale:[4.4,.12,2.8],subdivision:1,material:"emissive",color:"#fff3df",roughness:.2,ior:1.5,emission:7.5,texture:"none",bumpStrength:0,visible:!0,locked:!0}),t({name:"镀金茶壶",kind:"teapot",modelingTag:"双三次 Bézier 样条",position:[-2.15,-.15,.15],rotation:[0,34,0],scale:[1.35,1.35,1.35],subdivision:24,material:"metal",color:"#dfb165",roughness:.1,ior:1.5,emission:0,texture:"none",bumpStrength:0,visible:!0,spinSpeed:[0,14,0]}),t({name:"折射水晶球",kind:"sphere",modelingTag:"参数曲面",position:[.1,-.22,.7],rotation:[0,0,0],scale:[1.55,1.55,1.55],subdivision:28,material:"glass",color:"#eefaff",roughness:.015,ior:1.52,emission:0,texture:"none",bumpStrength:0,visible:!0}),t({name:"明亮式钻石",kind:"diamond",modelingTag:"多面体切面网格",position:[-.25,-.45,-1.35],rotation:[12,22,0],scale:[1.25,1.25,1.25],subdivision:16,material:"glass",color:"#d9f2ff",roughness:.01,ior:2.15,emission:0,texture:"none",bumpStrength:0,visible:!0,spinSpeed:[0,22,0]}),t({name:"分形水晶簇",kind:"crystal",modelingTag:"分形晶体几何",position:[2.25,-.22,.35],rotation:[0,-24,0],scale:[1.5,1.5,1.5],subdivision:16,material:"glass",color:"#a8d8ff",roughness:.04,ior:1.58,emission:0,texture:"none",bumpStrength:0,visible:!0}),t({name:"啮合齿轮组",kind:"gearTrain",modelingTag:"精密机械网格",position:[2.35,.35,-1.65],rotation:[90,-20,0],scale:[1.1,1.1,1.1],subdivision:16,material:"metal",color:"#c9a66b",roughness:.22,ior:1.5,emission:0,texture:"none",bumpStrength:.12,visible:!0,spinSpeed:[0,0,18]}),t({name:"古典胡桃木花瓶",kind:"vase",modelingTag:"样条旋转曲面",position:[-2.45,-.22,-1.75],rotation:[0,0,0],scale:[1.4,1.4,1.4],subdivision:24,material:"diffuse",color:"#b57b4c",roughness:.36,ior:1.5,emission:0,texture:"wood",bumpStrength:.28,visible:!0})]}function Xe(){let m=0;const t=e=>({id:`sea_${++m}`,...e}),n=[["左岸岬角",-52,-26,32,30],["海中孤岛",26,-78,14,16],["远岸主峰",-82,-185,42,52],["连绵山脊",-28,-225,28,44],["右岸群峰",92,-180,38,48]];return[t({name:"物理海面（6阶波浪+焦散）",kind:"plane",modelingTag:"解析隐式场 SDF",position:[0,0,0],rotation:[0,0,0],scale:[280,1,280],subdivision:1,material:"glass",color:"#1b4f5c",roughness:.075,ior:1.333,emission:0,texture:"none",bumpStrength:0,visible:!0,locked:!0,seaAnchor:"water"}),...n.map(([e,s,a,r,c])=>t({name:e,kind:"cube",modelingTag:"分形山脉 Ridged fBm",position:[s,0,a],rotation:[0,0,0],scale:[c,r,c],subdivision:1,material:"diffuse",color:"#3b332a",roughness:.85,ior:1.5,emission:0,texture:"stone",bumpStrength:.4,visible:!0,locked:!0,seaAnchor:"mountain"}))]}function je(){let m=0;const t=x=>({id:`sol_${++m}`,...x}),n=t({name:"太阳",kind:"sphere",modelingTag:"程序化对流发光体",position:[0,0,0],rotation:[0,0,0],scale:[4.8,4.8,4.8],subdivision:44,material:"emissive",color:"#ff9a2e",roughness:.5,ior:1.5,emission:5.5,texture:"none",bumpStrength:0,visible:!0,locked:!0,spinSpeed:[0,8,0]}),e=(x,v,g,b,_,T)=>t({name:x,kind:"sphere",modelingTag:"参数球面 + 分形纹理",position:zt([0,0,0],v,b),rotation:[0,0,0],scale:[_,_,_],subdivision:32,material:"planet",color:T,roughness:.8,ior:1.5,emission:0,texture:"none",bumpStrength:.25,visible:!0,locked:!0,orbit:{radius:v,speed:g,phase:b},spinSpeed:[0,22,0]}),s=e("水星",4.4,24,22,.48,"#a89f91"),a=e("金星",6.1,18,58,.76,"#e6c88e"),r=e("地球",8.2,14,315,.88,"#3b73b8"),c=t({name:"月球",kind:"sphere",modelingTag:"参数球面",position:zt(r.position,1.35,45),rotation:[0,0,0],scale:[.26,.26,.26],subdivision:20,material:"planet",color:"#c4c6ca",roughness:.9,ior:1.5,emission:0,texture:"none",bumpStrength:.3,visible:!0,locked:!0,orbit:{radius:1.35,speed:55,phase:45,parentId:r.id}}),i=e("火星",10.2,11,118,.65,"#c45e3e"),o=e("木星",14,7.5,20,2,"#d4ab7c"),u=e("土星",18,5.5,248,1.68,"#dfca98"),h=t({name:"土星环",kind:"ring",modelingTag:"参数环带",position:[...u.position],rotation:[18,0,12],scale:[1.7,1.7,1.7],subdivision:48,material:"planet",color:"#cbb682",roughness:.75,ior:1.5,emission:0,texture:"none",bumpStrength:0,visible:!0,locked:!0,orbit:{radius:0,speed:0,phase:0,parentId:u.id}}),l=e("天王星",21.6,4.2,155,1.15,"#8ccad6"),d=e("海王星",24.8,3.2,335,1.08,"#537ac9"),p=[[11.4,35,.55,.66,9],[11.9,52,-.4,.48,8.2],[12.2,18,.9,.44,7.8],[11.6,76,-.65,.56,8.5],[12,142,-.35,.52,8.1],[11.8,235,-.5,.5,8.7],[12.1,285,.42,.58,7.9],[16.2,46,-1.1,.82,5.8]].map(([x,v,g,b,_],T)=>t({name:`分形陨石 ${T+1}`,kind:"asteroid",modelingTag:"分形位移网格",position:zt([0,0,0],x,v,g),rotation:[T*31,T*47,T*19],scale:[b,b,b],subdivision:16,material:"diffuse",color:"#7e7165",roughness:.92,ior:1.5,emission:0,texture:"stone",bumpStrength:.45,visible:!0,locked:!0,orbit:{radius:x,speed:_,phase:v,yOffset:g},spinSpeed:[12,18,8]}));return[n,s,a,r,c,i,o,u,h,l,d,...p]}function Ge(){return[]}const $t={gallery:{id:"gallery",label:"流光展馆",subtitle:"室内光追场景",camera:{position:[0,1.55,8.8],target:[0,.35,-.4],fov:50,projection:"perspective",orthoHalfHeight:3.4},render:{maxBounces:6,aperture:0,focusDist:8.6,fogDensity:.005,exposure:1.42,bloom:.28,dynamicScale:!0,style:"realistic"},light:{sunAzimuth:32,sunElevation:48,sunIntensity:1.2,envIntensity:.45,areaIntensity:1},build:We},sea:{id:"sea",label:"山与海",subtitle:"地形与海面",camera:{position:[.5,4.8,14],target:[0,3.6,-32],fov:50,projection:"perspective",orthoHalfHeight:8},render:{maxBounces:4,aperture:0,focusDist:16,fogDensity:.014,exposure:1.08,bloom:.22,dynamicScale:!0,style:"realistic"},light:{sunAzimuth:8,sunElevation:6,sunIntensity:2.5,envIntensity:1,areaIntensity:1},build:Xe},solar:{id:"solar",label:"太阳系",subtitle:"行星轨道演示",camera:{position:[18.5,6.2,19.5],target:[0,0,0],fov:48,projection:"perspective",orthoHalfHeight:14},render:{maxBounces:4,aperture:0,focusDist:26,fogDensity:0,exposure:1.1,bloom:.42,dynamicScale:!0,style:"realistic"},light:{sunAzimuth:30,sunElevation:35,sunIntensity:2.4,envIntensity:.9,areaIntensity:1},build:je},sculpture:{id:"sculpture",label:"实验几何",subtitle:"空白几何画布",camera:{position:[0,1.85,11.8],target:[0,-.05,0],fov:48,projection:"perspective",orthoHalfHeight:4.8},render:{maxBounces:5,aperture:0,focusDist:11.8,fogDensity:0,exposure:1.05,bloom:.16,dynamicScale:!0,style:"realistic"},light:{sunAzimuth:38,sunElevation:56,sunIntensity:2.2,envIntensity:1,areaIntensity:1},build:Ge}};class qe{constructor(){y(this,"engine");y(this,"shellEl",document.getElementById("app"));y(this,"canvas",document.getElementById("gl-canvas"));y(this,"gizmoCanvas",document.getElementById("gizmo-canvas"));y(this,"gizmo");y(this,"ptModalEl",document.getElementById("pt-modal"));y(this,"ptModalMetaEl",document.getElementById("pt-modal-meta"));y(this,"ptPreviewImgEl",document.getElementById("pt-preview-img"));y(this,"ptModalControlsEl",document.getElementById("pt-modal-controls"));y(this,"ptModalCloseBtn",document.getElementById("pt-modal-close"));y(this,"ptModalSaveBtn",document.getElementById("pt-modal-save"));y(this,"ptPreviewUrl","");y(this,"ptPreviewExp",1.25);y(this,"ptPreviewDenoise",.85);y(this,"ptPreviewStyle","realistic");y(this,"ptPreviewSpp",128);y(this,"ptPreviewMode","gallery");y(this,"ptPreviewIsSea",!1);y(this,"treeEl",document.getElementById("scene-tree"));y(this,"inspectorEl",document.getElementById("inspector-body"));y(this,"countEl",document.getElementById("obj-count"));y(this,"hudModeEl",document.getElementById("hud-mode"));y(this,"hudStatsEl",document.getElementById("hud-stats"));y(this,"stSceneEl",document.getElementById("st-scene"));y(this,"stTrisEl",document.getElementById("st-tris"));y(this,"stSppEl",document.getElementById("st-spp"));y(this,"stFpsEl",document.getElementById("st-fps"));y(this,"stProjEl",document.getElementById("st-proj"));y(this,"stMsgEl",document.getElementById("st-msg"));y(this,"btnAnim",document.getElementById("btn-anim"));y(this,"btnProj",document.getElementById("btn-proj"));y(this,"btnSnapshot",document.getElementById("btn-snapshot"));y(this,"btnImmersive",document.getElementById("btn-immersive"));y(this,"btnExitImmersive",document.getElementById("btn-exit-immersive"));y(this,"addMenu",document.getElementById("add-menu"));y(this,"mode","gallery");y(this,"objects",[]);y(this,"selectedId",null);y(this,"activeTab","props");y(this,"camera");y(this,"renderParams");y(this,"lightParams");y(this,"animating",!1);y(this,"animTime",0);y(this,"lastTick",performance.now());y(this,"fpsFrames",0);y(this,"fpsTimer",performance.now());y(this,"currentFps",0);y(this,"triCount",0);y(this,"addCounter",0);y(this,"ready",!1);y(this,"hdExporting",!1);y(this,"hdTargetSpp",128);y(this,"resumeAnimAfterExport",!1);y(this,"tick",t=>{const n=Math.min(.05,(t-this.lastTick)/1e3);if(this.lastTick=t,this.animating){this.animTime+=n,this.engine.setAnimTime(this.animTime);let i=!1;for(const o of this.objects){if(o.orbit){const u=(o.orbit.phase+this.animTime*o.orbit.speed)*Math.PI/180,h=o.orbit.parentId?this.objects.find(d=>d.id===o.orbit.parentId):null,l=h?h.position:[0,0,0];o.position=[l[0]+o.orbit.radius*Math.cos(u),l[1]+(o.orbit.yOffset??0),l[2]+o.orbit.radius*Math.sin(u)],i=!0}o.spinSpeed&&(o.rotation=[o.rotation[0]+o.spinSpeed[0]*n,o.rotation[1]+o.spinSpeed[1]*n,o.rotation[2]+o.spinSpeed[2]*n],i=!0)}i&&this.mode!=="sea"&&(this.triCount=this.engine.setScene(this.mode,this.objects))}let e=!1;try{e=this.engine.renderFrame()}catch(i){const o=i instanceof Error?i.message:String(i);this.setStatus("渲染异常："+o),console.error(i);return}e&&this.fpsFrames++,t-this.fpsTimer>=400&&(this.currentFps=Math.round(this.fpsFrames*1e3/(t-this.fpsTimer)),this.fpsFrames=0,this.fpsTimer=t);const s=this.selectedId?this.objects.find(i=>i.id===this.selectedId):null;if(this.shellEl.dataset.immersive!=="true"&&this.camera?this.gizmo.render(this.camera,s&&!s.locked&&this.mode!=="sea"?s.position:null,!0):this.gizmoCanvas.width>0&&this.gizmoCanvas.getContext("2d")?.clearRect(0,0,this.gizmoCanvas.width,this.gizmoCanvas.height),this.hdExporting&&this.mode!=="sea"){const i=this.engine.stepOffscreenPathTrace(2),o=this.btnSnapshot.querySelector(".ui-key__label");i.compiling?o&&(o.textContent="编译路径追踪…"):i.active?(o&&(o.textContent=`取消 ${Math.min(i.spp,i.targetSpp)}/${i.targetSpp}`),this.setStatus(`后台路径追踪出图中（${i.spp}/${i.targetSpp}）…`)):i.done&&(this.hdExporting=!1,o&&(o.textContent="路径追踪出图"),this.openPreviewModal(i))}const r=this.engine.getSampleCount(),c=this.engine.isUsingRasterPreview()?"快速预览 · 编译光追中":this.mode==="sea"?`${r} SPP`:this.animating?"实时光追 · 动画":`实时光追 · ${r}×AA`;this.hudStatsEl.textContent=`${c} · ${this.currentFps||"--"} FPS`,this.stSppEl.textContent=this.mode==="sea"?`${r} SPP`:`${r}×AA`,this.stFpsEl.textContent=`${this.currentFps||"--"} FPS`,requestAnimationFrame(this.tick)});this.engine=new Ue(this.canvas),this.gizmo=new Oe(this.gizmoCanvas),this.bindEvents(),this.exposeApi(),this.loadPreset("gallery"),this.ready=!0,requestAnimationFrame(this.tick)}exposeApi(){window.LUMINA={switchPreset:t=>{this.loadPreset(t),this.ready=!0},setProjection:t=>this.setProjection(t),setAnimation:t=>this.setAnimation(t),setAperture:t=>{this.renderParams.aperture=t,this.engine.setParams(this.camera,this.renderParams,this.lightParams),this.renderInspector()},setStyle:t=>{this.renderParams.style=t,this.engine.setParams(this.camera,this.renderParams,this.lightParams),this.activeTab==="render"&&this.renderInspector()},addObject:t=>this.addObject(t),focusObject:t=>this.focusObject(t??this.selectedId??void 0),startExport:(t=128)=>{this.hdTargetSpp=t,this.hdExporting=!0,this.engine.startOffscreenPathTrace(t)},setPreviewDenoise:t=>{this.ptPreviewDenoise=t,this.refreshPreviewImage()},getStats:()=>({mode:this.mode,spp:this.ready?this.engine.getSampleCount():0,tris:this.triCount,objects:this.objects.length,projection:this.camera?.projection||"perspective"})}}cancelHdExport(t=!0){if(this.hdExporting){this.hdExporting=!1,this.engine.cancelOffscreenPathTrace();const n=this.btnSnapshot.querySelector(".ui-key__label");n&&(n.textContent="路径追踪出图"),this.resumeAnimAfterExport&&(this.resumeAnimAfterExport=!1,this.setAnimation(!0))}t&&this.engine.getRenderMode()!=="whitted"&&this.engine.setRenderMode("whitted")}closePreviewModal(){this.ptModalEl.hidden=!0,this.resumeAnimAfterExport&&(this.resumeAnimAfterExport=!1,this.setAnimation(!0))}refreshPreviewImage(){if(this.ptPreviewIsSea)return;const t=this.engine.renderOffscreenPreview(this.ptPreviewExp,this.ptPreviewDenoise,this.ptPreviewStyle);t&&(this.ptPreviewUrl=t,this.ptPreviewImgEl.src=t)}openPreviewModal(t,n){if(this.ptPreviewSpp=t.spp,this.ptPreviewMode=this.mode,this.ptPreviewExp=this.renderParams.exposure,this.ptPreviewDenoise=.85,this.ptPreviewStyle=this.renderParams.style??"realistic",this.ptPreviewIsSea=!!n,this.ptModalMetaEl.textContent=`${t.spp} SPP · ${t.width}×${t.height}`,this.ptModalControlsEl.innerHTML="",n)this.ptPreviewUrl=n,this.ptPreviewImgEl.src=n;else{const e=document.createElement("div");e.className="lum-modal__ctrl-item",e.appendChild(this.makeGauge("曝光",.4,2.4,.02,this.ptPreviewExp,r=>r.toFixed(2),r=>{this.ptPreviewExp=r,this.refreshPreviewImage()},this.renderParams.exposure));const s=document.createElement("div");s.className="lum-modal__ctrl-item",s.appendChild(this.makeGauge("降噪强度",0,1,.02,this.ptPreviewDenoise,r=>`${Math.round(r*100)}%`,r=>{this.ptPreviewDenoise=r,this.refreshPreviewImage()},.85));const a=document.createElement("div");a.appendChild(this.makeBankField("风格",[["realistic","写实"],["pixel","像素"],["toon","卡通"],["oil","油画"],["ink","水墨"]],this.ptPreviewStyle,r=>{this.ptPreviewStyle=r,this.refreshPreviewImage()})),this.ptModalControlsEl.append(e,s,a),this.refreshPreviewImage()}this.ptModalEl.hidden=!1,this.setStatus(`路径追踪成图已就绪（${t.spp} SPP），可微调曝光与降噪后保存`)}loadPreset(t){this.cancelHdExport(!0);const n=$t[t];n&&(this.mode=t,this.objects=n.build(),this.selectedId=null,this.camera={position:[...n.camera.position],target:[...n.camera.target],fov:n.camera.fov,projection:n.camera.projection,orthoHalfHeight:n.camera.orthoHalfHeight},this.renderParams={...n.render},this.lightParams={...n.light},this.animTime=0,this.setAnimation(!1),this.triCount=this.engine.setScene(this.mode,this.objects),this.engine.setParams(this.camera,this.renderParams,this.lightParams),document.querySelectorAll("[data-preset]").forEach(e=>{e.dataset.active=e.dataset.preset===t?"true":"false"}),this.hudModeEl.textContent=`${n.label} · ${n.subtitle}`,this.stSceneEl.textContent=n.label,this.stTrisEl.textContent=String(this.triCount),this.syncProjButton(),this.renderTree(),this.renderInspector(),this.setStatus(`场景：${n.label}`))}syncScene(){this.triCount=this.engine.setScene(this.mode,this.objects),this.stTrisEl.textContent=String(this.triCount),this.renderTree()}setProjection(t){if(this.camera.projection=t,t==="orthographic"){const n=this.engine.getCameraDistance();this.camera.orthoHalfHeight=Math.max(1.5,n*Math.tan(this.camera.fov*Math.PI/360)*.92)}this.engine.setParams(this.camera,this.renderParams,this.lightParams),this.syncProjButton(),this.activeTab==="camera"&&this.renderInspector(),this.setStatus(t==="orthographic"?"正交投影":"透视投影")}syncProjButton(){const t=this.camera.projection==="orthographic",n=this.btnProj.querySelector(".ui-key__label");n&&(n.textContent=t?"正交":"透视"),this.btnProj.dataset.active=t?"true":"false",this.stProjEl.textContent=t?"正交":"透视"}setAnimation(t){this.animating=t,this.engine.setAnimating(t),this.btnAnim.dataset.active=t?"true":"false",this.setStatus(t?"动画运行中":"动画已暂停")}setImmersive(t){this.shellEl.dataset.immersive=t?"true":"false",this.btnExitImmersive.hidden=!t,this.btnImmersive.dataset.active=t?"true":"false"}addObject(t){const n={sphere:["球体","参数球面"],cube:["立方体","基础网格"],torus:["圆环面","参数曲面"],cone:["圆锥","旋转曲面"],cylinder:["圆柱","旋转曲面"],icosahedron:["二十面体","测地多面体"],mobius:["莫比乌斯环","参数曲面"],helix:["螺旋弹簧","扫描曲面"],teapot:["茶壶","双三次样条"],hat:["墨西哥帽","参数曲面"],torusKnot:["环面纽结","参数曲面"],diamond:["钻石","切面网格"],goblet:["酒杯","样条旋转"],vase:["花瓶","样条旋转"],crystal:["水晶簇","分形几何"],asteroid:["陨石","分形位移"],gearTrain:["齿轮组","机械网格"],pillar:["罗马石柱","凹槽曲面"],plane:["平面","基础网格"],ring:["圆环带","参数环带"],seashell:["海螺","螺线曲面"]},[e,s]=n[t]||[t,"网格"],a=(++this.addCounter*7%11-5)*.35,r=(this.addCounter*5%7-3)*.25,c=t==="diamond"||t==="goblet"||t==="crystal"?"glass":t==="teapot"||t==="gearTrain"||t==="torusKnot"||t==="helix"?"metal":"diffuse",i={id:`usr_${Date.now()}_${this.addCounter}`,name:`${e} ${this.addCounter}`,kind:t,modelingTag:s,position:[a,-.25,r],rotation:t==="gearTrain"?[90,0,0]:[0,20,0],scale:[1.15,1.15,1.15],subdivision:24,material:c,color:t==="diamond"?"#dff4ff":t==="teapot"?"#d49a5c":"#8aa2b8",roughness:c==="metal"?.12:.2,ior:t==="diamond"?2.15:1.52,emission:0,texture:"none",bumpStrength:0,visible:!0};this.objects.push(i),this.selectedId=i.id,this.activeTab="props",this.syncTabs(),this.syncScene(),this.renderInspector(),this.setStatus(`已添加 ${i.name}`)}setCameraPreset(t){const n=$t[this.mode];if(t==="default")this.camera.position=[...n.camera.position],this.camera.target=[...n.camera.target],this.camera.fov=n.camera.fov;else{const e=Math.max(4,this.engine.getCameraDistance()),s=this.camera.target;t==="front"&&(this.camera.position=[s[0],s[1]+e*.12,s[2]+e]),t==="side"&&(this.camera.position=[s[0]+e,s[1]+e*.12,s[2]]),t==="top"&&(this.camera.position=[s[0],s[1]+e*.98,s[2]+e*.08]),t==="iso"&&(this.camera.position=[s[0]+e*.62,s[1]+e*.48,s[2]+e*.62])}this.engine.setParams(this.camera,this.renderParams,this.lightParams),this.setStatus("已切换视角")}focusObject(t){const n=t??this.selectedId;if(!n)return;const e=this.objects.find(o=>o.id===n);if(!e)return;const s=this.engine.getObjectBounds(n),a=s?s.center:[...e.position],r=s?s.radius:Math.max(.5,Math.max(e.scale[0],e.scale[1],e.scale[2])*.65),c=k(et(this.camera.position,this.camera.target)),i=Math.max(2.2,r*2.9);this.camera.target=a,this.camera.position=it(a,ht(c,i)),this.camera.projection==="orthographic"&&(this.camera.orthoHalfHeight=Math.max(1.2,r*1.45)),this.renderParams.focusDist=Number(i.toFixed(1)),this.engine.setParams(this.camera,this.renderParams,this.lightParams),this.setStatus(`已聚焦：${e.name}`)}bindEvents(){document.querySelectorAll("[data-preset]").forEach(l=>{l.addEventListener("click",()=>{const d=l.dataset.preset;d&&this.loadPreset(d)})}),document.getElementById("btn-add-toggle").addEventListener("click",l=>{l.stopPropagation(),this.addMenu.hidden=!this.addMenu.hidden}),this.addMenu.querySelectorAll("[data-add]").forEach(l=>{l.addEventListener("click",()=>{this.addMenu.hidden=!0,this.addObject(l.dataset.add)})}),document.addEventListener("click",()=>{this.addMenu.hidden=!0}),this.btnAnim.addEventListener("click",()=>{this.resumeAnimAfterExport=!1,this.setAnimation(!this.animating)}),this.btnProj.addEventListener("click",()=>{this.setProjection(this.camera.projection==="perspective"?"orthographic":"perspective")}),this.ptModalCloseBtn.addEventListener("click",()=>this.closePreviewModal()),this.ptModalEl.addEventListener("click",l=>{l.target===this.ptModalEl&&this.closePreviewModal()}),this.ptModalSaveBtn.addEventListener("click",()=>{if(!this.ptPreviewUrl)return;const l=document.createElement("a");l.href=this.ptPreviewUrl,l.download=`Lumina3D_${this.ptPreviewMode}_${this.ptPreviewSpp}spp_pathtrace.png`,l.click(),this.setStatus(`已保存 ${this.ptPreviewSpp} SPP 路径追踪 PNG`)}),this.btnSnapshot.addEventListener("click",()=>{if(this.hdExporting){this.cancelHdExport(!0),this.setStatus("已取消后台出图");return}if(this.mode==="sea"){const f=this.engine.exportPNG();this.openPreviewModal({active:!1,compiling:!1,done:!0,spp:this.engine.getSampleCount(),targetSpp:16,width:this.canvas.width,height:this.canvas.height},f);return}this.resumeAnimAfterExport=this.animating,this.animating&&this.setAnimation(!1),this.hdExporting=!0;const l=this.engine.startOffscreenPathTrace(this.hdTargetSpp),d=this.btnSnapshot.querySelector(".ui-key__label");d&&(d.textContent=l.compiling?"编译路径追踪…":`取消 0/${this.hdTargetSpp}`),this.setStatus("已在后台启动路径追踪出图，主视口保持实时光追")}),this.btnImmersive.addEventListener("click",()=>this.setImmersive(!0)),this.btnExitImmersive.addEventListener("click",()=>this.setImmersive(!1)),document.getElementById("btn-reset-scene").addEventListener("click",()=>this.loadPreset(this.mode)),document.querySelectorAll("[data-tab]").forEach(l=>{l.addEventListener("click",()=>{this.activeTab=l.dataset.tab,this.syncTabs(),this.renderInspector()})}),window.addEventListener("keydown",l=>{if(!(l.target instanceof HTMLInputElement||l.target instanceof HTMLTextAreaElement))if(l.code==="Space")l.preventDefault(),this.setAnimation(!this.animating);else if(l.key==="f"||l.key==="F"){const d=this.shellEl.dataset.immersive==="true";this.setImmersive(!d)}else l.key==="Escape"&&(this.ptModalEl.hidden?this.setImmersive(!1):this.closePreviewModal())});let n="none",e=null,s=null,a=0,r=0,c=0,i=0,o=!1;this.canvas.addEventListener("contextmenu",l=>l.preventDefault()),this.canvas.addEventListener("pointerdown",l=>{if(!this.ready)return;const d=this.canvas.getBoundingClientRect(),f=l.clientX-d.left,p=l.clientY-d.top;if(l.button===0&&this.shellEl.dataset.immersive!=="true"){const x=this.gizmo.hitTestOrientation(f,p);if(x){const b=Math.max(1.2,this.engine.getCameraDistance()),_=[x.dir[0],x.dir[1],x.dir[2]];Math.abs(_[1])>.98&&(_[2]=.015);const T=k(_);this.camera.position=it(this.camera.target,ht(T,b)),this.engine.setParams(this.camera,this.renderParams,this.lightParams),this.setStatus(`视角对齐：${x.label} 轴`);return}const v=this.gizmo.hitTestTransform(f,p),g=this.selectedId?this.objects.find(b=>b.id===this.selectedId):null;if(v!==null&&g&&!g.locked&&this.mode!=="sea"){this.canvas.setPointerCapture(l.pointerId),a=c=l.clientX,r=i=l.clientY,o=!0,n="gizmo",e=v,s=[...g.position],this.gizmo.activeAxis=v,this.gizmo.dragDelta=0,this.engine.setInteracting(!0);return}}this.canvas.setPointerCapture(l.pointerId),a=c=l.clientX,r=i=l.clientY,o=!1,n=l.button===2||l.shiftKey?"pan":"orbit",this.engine.setInteracting(!0)}),this.canvas.addEventListener("pointermove",l=>{if(n==="none"){if(this.ready&&this.shellEl.dataset.immersive!=="true"){const p=this.canvas.getBoundingClientRect(),x=l.clientX-p.left,v=l.clientY-p.top,g=this.gizmo.hitTestOrientation(x,v),b=g?null:this.gizmo.hitTestTransform(x,v);this.gizmo.hoverOrient=g?g.label:null,this.gizmo.hoverAxis=b,this.canvas.style.cursor=g||b!==null?"pointer":""}return}const d=l.clientX-c,f=l.clientY-i;if(c=l.clientX,i=l.clientY,Math.hypot(l.clientX-a,l.clientY-r)>4&&(o=!0),n==="gizmo"&&e!==null&&s){const p=this.selectedId?this.objects.find(x=>x.id===this.selectedId):null;if(p){const x=this.gizmo.computeAxisDelta(e,l.clientX-a,l.clientY-r),v=[...s];v[e]=Number((s[e]+x).toFixed(3)),p.position=v,this.gizmo.dragDelta=x,this.triCount=this.engine.setScene(this.mode,this.objects),this.engine.setParams(this.camera,this.renderParams,this.lightParams)}return}if(n==="orbit"){const p=et(this.camera.position,this.camera.target),x=Math.max(.5,Math.hypot(p[0],p[1],p[2]));let v=Math.atan2(p[0],p[2])-d*.0065,g=Math.acos(Math.max(-.995,Math.min(.995,p[1]/x)))-f*.0065;g=Math.max(.08,Math.min(Math.PI-.08,g)),this.camera.position=[this.camera.target[0]+x*Math.sin(g)*Math.sin(v),this.camera.target[1]+x*Math.cos(g),this.camera.target[2]+x*Math.sin(g)*Math.cos(v)]}else{const p=k(et(this.camera.target,this.camera.position)),x=k(ct(p,[0,1,0])),v=k(ct(x,p)),b=this.engine.getCameraDistance()*.0014,_=it(ht(x,-d*b),ht(v,f*b));this.camera.position=it(this.camera.position,_),this.camera.target=it(this.camera.target,_)}this.engine.setParams(this.camera,this.renderParams,this.lightParams)});const u=l=>{if(n==="none")return;const d=n==="gizmo";try{this.canvas.releasePointerCapture(l.pointerId)}catch{}if(n="none",e=null,s=null,this.gizmo.activeAxis=null,this.gizmo.dragDelta=0,this.engine.setInteracting(!1),d){this.renderInspector();return}if(!o&&l.button===0){const f=this.canvas.getBoundingClientRect(),p=(l.clientX-f.left)/f.width*2-1,x=1-(l.clientY-f.top)/f.height*2,v=this.engine.pickObject(p,x);if(this.selectedId=v,v){this.activeTab="props",this.syncTabs();const g=this.objects.find(b=>b.id===v);this.setStatus(g?`已选：${g.name}`:"未选中")}this.renderTree(),this.renderInspector()}};this.canvas.addEventListener("pointerup",u),this.canvas.addEventListener("pointercancel",u),this.canvas.addEventListener("dblclick",l=>{if(!this.ready)return;const d=this.canvas.getBoundingClientRect(),f=(l.clientX-d.left)/d.width*2-1,p=1-(l.clientY-d.top)/d.height*2,x=this.engine.pickObject(f,p);x&&(this.selectedId=x,this.activeTab="props",this.syncTabs(),this.renderTree(),this.renderInspector(),this.focusObject(x))});let h=null;this.canvas.addEventListener("wheel",l=>{if(!this.ready)return;l.preventDefault(),this.engine.setInteracting(!0);const d=l.deltaY>0?1.09:.915;if(this.camera.projection==="orthographic")this.camera.orthoHalfHeight=Math.max(.8,Math.min(45,this.camera.orthoHalfHeight*d));else{const f=et(this.camera.position,this.camera.target),p=Math.hypot(f[0],f[1],f[2]),x=Math.max(1.2,Math.min(120,p*d));this.camera.position=it(this.camera.target,ht(k(f),x))}this.engine.setParams(this.camera,this.renderParams,this.lightParams),h!==null&&window.clearTimeout(h),h=window.setTimeout(()=>this.engine.setInteracting(!1),140)},{passive:!1})}syncTabs(){document.querySelectorAll("[data-tab]").forEach(t=>{t.dataset.active=t.dataset.tab===this.activeTab?"true":"false"})}renderTree(){if(this.countEl.textContent=String(this.objects.length),this.treeEl.innerHTML="",this.objects.length===0){const t=document.createElement("div");t.className="lum-empty",t.textContent="暂无物体，点右上角「添加」创建",this.treeEl.appendChild(t);return}for(const t of this.objects){const n=document.createElement("div");n.className="lum-tree-item",n.dataset.selected=t.id===this.selectedId?"true":"false";const e=document.createElement("div"),s=document.createElement("div");s.className="lum-tree-name",s.textContent=t.name;const a=document.createElement("div");a.className="lum-tree-tag",a.textContent=t.modelingTag,e.append(s,a);const r=document.createElement("button");r.className="lum-tree-vis",r.dataset.vis=t.visible?"true":"false",r.textContent=t.visible?"显":"隐",r.addEventListener("click",c=>{c.stopPropagation(),t.visible=!t.visible,this.syncScene()}),n.addEventListener("click",()=>{this.selectedId=t.id,this.activeTab="props",this.syncTabs(),this.renderTree(),this.renderInspector()}),n.addEventListener("dblclick",()=>{this.selectedId=t.id,this.focusObject(t.id)}),n.append(e,r),this.treeEl.appendChild(n)}}renderInspector(){this.inspectorEl.innerHTML="",this.activeTab==="props"?this.renderPropsTab():this.activeTab==="render"?this.renderRenderTab():this.activeTab==="light"?this.renderLightTab():this.renderCameraTab()}makeDrawer(t,n,e="",s=!0){const a=document.createElement("section");a.className="ui-drawer",a.dataset.open=s?"true":"false";const r=document.createElement("button");r.type="button",r.className="ui-drawer__head",r.innerHTML=`<span class="ui-drawer__index">${t}</span><span class="ui-drawer__title">${n}</span><span class="ui-drawer__summary">${e}</span>`,r.addEventListener("click",()=>{a.dataset.open=a.dataset.open==="true"?"false":"true"});const c=document.createElement("div");c.className="ui-drawer__body";const i=document.createElement("div");return i.className="ui-drawer__inner",c.appendChild(i),a.append(r,c),{root:a,body:i}}makeGauge(t,n,e,s,a,r,c,i=a){const o=document.createElement("div");o.className="ui-field";const u=document.createElement("span");u.className="ui-field__label",u.textContent=t;const h=document.createElement("div");h.className="ui-gauge",h.tabIndex=0,h.setAttribute("role","slider"),h.setAttribute("aria-label",t),h.setAttribute("aria-valuemin",String(n)),h.setAttribute("aria-valuemax",String(e));const l=document.createElement("div");l.className="ui-gauge__track";const d=document.createElement("div");d.className="ui-gauge__fill";const f=document.createElement("div");f.className="ui-gauge__ticks";for(let T=0;T<11;T++)f.appendChild(document.createElement("span"));const p=document.createElement("div");p.className="ui-gauge__thumb",h.append(l,d,f,p);const x=document.createElement("span");x.className="ui-field__value";let v=a;const g=(T,E)=>{const S=Math.max(n,Math.min(e,T)),M=Math.round((S-n)/s)*s+n;v=Number(M.toFixed(6));const C=e>n?(v-n)/(e-n)*100:0;h.style.setProperty("--ui-gauge-pos",`${C.toFixed(2)}%`),h.setAttribute("aria-valuenow",String(v)),x.textContent=r(v),E&&c(v)};g(a,!1);const b=T=>{const E=h.getBoundingClientRect();if(E.width<=0)return;const S=Math.max(0,Math.min(1,(T-E.left)/E.width));g(n+S*(e-n),!0)};h.addEventListener("pointerdown",T=>{T.preventDefault(),h.setPointerCapture(T.pointerId),h.dataset.dragging="true",this.engine.setInteracting(!0),b(T.clientX)}),h.addEventListener("pointermove",T=>{h.dataset.dragging==="true"&&b(T.clientX)});const _=T=>{if(h.dataset.dragging==="true"){try{h.releasePointerCapture(T.pointerId)}catch{}h.dataset.dragging="false",this.engine.setInteracting(!1)}};return h.addEventListener("pointerup",_),h.addEventListener("pointercancel",_),h.addEventListener("dblclick",()=>g(i,!0)),h.addEventListener("keydown",T=>{T.key==="ArrowLeft"||T.key==="ArrowDown"?(T.preventDefault(),g(v-s,!0)):T.key==="ArrowRight"||T.key==="ArrowUp"?(T.preventDefault(),g(v+s,!0)):T.key==="Home"?(T.preventDefault(),g(n,!0)):T.key==="End"&&(T.preventDefault(),g(e,!0))}),o.append(u,h,x),o}makeBankField(t,n,e,s){const a=document.createElement("div");a.className="ui-field",a.dataset.stacked="true";const r=document.createElement("span");r.className="ui-field__label",r.textContent=t;const c=document.createElement("span");c.className="ui-field__value",c.textContent=n.find(([o])=>o===e)?.[1]??"";const i=document.createElement("div");i.className="ui-bank lum-bank-inline";for(const[o,u]of n){const h=document.createElement("button");h.type="button",h.textContent=u,h.dataset.active=o===e?"true":"false",h.addEventListener("click",()=>{i.querySelectorAll("button").forEach(l=>{l.dataset.active=l===h?"true":"false"}),c.textContent=u,s(o)}),i.appendChild(h)}return a.append(r,c,i),a}renderPropsTab(){const t=this.objects.find(f=>f.id===this.selectedId);if(!t){const f=document.createElement("div");f.className="lum-empty",f.textContent=this.objects.length===0?"当前为空画布，点右上角「添加」创建模型。":`共 ${this.objects.length} 个物体，${this.triCount} 个三角面。点击画面或左侧列表选中物体，双击可聚焦。`,this.inspectorEl.appendChild(f);return}const n=this.makeDrawer("01","基础信息",t.modelingTag,!0),e=document.createElement("div");e.className="ui-field ui-field--key";const s=document.createElement("span");s.className="ui-field__label",s.textContent="名称";const a=document.createElement("input");a.className="lum-text-input",a.value=t.name,a.addEventListener("change",()=>{t.name=a.value.trim()||t.name,this.renderTree()}),e.append(s,a),n.body.appendChild(e);const r=document.createElement("button");r.type="button",r.className="ui-key",r.innerHTML='<span class="ui-key__led"></span><span class="ui-key__label">聚焦物体</span>',r.addEventListener("click",()=>this.focusObject(t.id)),n.body.appendChild(r),this.inspectorEl.appendChild(n.root);const c=this.makeDrawer("02","变换与细分",t.locked?"锁定":"",!0);if(!t.locked)c.body.appendChild(this.makeGauge("位置 X",-12,12,.05,t.position[0],p=>p.toFixed(2),p=>{t.position[0]=p,this.syncScene()})),c.body.appendChild(this.makeGauge("位置 Y",-6,10,.05,t.position[1],p=>p.toFixed(2),p=>{t.position[1]=p,this.syncScene()})),c.body.appendChild(this.makeGauge("位置 Z",-12,12,.05,t.position[2],p=>p.toFixed(2),p=>{t.position[2]=p,this.syncScene()})),c.body.appendChild(this.makeGauge("旋转 Y",-180,180,1,t.rotation[1],p=>`${Math.round(p)}°`,p=>{t.rotation[1]=p,this.syncScene()})),c.body.appendChild(this.makeGauge("缩放",.2,4,.05,t.scale[0],p=>`${p.toFixed(2)}×`,p=>{t.scale=[p,p,p],this.syncScene()})),["sphere","cube","ring","torus","cone","cylinder","icosahedron","mobius","helix","teapot","hat","torusKnot"].includes(t.kind)&&c.body.appendChild(this.makeGauge("细分数",6,64,2,t.subdivision,p=>`${Math.round(p)}`,p=>{t.subdivision=Math.round(p),this.syncScene()}));else{const f=document.createElement("p");f.className="ui-note",f.textContent="该物体已锁定位置，仅可调整材质与纹理。",c.body.appendChild(f)}this.inspectorEl.appendChild(c.root);const i=this.makeDrawer("03","材质与纹理","",!0);i.body.appendChild(this.makeBankField("材质类型",[["diffuse","漫反射"],["metal","金属"],["glass","折射"],["emissive","发光"]],t.material==="planet"?"diffuse":t.material,f=>{t.material=f,f==="emissive"&&t.emission<=0&&(t.emission=5),this.syncScene(),this.renderInspector()}));const o=document.createElement("div");o.className="ui-field ui-field--key";const u=document.createElement("span");u.className="ui-field__label",u.textContent="基础色";const h=document.createElement("div");h.className="lum-color-wrap";const l=document.createElement("input");l.type="color",l.className="lum-color-input",l.value=t.color;const d=document.createElement("span");if(d.className="lum-color-hex",d.textContent=t.color.toUpperCase(),l.addEventListener("input",()=>{t.color=l.value,d.textContent=t.color.toUpperCase(),this.syncScene()}),h.append(l,d),o.append(u,h),i.body.appendChild(o),t.material!=="emissive"&&i.body.appendChild(this.makeGauge("粗糙度",.01,1,.01,t.roughness,f=>f.toFixed(2),f=>{t.roughness=f,this.syncScene()})),t.material==="glass"&&i.body.appendChild(this.makeGauge("折射率",1.05,2.42,.01,t.ior,f=>f.toFixed(2),f=>{t.ior=f,this.syncScene()})),i.body.appendChild(this.makeBankField("程序纹理",[["none","无"],["checker","棋盘"],["marble","大理石"],["wood","木纹"],["stone","砂岩"]],t.texture,f=>{t.texture=f,this.syncScene(),this.renderInspector()})),t.texture!=="none"&&i.body.appendChild(this.makeGauge("凹凸强度",0,1,.02,t.bumpStrength,f=>f.toFixed(2),f=>{t.bumpStrength=f,this.syncScene()})),!t.locked){const f=document.createElement("button");f.type="button",f.className="ui-key lum-danger-key",f.innerHTML='<span class="ui-key__led"></span><span class="ui-key__label">删除</span>',f.addEventListener("click",()=>{this.objects=this.objects.filter(p=>p.id!==t.id),this.selectedId=null,this.syncScene(),this.renderInspector(),this.setStatus(`已删除 ${t.name}`)}),i.body.appendChild(f)}this.inspectorEl.appendChild(i.root)}renderRenderTab(){const t={realistic:"写实",pixel:"像素",toon:"卡通",oil:"油画",ink:"水墨"},n=this.makeDrawer("01","画面风格",t[this.renderParams.style],!0);n.body.appendChild(this.makeBankField("后处理",[["realistic","写实"],["pixel","像素"],["toon","卡通"],["oil","油画"],["ink","水墨"]],this.renderParams.style,a=>{this.renderParams.style=a,this.engine.setParams(this.camera,this.renderParams,this.lightParams),this.renderInspector(),this.setStatus(`风格：${t[a]}`)})),this.inspectorEl.appendChild(n.root);const e=this.makeDrawer("02","渲染参数",`${this.renderParams.maxBounces} 跳`,!0);e.body.appendChild(this.makeGauge("弹射次数",1,6,1,this.renderParams.maxBounces,a=>`${Math.round(a)}`,a=>{this.renderParams.maxBounces=Math.round(a),this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),e.body.appendChild(this.makeGauge("曝光",.5,2.2,.02,this.renderParams.exposure,a=>`${a.toFixed(2)}`,a=>{this.renderParams.exposure=a,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),e.body.appendChild(this.makeGauge("泛光",0,.8,.02,this.renderParams.bloom,a=>a.toFixed(2),a=>{this.renderParams.bloom=a,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),this.inspectorEl.appendChild(e.root);const s=this.makeDrawer("03","景深与雾化","",!0);s.body.appendChild(this.makeGauge("景深光圈",0,.25,.005,this.renderParams.aperture,a=>a.toFixed(3),a=>{this.renderParams.aperture=a,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),s.body.appendChild(this.makeGauge("对焦距离",1.5,35,.2,this.renderParams.focusDist,a=>`${a.toFixed(1)} m`,a=>{this.renderParams.focusDist=a,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),s.body.appendChild(this.makeGauge("雾化浓度",0,.04,.001,this.renderParams.fogDensity,a=>a.toFixed(3),a=>{this.renderParams.fogDensity=a,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),this.inspectorEl.appendChild(s.root)}renderLightTab(){const t=this.makeDrawer("01","光照",`${this.lightParams.sunElevation}°`,!0);t.body.appendChild(this.makeGauge("主光方位",-180,180,1,this.lightParams.sunAzimuth,n=>`${Math.round(n)}°`,n=>{this.lightParams.sunAzimuth=n,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),t.body.appendChild(this.makeGauge("主光仰角",2,85,1,this.lightParams.sunElevation,n=>`${Math.round(n)}°`,n=>{this.lightParams.sunElevation=n,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),t.body.appendChild(this.makeGauge("主光强度",.2,4,.05,this.lightParams.sunIntensity,n=>n.toFixed(2),n=>{this.lightParams.sunIntensity=n,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),t.body.appendChild(this.makeGauge("面光强度",.2,2.5,.05,this.lightParams.areaIntensity,n=>n.toFixed(2),n=>{this.lightParams.areaIntensity=n,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),t.body.appendChild(this.makeGauge("环境光强",.1,2,.05,this.lightParams.envIntensity,n=>n.toFixed(2),n=>{this.lightParams.envIntensity=n,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),this.inspectorEl.appendChild(t.root)}renderCameraTab(){const t=this.makeDrawer("01","投影",this.camera.projection==="orthographic"?"正交":"透视",!0);t.body.appendChild(this.makeBankField("投影方式",[["perspective","透视投影"],["orthographic","正交投影"]],this.camera.projection,e=>this.setProjection(e))),t.body.appendChild(this.makeGauge("视场角",24,75,1,this.camera.fov,e=>`${Math.round(e)}°`,e=>{this.camera.fov=e,this.engine.setParams(this.camera,this.renderParams,this.lightParams)})),this.inspectorEl.appendChild(t.root);const n=this.makeDrawer("02","预设视角","",!0);n.body.appendChild(this.makeBankField("视角预设",[["default","默认"],["front","正视"],["side","侧视"],["top","俯视"],["iso","等轴"]],"default",e=>this.setCameraPreset(e))),this.inspectorEl.appendChild(n.root)}setStatus(t){this.stMsgEl.textContent=t}}new qe;
