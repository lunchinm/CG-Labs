#version 300 es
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
