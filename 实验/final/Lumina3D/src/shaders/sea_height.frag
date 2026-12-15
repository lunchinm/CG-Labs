#version 300 es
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
