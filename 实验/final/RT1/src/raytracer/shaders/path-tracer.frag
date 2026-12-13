#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

// GPU 路径追踪 — WebGL2 片元着色器（GLSL ES 3.00）
// 从 path-tracer.wgsl 移植：场景数据由 storage buffer 改为 RGBA32F 纹理 + texelFetch。
//
// 三角形纹理布局：每三角形 8 texel（v0 / e1 / e2 / face_norm / n0 / n1 / n2 / data）
//   线性 texel 索引 = triIndex * 8 + field，再由纹理宽度换算为 (x, y)。
// 材质纹理布局：每材质 3 texel（type_albedo / fuzz_ior / absorption）
//   线性 texel 索引 = matIndex * 3 + field。

uniform vec4 u_camera_pos;
uniform vec4 u_camera_forward;
uniform vec4 u_camera_right;
uniform vec4 u_camera_up;
uniform vec4 u_hw_hh_fl;    // x=halfWidth, y=halfHeight, z=focalLength
uniform vec4 u_params1;     // x=aaSamples, y=maxDepth, z=width, w=height
uniform vec4 u_params2;     // x=triCount, y=matCount, z=frameCount
uniform vec4 u_frame_seed;  // x=随机种子, y=天空模式, w=银河贴图有效
uniform vec4 u_light_dir;   // 方向光方向（指向光源）
uniform vec4 u_light_color; // rgb=颜色, w=强度

uniform sampler2D u_triangles;
uniform sampler2D u_materials;
uniform sampler2D u_sky_texture;
// 山与海程序化场景参数：vec4[0] = (海面高度, 0, 0, 0)；vec4[1..5] = (山峰x, 山峰z, 山峰高度, 山峰半径)
uniform vec4 u_sea_mountains[6];

out vec4 fragColor;

const float PI = 3.14159265359;
const float INF = 1e30;

// 简易 LCG 伪随机数（32 位无符号整数回绕）
float rand(inout uint state) {
  state = state * 1664525u + 1013904223u;
  return float(state & 0x00ffffffu) / float(0x01000000u);
}

// 单位球内随机点（拒绝采样，次数有界）
vec3 randomInUnitSphere(inout uint state) {
  for (int i = 0; i < 10; i++) {
    float x = rand(state) * 2.0 - 1.0;
    float y = rand(state) * 2.0 - 1.0;
    float z = rand(state) * 2.0 - 1.0;
    float sq = x * x + y * y + z * z;
    if (sq <= 1.0 && sq > 0.001) {
      float inv = 1.0 / sqrt(sq);
      return vec3(x * inv, y * inv, z * inv);
    }
  }
  return vec3(0.0, 1.0, 0.0);
}

vec3 reflectVec(vec3 i, vec3 n) {
  return i - 2.0 * dot(i, n) * n;
}

vec3 refractVec(vec3 uv, vec3 n, float etaiOverEtat) {
  float cosTheta = min(dot(-uv, n), 1.0);
  vec3 rOutPerp = (uv + n * cosTheta) * etaiOverEtat;
  vec3 rOutParallel = n * -sqrt(abs(1.0 - dot(rOutPerp, rOutPerp)));
  return rOutPerp + rOutParallel;
}

float schlick(float cosine, float refIdx) {
  float r0 = (1.0 - refIdx) / (1.0 + refIdx);
  r0 = r0 * r0;
  return r0 + (1.0 - r0) * pow(1.0 - cosine, 5.0);
}

struct HitResult {
  float t;
  vec3 point;
  vec3 normal;
  bool frontFace;
  int matIdx;
};

// 从三角形纹理按线性 texel 索引取一个 vec4
vec4 fetchTri(int triIndex, int field) {
  int w = textureSize(u_triangles, 0).x;
  int linear = triIndex * 8 + field;
  ivec2 tc = ivec2(linear % w, linear / w);
  return texelFetch(u_triangles, tc, 0);
}

vec4 fetchMat(int matIndex, int field) {
  int w = textureSize(u_materials, 0).x;
  int linear = matIndex * 3 + field;
  ivec2 tc = ivec2(linear % w, linear / w);
  return texelFetch(u_materials, tc, 0);
}

