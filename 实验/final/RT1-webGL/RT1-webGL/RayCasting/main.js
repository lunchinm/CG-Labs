const canvas = document.getElementById("glCanvas");
const gl = canvas.getContext("webgl2");

if (!gl) {
  throw new Error("当前浏览器不支持 WebGL2");
}

function resizeCanvas() {
  const { clientWidth, clientHeight } = canvas;
  if (canvas.width !== clientWidth || canvas.height !== clientHeight) {
    canvas.width = clientWidth;
    canvas.height = clientHeight;
  }
  gl.viewport(0, 0, canvas.width, canvas.height);
}

window.addEventListener("resize", resizeCanvas);
resizeCanvas();

const vertexSource = `#version 300 es
layout (location = 0) in vec2 position;
void main() {
    gl_Position = vec4(position, 0.0, 1.0);
}
`;

const fragmentSource = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform vec2 uResolution;
uniform vec3 uCameraPos;
uniform float uTime;
uniform sampler2D uCheckerTex;

const float PI = 3.14159265359;
const vec3 sphereCenter = vec3(0.0, 0.0, 0.0);
const float sphereRadius = 2.0;
const float planeY = -4.0;

struct HitInfo {
    float t;
    vec3 normal;
    vec3 albedo;
};

bool intersectSphere(vec3 ro, vec3 rd, out HitInfo hit) {
    vec3 oc = ro - sphereCenter;
    float a = dot(rd, rd);
    float b = 2.0 * dot(oc, rd);
    float c = dot(oc, oc) - sphereRadius * sphereRadius;
    float discriminant = b * b - 4.0 * a * c;
    if (discriminant < 0.0) {
        return false;
    }
    float sqrtDisc = sqrt(discriminant);
    float t0 = (-b - sqrtDisc) / (2.0 * a);
    float t1 = (-b + sqrtDisc) / (2.0 * a);
    float tHit = t0;
    if (tHit < 0.0) {
        tHit = t1;
    }
    if (tHit < 0.0) {
        return false;
    }
    hit.t = tHit;
    vec3 hitPos = ro + rd * tHit;
    hit.normal = normalize(hitPos - sphereCenter);
    hit.albedo = vec3(0.8, 0.85, 1.0);
    return true;
}

bool intersectPlane(vec3 ro, vec3 rd, out HitInfo hit) {
    if (abs(rd.y) < 1e-4) {
        return false;
    }
    float tHit = (planeY - ro.y) / rd.y;
    if (tHit < 0.0) {
        return false;
    }
    vec3 hitPos = ro + rd * tHit;
    vec2 uv = hitPos.xz * 0.15; //0.15 是纹理密度系数，控制棋盘格在世界空间里的大小。它没有任何物理或数学上的必然性，纯粹是作者调出来的视觉效果参数。
    vec2 tiled = fract(uv);  //fract()返回一个数减去它的整数部分后剩下的“小数尾巴”，fract(x) = x - floor(x)
    vec3 texSample = texture(uCheckerTex, tiled).rgb;//根据纹理坐标tiled，采样器uCheckerTex，进行纹理采样
    hit.t = tHit;
    hit.normal = vec3(0.0, 1.0, 0.0);
    hit.albedo = mix(texSample, vec3(0.95), 0.15);
    return true;
}

bool traceScene(vec3 ro, vec3 rd, out HitInfo hit) {
    HitInfo tmp;
    bool hasHit = false;
    float closest = 1e20;

    if (intersectSphere(ro, rd, tmp) && tmp.t < closest) {
        closest = tmp.t;
        hit = tmp;
        hasHit = true;
    }

    if (intersectPlane(ro, rd, tmp) && tmp.t < closest) {
        closest = tmp.t;
        hit = tmp;
        hasHit = true;
    }

    return hasHit;
}

bool inShadow(vec3 point, vec3 lightPos) {
    vec3 toLight = lightPos - point;
    float maxDist = length(toLight);
    vec3 dir = toLight / maxDist;
    HitInfo tmp;
    if (intersectSphere(point + dir * 0.01, dir, tmp) && tmp.t < maxDist) {
        return true;
    }
    if (intersectPlane(point + dir * 0.01, dir, tmp) && tmp.t < maxDist) {
        return true;
    }
    return false;
}

