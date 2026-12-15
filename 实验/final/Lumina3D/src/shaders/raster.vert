#version 300 es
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