// Möller-Trumbore 三角形求交
HitResult intersectTriangle(vec3 ro, vec3 rd, int triIndex) {
  HitResult hr;
  hr.t = INF;
  hr.point = vec3(0.0);
  hr.normal = vec3(0.0);
  hr.frontFace = false;
  hr.matIdx = -1;

  vec4 v0 = fetchTri(triIndex, 0);
  vec4 e1 = fetchTri(triIndex, 1);
  vec4 e2 = fetchTri(triIndex, 2);
  vec4 fn = fetchTri(triIndex, 3);
  vec4 n0 = fetchTri(triIndex, 4);
  vec4 n1 = fetchTri(triIndex, 5);
  vec4 n2 = fetchTri(triIndex, 6);
  vec4 data = fetchTri(triIndex, 7);

  vec3 h = cross(rd, e2.xyz);
  float a = dot(e1.xyz, h);
  if (abs(a) < 1e-7) return hr;

  float f = 1.0 / a;
  vec3 s = ro - v0.xyz;
  float u = f * dot(s, h);
  if (u < 0.0 || u > 1.0) return hr;

  vec3 q = cross(s, e1.xyz);
  float v = f * dot(rd, q);
  if (v < 0.0 || u + v > 1.0) return hr;

  float t = f * dot(e2.xyz, q);
  if (t < 1e-4) return hr;

  float w = 1.0 - u - v;
  vec3 interpN = normalize(n0.xyz * w + n1.xyz * u + n2.xyz * v);
  bool frontFace = dot(rd, fn.xyz) < 0.0;

  hr.t = t;
  hr.point = ro + rd * t;
  hr.normal = frontFace ? interpN : -interpN;
  hr.frontFace = frontFace;
  hr.matIdx = int(data.x);
  return hr;
}

// 暴力遍历全部三角形（阶段 3 换为 BVH 栈式遍历）
HitResult intersectScene(vec3 ro, vec3 rd) {
  HitResult best;
  best.t = INF;
  best.point = vec3(0.0);
  best.normal = vec3(0.0);
  best.frontFace = false;
  best.matIdx = -1;

  int nTri = int(u_params2.x);
  for (int i = 0; i < nTri; i++) {
    HitResult hr = intersectTriangle(ro, rd, i);
    if (hr.t > 0.0 && hr.t < best.t) {
      best = hr;
    }
  }
  return best;
}

// ── 程序化噪声（行星/太阳表面起伏）──
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), u.x),
        mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), u.x), u.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), u.x),
        mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), u.x), u.y),
    u.z);
}

float fbm3(vec3 p) {
  float a = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    a += amp * vnoise3(p);
    p = p * 2.13 + vec3(11.7);
    amp *= 0.5;
  }
  return a;
}

float starField(vec3 d) {
  vec3 p = d * 360.0;
  vec3 id = floor(p);
  vec3 f = fract(p);
  float h = hash31(id);
  float star = step(0.994, h);
  float d2 = dot(f - 0.5, f - 0.5);
  float core = smoothstep(0.12, 0.0, d2);
  return star * core;
}

// ── 2D 值噪声 / fbm（程序化海景：地形、波浪、云）──
float hash22(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}

float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash22(i), hash22(i + vec2(1.0, 0.0)), u.x),
    mix(hash22(i + vec2(0.0, 1.0)), hash22(i + vec2(1.0, 1.0)), u.x),
    u.y);
}

float fbm2(vec2 p) {
  float a = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    a += amp * vnoise2(p);
    p = p * 2.17 + vec2(11.7, 5.3);
    amp *= 0.5;
  }
  return a;
}

// ── 程序化海景（skyMode==1，对标 douyin 教程 9 步：地形/大气/水体/反射/云）──
float seaTerrainHeight(vec2 xz) {
  // 山只存在于山峰锚点的高斯包内 + 山脚局部细节；海上严格 h=0，
  // 避免地形 raymarch 在开阔海面误命中（v3 教训）。
  float h = 0.0;
  for (int i = 1; i < 6; i++) {
    vec4 m = u_sea_mountains[i];
    float r = max(m.w, 0.001);
    vec2 d = (xz - m.xy) / r;
    float g = exp(-dot(d, d) * 2.0);
    if (g > 0.003) {
      h += m.z * g;
      // 山脊起伏：主脊 fbm 让轮廓出现峰谷，高频细节制造锯齿山脊线
      float ridge = fbm2(xz * 0.13 + float(i) * 17.3);
      ridge = 1.0 - abs(ridge * 2.0 - 1.0); // ridged noise：脊状
      h += m.z * g * (ridge - 0.5) * 0.9;
      h += g * (fbm2(xz * 0.5 + float(i) * 5.1) - 0.5) * m.z * 0.25;
    }
  }
  return h;
}

