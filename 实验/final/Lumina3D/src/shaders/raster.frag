#version 300 es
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
