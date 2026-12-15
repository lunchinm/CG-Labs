#version 300 es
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