vec3 seaTerrainNormal(vec2 xz, float e) {
  float h0 = seaTerrainHeight(xz);
  float hx = seaTerrainHeight(xz + vec2(e, 0.0));
  float hz = seaTerrainHeight(xz + vec2(0.0, e));
  return normalize(vec3(h0 - hx, e, h0 - hz));
}

// 海面波浪高度场：多 octave fbm（近处细波纹产生 glitter，远处平滑成镜面）
float seaWaveHeight(vec2 q) {
  return fbm2(q * 0.14) * 1.0 + fbm2(q * 0.45 + 3.1) * 0.35
       + fbm2(q * 1.6 + 7.7) * 0.10 + fbm2(q * 5.0 + 13.1) * 0.02;
}

// 大气天空：瑞利 + 米氏 + 太阳盘 + 体积云（仅向上方向使用）
vec3 seaSky(vec3 d) {
  d = normalize(d);
  vec3 sunDir = normalize(-u_light_dir.xyz);
  float sd = clamp(dot(d, sunDir), -1.0, 1.0);
  float t = clamp(d.y, 0.0, 1.0);
  // 瑞利：黄昏配色（地平线浓橙 → 天顶深蓝）
  vec3 horizon = vec3(0.92, 0.45, 0.18);
  vec3 zenith = vec3(0.015, 0.025, 0.08);
  vec3 sky = mix(horizon, zenith, pow(t, 0.5));
  // 米氏：太阳周围暖光晕 + 朝向太阳一侧的暖色调
  float mie = pow(clamp(sd, 0.0, 1.0), 3.0);
  sky += vec3(0.55, 0.32, 0.14) * mie * 0.35;
  float glow = pow(max(sd, 0.0), 900.0) * 10.0 + pow(max(sd, 0.0), 48.0) * 0.9;
  sky += vec3(1.0, 0.80, 0.50) * glow;
  // 太阳盘
  sky += vec3(1.0, 0.93, 0.78) * smoothstep(0.99975, 0.99995, sd) * 6.0;

  // 体积云：向上射线，低步数累积密度（tier 控制预算）
  int cloudSteps = 0;
  if (u_params2.w > 1.5) cloudSteps = 10;      // 路径追踪档
  else if (u_params2.w > 0.5) cloudSteps = 5;  // Whitted 档
  if (cloudSteps > 0 && d.y > 0.02) {
    float cb = 12.0;       // 云底
    float ct = 22.0;       // 云顶
    if (d.y > cb / 400.0) {
      float t0 = cb / max(d.y, 0.05);
      float t1 = ct / max(d.y, 0.05);
      float step = (t1 - t0) / float(cloudSteps);
      float acc = 0.0;
      for (int i = 0; i < 10; i++) {
        if (i >= cloudSteps) break;
        float tt = t0 + (float(i) + 0.5) * step;
        vec2 cp = d.xz / max(d.y, 0.05) * tt;
        float dens = fbm2(cp * 0.035 + vec2(0.0, 13.7)) * 1.2;
        dens = smoothstep(0.40, 0.85, dens) * (1.0 - 0.55 * fbm2(cp * 0.14));
        acc += dens;
      }
      float cloud = clamp(acc * step * 0.03, 0.0, 1.0);
      // 彩色相位：云底被夕阳染橙、云顶偏紫
      vec3 cloudCol = mix(vec3(0.42, 0.22, 0.14), vec3(0.72, 0.68, 0.78), t);
      sky = mix(sky, cloudCol * (0.9 + 0.5 * clamp(sd, 0.0, 1.0)), cloud * 0.75);
    }
  }
  return sky;
}