vec3 computeLighting(vec3 point, vec3 normal, vec3 albedo, vec3 lightPos, vec3 cameraPos) {
    vec3 lightColor = vec3(1.2, 1.1, 1.0);
    vec3 ambient = vec3(0.05);
    vec3 lightDir = normalize(lightPos - point);
    float diff = max(dot(normal, lightDir), 0.0);
    vec3 viewDir = normalize(cameraPos - point);
    vec3 halfDir = normalize(lightDir + viewDir);
    float spec = pow(max(dot(normal, halfDir), 0.0), 64.0);

    float shadow = inShadow(point, lightPos) ? 0.15 : 1.0;
    vec3 color = ambient * albedo + shadow * (diff * albedo * lightColor + 0.5 * spec * lightColor);
    return color;
}

void main() {
    vec2 uv = (gl_FragCoord.xy / uResolution) * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;

    float fov = radians(45.0);
    float scale = tan(fov * 0.5);
    vec3 rayDir = normalize(vec3(uv * scale, -1.0));
    vec3 rayOrigin = uCameraPos;

    HitInfo hit;
    vec3 color = vec3(0.0);

    vec3 lightPos = vec3(6.0 * sin(uTime), 4.5, 6.0 * cos(uTime));

    if (traceScene(rayOrigin, rayDir, hit)) {
        vec3 hitPos = rayOrigin + rayDir * hit.t;
        color = computeLighting(hitPos, hit.normal, hit.albedo, lightPos, uCameraPos);
    } else {
        float t = 0.5 * (rayDir.y + 1.0);
        color = mix(vec3(0.02, 0.02, 0.04), vec3(0.25, 0.35, 0.6), t);
    }

    color = pow(color, vec3(1.0 / 2.2));
    fragColor = vec4(color, 1.0);
}
`;

function createShader(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const err = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader 编译失败: ${err}`);
  }
  return shader;
}

function createProgram(vertexSrc, fragmentSrc) {
  const program = gl.createProgram();
  const vs = createShader(gl.VERTEX_SHADER, vertexSrc);
  const fs = createShader(gl.FRAGMENT_SHADER, fragmentSrc);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const err = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`Program 链接失败: ${err}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return program;
}

const program = createProgram(vertexSource, fragmentSource);
gl.useProgram(program);

const quadVerts = new Float32Array([
  -1, -1,
  1, -1,
  -1, 1,
  -1, 1,
  1, -1,
  1, 1,
]);

const vao = gl.createVertexArray();
const vbo = gl.createBuffer();
gl.bindVertexArray(vao);
gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
gl.enableVertexAttribArray(0);
gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
gl.bindVertexArray(null);

function createCheckerTexture(size = 128, tiles = 8) {
  const data = new Uint8Array(size * size * 4);
  const tileSize = size / tiles;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const checker = ((Math.floor(x / tileSize) + Math.floor(y / tileSize)) % 2 === 0);
      const base = checker ? 220 : 40;
      data[idx] = base;
      data[idx + 1] = checker ? 210 : 60;
      data[idx + 2] = 50;
      data[idx + 3] = 255;
    }
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
}

const checkerTexture = createCheckerTexture();
gl.activeTexture(gl.TEXTURE0);
gl.bindTexture(gl.TEXTURE_2D, checkerTexture);

const uResolution = gl.getUniformLocation(program, "uResolution");
const uCameraPos = gl.getUniformLocation(program, "uCameraPos");
const uTime = gl.getUniformLocation(program, "uTime");
const uCheckerTex = gl.getUniformLocation(program, "uCheckerTex");

gl.useProgram(program);
gl.uniform1i(uCheckerTex, 0);
gl.uniform3f(uCameraPos, 0.0, 0.0, 10.0);

function render(timeMs) {
  resizeCanvas();
  gl.useProgram(program);
  gl.uniform2f(uResolution, canvas.width, canvas.height);
  gl.uniform1f(uTime, timeMs * 0.001);

  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  gl.bindVertexArray(null);

  requestAnimationFrame(render);
}

requestAnimationFrame(render);