// 海景全场景：地形 / 海面 / 天空（miss 射线入口）
vec3 renderSea(vec3 ro, vec3 rd) {
  float seaY = u_sea_mountains[0].x;
  vec3 sunDir = normalize(-u_light_dir.xyz);
  // 注意：不能对向上射线（rd.y > 0）提前返回天空——山体（锚点高斯峰，高 21~30）
  // 远高于相机（y≈3），看向山的射线方向分量向上，必须继续 raymarch 才能命中。
  // 开阔海面与纯天空方向 raymarch 会快速飞离地形（diff 递增），几步后耗尽步数
  // 再落到下方海面/天空分支，开销可控。

  float tSea = (rd.y < -1e-4) ? (seaY - ro.y) / rd.y : -1.0;
  float tMax = tSea > 0.0 ? tSea : 600.0;

  int maxSteps = 120;
  if (u_params2.w < 0.5) maxSteps = 32;
  else if (u_params2.w < 1.5) maxSteps = 56;

  float t = 0.0;
  float lastStep = 0.0;
  for (int i = 0; i < 120; i++) {
    if (i >= maxSteps || t > tMax) break;
    vec3 p = ro + rd * t;
    float h = seaTerrainHeight(p.xz);
    float diff = p.y - h;
    if (diff < 0.0) {
      // 二分精化命中点，消除阶梯锯齿
      float lo = max(0.0, t - lastStep);
      float hi = t;
      for (int k = 0; k < 4; k++) {
        float mid = (lo + hi) * 0.5;
        vec3 mp = ro + rd * mid;
        float dm = mp.y - seaTerrainHeight(mp.xz);
        if (dm < 0.0) hi = mid; else lo = mid;
      }
      p = ro + rd * hi;
      t = hi;
      // 命中地形
      vec3 N = seaTerrainNormal(p.xz, 0.3);
      // 坡向材质：陡坡偏岩、平缓偏草（教程：按坡度和高度划分材质）
      float slope = 1.0 - clamp(N.y, 0.0, 1.0);
      vec3 grass = vec3(0.10, 0.14, 0.08);
      vec3 rock = vec3(0.16, 0.14, 0.12);
      vec3 albedo = mix(grass, rock, smoothstep(0.15, 0.55, slope));
      albedo = mix(vec3(0.06, 0.08, 0.05), albedo, smoothstep(0.0, 2.5, h));
      // 直接光 + 阴影射线（向太阳 raymarch 软阴影）
      vec3 L = sunDir;
      float NdotL = max(dot(N, L), 0.0);
      float shadow = 1.0;
      float st = 0.3;
      for (int s = 0; s < 48; s++) {
        vec3 sp = p + N * 0.4 + L * st;
        if (st > 90.0) break;
        float sh = seaTerrainHeight(sp.xz);
        if (sp.y < sh) { shadow = 0.25; break; }
        st += max(0.8, (sp.y - sh) * 0.6);
      }
      vec3 sunCol = vec3(1.0, 0.85, 0.62);
      vec3 ambSky = seaSky(N);
      vec3 lit = albedo * (sunCol * NdotL * 1.6 * shadow + ambSky * 0.55 + vec3(0.10, 0.08, 0.06));
      // 大气雾：距离拉远融入天空（远山渐淡成橙雾剪影，但保留山体轮廓对比）
      float fog = 1.0 - exp(-t * t * 1.6e-5);
      lit = mix(lit, seaSky(rd), fog);
      return lit;
    }
    lastStep = max(0.05, diff * 0.5);
    t += lastStep;
  }

  // 海面
  if (tSea > 0.0) {
    vec3 p = ro + rd * tSea;
    vec2 xz = p.xz;
    // 波浪：多 octave fbm 高度场 + 数值微分法线
    // 步长随距离增大：近处细波纹（glitter 光路），远处平滑成镜面（抗锯齿）
    float e = 0.12 + tSea * 0.004;
    float h0 = seaWaveHeight(xz);
    float hx = seaWaveHeight(xz + vec2(e, 0.0));
    float hz = seaWaveHeight(xz + vec2(0.0, e));
    vec3 N = normalize(vec3(-(hx - h0) / e, 1.0, -(hz - h0) / e));
    vec3 V = normalize(-rd);
    vec3 refl = reflectVec(normalize(rd), N);
    float cosTheta = max(dot(V, N), 0.0);
    float F = schlick(cosTheta, 0.033);
    vec3 skyRefl = seaSky(refl);
    // 水体：深水蓝绿，掠射角更透
    float depth = clamp(-p.y / 6.0, 0.0, 1.0);
    vec3 waterCol = mix(vec3(0.04, 0.13, 0.14), vec3(0.010, 0.028, 0.045), depth);
    // 太阳高光：窄镜面 + 较宽 glitter 拉丝（高频波纹产生拉丝）
    float rs = max(dot(refl, sunDir), 0.0);
    float spec = pow(rs, 900.0) * 3.5;
    float glitter = pow(rs, 90.0) * 0.42;
    vec3 seaCol = mix(waterCol, skyRefl, F * 0.62) + vec3(1.0, 0.78, 0.5) * (spec + glitter);
    // 距离雾
    float fog = 1.0 - exp(-tSea * tSea * 4.0e-5);
    seaCol = mix(seaCol, seaSky(rd), fog * 0.55);
    return seaCol;
  }

  return seaSky(rd);
}

vec3 skyColor(vec3 dir) {
  vec3 d = normalize(dir);
  int skyMode = int(u_frame_seed.y); // 0=太空, 1=黄昏海景, 2=默认

  if (skyMode == 1) {
    // 黄昏海景天空（海面反射用）；完整海景见 renderSea()
    return seaSky(d);
  }

  if (skyMode == 2) {
    float t = 0.5 * (d.y + 1.0);
    return mix(vec3(1.0), vec3(0.5, 0.7, 1.0), t);
  }

  // skyMode 0：银河贴图优先，未就绪回退程序化星空
  if (u_frame_seed.w > 0.5) {
    float u = 0.5 + atan(d.x, -d.z) / (2.0 * PI);
    // 贴图 milkyway_gen_2k.png 是程序化生成的纯星空全景：v=0 顶行=天顶，
    // v=0.5 赤道=银河带中心，v=1 天底。全图即天球，直接映射。
    float v = 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI;
    return pow(texture(u_sky_texture, vec2(u, v)).rgb, vec3(2.2)); // sRGB → 线性
  }

  // 程序化深空星空
  float t = clamp(d.y, 0.0, 1.0);
  // 深空底色：地平线微亮，头顶近乎黑
  vec3 base = mix(vec3(0.05, 0.06, 0.09), vec3(0.015, 0.02, 0.035), t);

  // 星点
  float stars = starField(d);
  vec3 starCol = vec3(0.9, 0.95, 1.0) * stars * 1.4;

  // 太阳方向日冕光晕
  vec3 sunDir = normalize(-u_light_dir.xyz);
  float sunDot = max(dot(d, sunDir), 0.0);
  float glow = pow(sunDot, 900.0) * 8.0 + pow(sunDot, 64.0) * 0.4;

  return base + starCol + vec3(1.0, 0.86, 0.62) * glow;
}

// 路径追踪：Lambertian / Metal / Dielectric + 直接光阴影射线 + 俄罗斯轮盘
vec3 tracePixel(vec3 ro_in, vec3 rd_in, inout uint state) {
  vec3 ro = ro_in;
  vec3 rd = rd_in;
  vec3 through = vec3(1.0);
  vec3 col = vec3(0.0);

  int maxDepth = int(u_params1.y);
  int mode = int(u_params2.w);   // 0=光线投射, 1=Whitted, 2=路径追踪

  for (int d = 0; d < maxDepth; d++) {
    HitResult rec = intersectScene(ro, rd);

    if (rec.t >= INF) {
      col = col + through * (int(u_frame_seed.y) == 1 ? renderSea(ro, rd) : skyColor(rd));
      break;
    }

    vec4 typeAlbedo = fetchMat(rec.matIdx, 0);
    vec4 fuzzIor = fetchMat(rec.matIdx, 1);
    vec4 absorption = fetchMat(rec.matIdx, 2);
    int matType = int(typeAlbedo.x);

    // 自发光（太阳）：表面程序化起伏 + 高光晕，不散射
    if (matType == 3) {
      float n = fbm3(rec.point * fuzzIor.z + vec3(fuzzIor.z * 13.37));
      float relief = 1.0 + fuzzIor.y * (n * 2.0 - 1.0);
      col = col + through * typeAlbedo.yzw * fuzzIor.x * relief;
      break;
    }

    // 海面（type 5）：波纹法线扰动 + 菲涅耳天空反射 + 太阳高光
    if (matType == 5) {
      vec3 N = rec.normal;
      float freq = absorption.x;
      float e = 0.06;
      float h0 = fbm3(rec.point * freq);
      float hx = fbm3((rec.point + vec3(e, 0.0, 0.0)) * freq);
      float hz = fbm3((rec.point + vec3(0.0, 0.0, e)) * freq);
      vec3 waveN = normalize(N + vec3(-(hx - h0), 0.0, -(hz - h0)) * fuzzIor.x * 5.0);
      vec3 V = normalize(-rd);
      float cosTheta = max(dot(V, waveN), 0.0);
      float F = schlick(cosTheta, fuzzIor.y);
      vec3 reflDir = reflectVec(normalize(rd), waveN);
      vec3 skyRefl = skyColor(reflDir);
      vec3 sunDir = normalize(-u_light_dir.xyz);
      float spec = pow(max(dot(reflDir, sunDir), 0.0), 120.0) * absorption.y;
      vec3 seaCol = mix(typeAlbedo.yzw * 0.9, skyRefl, F) + vec3(1.0, 0.8, 0.55) * spec;
      col = col + through * seaCol;
      break;
    }

    // 有效 albedo：行星（type 4）用 fBm 色带调制基色
    vec3 albedoEff = typeAlbedo.yzw;
    if (matType == 4) {
      float n = fbm3(rec.point * fuzzIor.y + vec3(fuzzIor.z * 7.0, fuzzIor.z * 3.0, fuzzIor.z * 1.3));
      albedoEff = mix(typeAlbedo.yzw * 0.35, typeAlbedo.yzw * 1.2, smoothstep(0.25, 0.8, n));
    }

    // 俄罗斯轮盘：按累计能量概率提前终止
    if (d > 2) {
      float p = max(through.x, max(through.y, through.z));
      if (p < 0.01 || rand(state) > p) { break; }
      through = through / p;
    }

    float eps = 1e-4;

    // ── 直接光（漫反射 + 阴影射线）──
    // 光线投射 / Whitted 档对所有材质都给直接光；路径追踪档给漫反射/行星直接光。
    vec3 directLight = vec3(0.0);
    if (matType == 0 || matType == 4 || mode != 2) {
      vec3 N = rec.normal;
      vec3 L = -u_light_dir.xyz; // 表面指向光源
      float NdotL = max(dot(N, L), 0.0);
      if (NdotL > 0.0) {
        vec3 shadowOrigin = rec.point + N * eps;
        HitResult shadowHit = intersectScene(shadowOrigin, L);
        if (shadowHit.t >= INF) {
          vec3 brdf = albedoEff / PI;
          directLight = brdf * u_light_color.xyz * (NdotL * u_light_color.w);
        }
      }
    }

    // ── 档位 0：光线投射（只做直接光，无弹射）──
    if (mode == 0) {
      col = col + through * directLight;
      break;
    }

    // ── 档位 1：Whitted（确定性反射/折射；漫反射终止于直接光）──
    if (mode == 1) {
      if (matType == 0 || matType == 4) {
        col = col + through * directLight;
        break;
      }
      if (matType == 1) {
        vec3 reflected = reflectVec(normalize(rd), rec.normal);
        ro = rec.point + rec.normal * eps;
        rd = reflected;
        through = through * typeAlbedo.yzw;
        continue;
      }
      // Dielectric：Schlick 确定性分支（阈值 0.5），含全反射
      float ri = rec.frontFace ? (1.0 / fuzzIor.y) : fuzzIor.y;
      vec3 unitDir = normalize(rd);
      float cosTheta = min(dot(-unitDir, rec.normal), 1.0);
      float sinTheta = sqrt(1.0 - cosTheta * cosTheta);
      bool cannotRefract = ri * sinTheta > 1.0;
      vec3 scatterDir;
      if (cannotRefract || schlick(cosTheta, ri) > 0.5) {
        scatterDir = reflectVec(unitDir, rec.normal);
      } else {
        scatterDir = refractVec(unitDir, rec.normal, ri);
      }
      float biasDir = dot(scatterDir, rec.normal) > 0.0 ? eps : -eps;
      ro = rec.point + rec.normal * biasDir;
      rd = scatterDir;
      if (!rec.frontFace) {
        vec3 sigma = (vec3(1.0) - absorption.xyz) * 2.0;
        through = through * exp(-sigma * rec.t);
      }
      continue;
    }

    // ── 档位 2：路径追踪（蒙特卡洛散射）──
    if (matType == 0 || matType == 4) {
      // Lambertian / 行星：直接光 + 法线半球随机散射
      col = col + through * directLight;
      vec3 scatterDir = rec.normal + randomInUnitSphere(state);
      if (dot(scatterDir, scatterDir) < 0.001) { scatterDir = rec.normal; }
      scatterDir = normalize(scatterDir);
      ro = rec.point + rec.normal * eps;
      rd = scatterDir;
      through = through * albedoEff;
    }
    else if (matType == 1) {
      // Metal：镜面反射 + fuzz 扰动
      vec3 reflected = reflectVec(normalize(rd), rec.normal);
      vec3 scatterDir = normalize(reflected + randomInUnitSphere(state) * fuzzIor.x);
      if (dot(scatterDir, rec.normal) <= 0.0) { break; }
      ro = rec.point + rec.normal * eps;
      rd = scatterDir;
      through = through * typeAlbedo.yzw;
    }
    else {
      // Dielectric：Schlick 菲涅尔 + 折射（含全反射）+ Beer-Lambert 吸收
      float ri = rec.frontFace ? (1.0 / fuzzIor.y) : fuzzIor.y;
      vec3 unitDir = normalize(rd);
      float cosTheta = min(dot(-unitDir, rec.normal), 1.0);
      float sinTheta = sqrt(1.0 - cosTheta * cosTheta);
      bool cannotRefract = ri * sinTheta > 1.0;

      vec3 scatterDir;
      if (cannotRefract || schlick(cosTheta, ri) > rand(state)) {
        scatterDir = reflectVec(unitDir, rec.normal);
      } else {
        scatterDir = refractVec(unitDir, rec.normal, ri);
      }

      float biasDir = dot(scatterDir, rec.normal) > 0.0 ? eps : -eps;
      ro = rec.point + rec.normal * biasDir;
      rd = scatterDir;

      if (!rec.frontFace) {
        vec3 sigma = (vec3(1.0) - absorption.xyz) * 2.0;
        through = through * exp(-sigma * rec.t);
      }
    }
  }

  return col;
}

void main() {
  int width = int(u_params1.z);
  int height = int(u_params1.w);
  int px = int(gl_FragCoord.x);
  int py = int(gl_FragCoord.y);

  // 像素种子：像素坐标 + 帧种子 + 帧号，保证逐帧抖动不同
  uint seed = uint(py) * uint(width) + uint(px)
            + uint(u_frame_seed.x) + uint(u_params2.z) * 2654435761u;

  int aa = int(u_params1.x);
  float hw = u_hw_hh_fl.x;
  float hh = u_hw_hh_fl.y;
  float fl = u_hw_hh_fl.z;

  vec3 color = vec3(0.0);

  for (int si = 0; si < aa; si++) {
    for (int sj = 0; sj < aa; sj++) {
      float sx = (float(px) + (float(si) + rand(seed)) / float(aa)) / float(width);
      float sy = (float(py) + (float(sj) + rand(seed)) / float(aa)) / float(height);
      float ws = (sx - 0.5) * 2.0 * hw;
      float hs = (0.5 - sy) * 2.0 * hh;

      vec3 screenPos = u_camera_pos.xyz + u_camera_forward.xyz * fl
        + u_camera_right.xyz * ws + u_camera_up.xyz * hs;
      vec3 rayDir = normalize(screenPos - u_camera_pos.xyz);

      color += tracePixel(u_camera_pos.xyz, rayDir, seed);
    }
  }

  color = color / float(aa * aa);
  color = clamp(color, 0.0, 1.0);

  // 海景后期（教程第 9 步）：曝光 + ACES 色调映射近似 + 暗角
  if (int(u_frame_seed.y) == 1) {
    // 曝光：海景调色板（seaSky/renderSea）取值接近显示值，直接进 ACES 会被推白，
    // 先压到合理的高光区间，保住夕阳的橙红层次与深色山体剪影
    color *= 0.45;
    color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
    vec2 c = vec2(float(px) / float(width), float(py) / float(height)) - 0.5;
    float vig = 1.0 - 0.34 * dot(c, c) * 1.8;
    color *= vig;
  }

  // 线性 → sRGB（伽马 2.2 近似），JS 端不再二次伽马
  color = pow(color, vec3(1.0 / 2.2));

  fragColor = vec4(color, 1.0);
}
