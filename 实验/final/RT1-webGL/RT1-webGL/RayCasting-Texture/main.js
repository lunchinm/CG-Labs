// 获取HTML中的canvas元素
const canvas = document.getElementById("glCanvas");
// 获取WebGL2渲染上下文
const gl = canvas.getContext("webgl2");

// 检查浏览器是否支持WebGL2
if (!gl) {
  // 如果不支持，抛出错误
  throw new Error("当前浏览器不支持 WebGL2");
}

// 定义调整画布大小的函数
function resizeCanvas() {
  // 获取canvas的客户端宽度和高度
  const { clientWidth, clientHeight } = canvas;
  // 如果canvas的实际尺寸与客户端尺寸不一致，则更新
  if (canvas.width !== clientWidth || canvas.height !== clientHeight) {
    // 设置canvas的宽度为客户端宽度
    canvas.width = clientWidth;
    // 设置canvas的高度为客户端高度
    canvas.height = clientHeight;
  }
  // 设置WebGL视口，使其与canvas尺寸匹配
  gl.viewport(0, 0, canvas.width, canvas.height);
}

// 监听窗口大小变化事件，自动调整canvas大小
window.addEventListener("resize", resizeCanvas);
// 初始化时调用一次，确保canvas尺寸正确
resizeCanvas();

// 顶点着色器源代码（GLSL ES 3.0）
const vertexSource = `#version 300 es
// 定义输入顶点属性：位置（2D向量）
layout (location = 0) in vec2 position;
// 主函数
void main() {
    // 设置顶点在裁剪空间的位置（z=0，w=1表示在近平面）
    gl_Position = vec4(position, 0.0, 1.0);
}
`;

// 片段着色器源代码（GLSL ES 3.0），包含光线追踪逻辑
const fragmentSource = `#version 300 es
// 设置浮点数精度为高精度
precision highp float;

// 输出的片段颜色
out vec4 fragColor;

// 统一变量：屏幕分辨率
uniform vec2 uResolution;
// 统一变量：相机位置
uniform vec3 uCameraPos;
// 统一变量：相机右向量
uniform vec3 uCameraRight;
// 统一变量：相机上向量
uniform vec3 uCameraUp;
// 统一变量：相机前向量
uniform vec3 uCameraForward;
// 统一变量：时间（用于动画）
uniform float uTime;
// 统一变量：棋盘格纹理采样器
uniform sampler2D uCheckerTex;
// 统一变量：球体纹理采样器
uniform sampler2D uSphereTex;

// 定义圆周率常量
const float PI = 3.14159265359;
// 定义球心位置（原点）
const vec3 sphereCenter = vec3(0.0, 0.0, 0.0);
// 定义球体半径
const float sphereRadius = 2.0;
// 定义平面Y坐标（地面高度）
const float planeY = -4.0;

// 定义光线与物体相交信息结构体
struct HitInfo {
    float t;        // 光线参数t（沿光线方向的距离）
    vec3 normal;    // 交点处的法向量
    vec3 albedo;    // 交点的反照率（颜色）
};

// 球体与光线相交检测函数
bool intersectSphere(vec3 ro, vec3 rd, out HitInfo hit) {
    // 计算从球心到光线起点的向量
    vec3 oc = ro - sphereCenter;
    // 计算二次方程系数 a = rd·rd
    float a = dot(rd, rd);
    // 计算二次方程系数 b = 2 * oc·rd
    float b = 2.0 * dot(oc, rd);
    // 计算二次方程系数 c = oc·oc - r²
    float c = dot(oc, oc) - sphereRadius * sphereRadius;
    // 计算判别式
    float discriminant = b * b - 4.0 * a * c;
    // 如果判别式小于0，说明没有交点
    if (discriminant < 0.0) {
        return false;
    }
    // 计算判别式的平方根
    float sqrtDisc = sqrt(discriminant);
    // 计算两个可能的交点参数（二次方程的两个解）
    float t0 = (-b - sqrtDisc) / (2.0 * a);
    float t1 = (-b + sqrtDisc) / (2.0 * a);
    // 先尝试使用较小的t值（更近的交点）
    float tHit = t0;
    // 如果t0为负（在光线起点后方），则使用t1
    if (tHit < 0.0) {
        tHit = t1;
    }
    // 如果两个t值都为负，说明球体在光线起点后方
    if (tHit < 0.0) {
        return false;
    }
    // 保存交点参数
    hit.t = tHit;
    // 计算交点的世界坐标位置
    vec3 hitPos = ro + rd * tHit;
    // 计算交点处的法向量（从球心指向交点，然后归一化）
    hit.normal = normalize(hitPos - sphereCenter);
    // 计算球面纹理坐标（球坐标映射）
    // u坐标：根据法向量的x和z分量计算方位角，映射到[0,1]
    float u = atan(hit.normal.z, hit.normal.x) / (2.0 * PI) + 0.5;
    // v坐标：根据法向量的y分量计算极角，映射到[0,1]
    float v = acos(clamp(hit.normal.y, -1.0, 1.0)) / PI;
    // 组合成UV坐标
    vec2 sphereUV = vec2(u, v);
    // 从球体纹理中采样颜色作为反照率
    hit.albedo = texture(uSphereTex, sphereUV).rgb;
    // 返回true表示有交点
    return true;
}

// 平面与光线相交检测函数（水平平面）
bool intersectPlane(vec3 ro, vec3 rd, out HitInfo hit) {
    // 如果光线方向在Y轴上的分量太小（几乎平行于平面），则无交点
    if (abs(rd.y) < 1e-4) {
        return false;
    }
    // 计算光线与平面的交点参数t
    float tHit = (planeY - ro.y) / rd.y;
    // 如果交点在光线起点后方，则无交点
    if (tHit < 0.0) {
        return false;
    }
    // 计算交点的世界坐标位置
    vec3 hitPos = ro + rd * tHit;
    // 使用交点的x和z坐标生成UV坐标（缩放因子0.15控制纹理密度）
    vec2 uv = hitPos.xz * 0.15;
    // 使用fract函数实现纹理平铺（取小数部分）
    vec2 tiled = fract(uv);
    // 从棋盘格纹理中采样颜色
    vec3 texSample = texture(uCheckerTex, tiled).rgb;
    // 保存交点参数
    hit.t = tHit;
    // 平面的法向量始终向上（Y轴正方向）
    hit.normal = vec3(0.0, 1.0, 0.0);
    // 混合纹理颜色和浅色（0.95），增加亮度
    hit.albedo = mix(texSample, vec3(0.95), 0.15);
    // 返回true表示有交点
    return true;
}

// 场景光线追踪函数，检测光线与场景中所有物体的交点
bool traceScene(vec3 ro, vec3 rd, out HitInfo hit) {
    // 临时存储交点信息
    HitInfo tmp;
    // 标记是否找到交点
    bool hasHit = false;
    // 初始化最近交点的距离为极大值
    float closest = 1e20;

    // 检测光线与球体的交点
    if (intersectSphere(ro, rd, tmp) && tmp.t < closest) {
        // 更新最近交点距离
        closest = tmp.t;
        // 保存交点信息
        hit = tmp;
        // 标记已找到交点
        hasHit = true;
    }

    // 检测光线与平面的交点
    if (intersectPlane(ro, rd, tmp) && tmp.t < closest) {
        // 更新最近交点距离
        closest = tmp.t;
        // 保存交点信息
        hit = tmp;
        // 标记已找到交点
        hasHit = true;
    }

    // 返回是否找到交点
    return hasHit;
}

// 阴影检测函数，判断点是否在光源的阴影中
bool inShadow(vec3 point, vec3 lightPos) {
    // 计算从点到光源的向量
    vec3 toLight = lightPos - point;
    // 计算到光源的距离
    float maxDist = length(toLight);
    // 归一化光线方向
    vec3 dir = toLight / maxDist;
    // 临时存储交点信息
    HitInfo tmp;
    // 从点稍微偏移开始追踪（避免自相交），检测是否与球体相交
    if (intersectSphere(point + dir * 0.01, dir, tmp) && tmp.t < maxDist) {
        // 如果交点在光源之前，说明在阴影中
        return true;
    }
    // 检测是否与平面相交
    if (intersectPlane(point + dir * 0.01, dir, tmp) && tmp.t < maxDist) {
        // 如果交点在光源之前，说明在阴影中
        return true;
    }
    // 没有遮挡，不在阴影中
    return false;
}

// 光照计算函数，使用Phong光照模型
vec3 computeLighting(vec3 point, vec3 normal, vec3 albedo, vec3 lightPos, vec3 cameraPos) {
    // 定义光源颜色（略微偏暖色调）
    vec3 lightColor = vec3(1.2, 1.1, 1.0);
    // 定义环境光强度
    vec3 ambient = vec3(0.05);
    // 计算从点到光源的归一化方向向量
    vec3 lightDir = normalize(lightPos - point);
    // 计算漫反射系数（Lambertian反射）
    float diff = max(dot(normal, lightDir), 0.0);
    // 计算从点到相机的归一化方向向量
    vec3 viewDir = normalize(cameraPos - point);
    // 计算半角向量（用于镜面反射计算）
    vec3 halfDir = normalize(lightDir + viewDir);
    // 计算镜面反射系数（Blinn-Phong模型，指数64控制高光大小）
    float spec = pow(max(dot(normal, halfDir), 0.0), 64.0);

    // 检测阴影：如果在阴影中，阴影系数为0.15，否则为1.0
    float shadow = inShadow(point, lightPos) ? 0.15 : 1.0;
    // 组合环境光、漫反射和镜面反射，应用阴影
    vec3 color = ambient * albedo + shadow * (diff * albedo * lightColor + 0.5 * spec * lightColor);
    // 返回最终颜色
    return color;
}

// 片段着色器主函数
void main() {
    // 将屏幕坐标转换为屏幕NDC坐标uv （从[0,resolution]到[-1,1]）
    vec2 uv = (gl_FragCoord.xy / uResolution) * 2.0 - 1.0;
    // 根据宽高比调整x坐标，保持正确的纵横比
    uv.x *= uResolution.x / uResolution.y;

    // 设置视场角为45度（转换为弧度）
    float fov = radians(45.0);
    // 计算视场角的缩放因子
    float scale = tan(fov * 0.5);
    // 根据 “屏幕NDC坐标UV” 和 相机基向量计算光线方向
    vec3 rayDir = normalize(uCameraForward + uv.x * uCameraRight * scale + uv.y * uCameraUp * scale);
    // 光线起点为相机位置
    vec3 rayOrigin = uCameraPos;

    // 存储交点信息
    HitInfo hit;
    // 初始化颜色为黑色
    vec3 color = vec3(0.0);

    // 根据时间计算光源位置（光源绕Y轴旋转）
    vec3 lightPos = vec3(6.0 * sin(uTime), 4.5, 6.0 * cos(uTime));

    // 进行光线追踪
    if (traceScene(rayOrigin, rayDir, hit)) {
        // 如果击中物体，计算交点位置
        vec3 hitPos = rayOrigin + rayDir * hit.t;
        // 计算光照颜色
        color = computeLighting(hitPos, hit.normal, hit.albedo, lightPos, uCameraPos);
    } else {
        // 如果没有击中物体，渲染天空渐变
        // 根据光线方向的Y分量计算混合系数
        float t = 0.5 * (rayDir.y + 1.0);
        // 从深色（底部）到浅蓝色（顶部）的渐变
        color = mix(vec3(0.02, 0.02, 0.04), vec3(0.25, 0.35, 0.6), t);
    }

    // 应用gamma校正（将线性颜色空间转换为sRGB）
    color = pow(color, vec3(1.0 / 2.2));
    
    // 输出最终颜色（alpha通道设为1.0，完全不透明）
    fragColor = vec4(color, 1.0);
}
`;

// 创建并编译着色器的函数
function createShader(type, source) {
  // 创建指定类型的着色器对象
  const shader = gl.createShader(type);
  // 设置着色器源代码
  gl.shaderSource(shader, source);
  // 编译着色器
  gl.compileShader(shader);
  // 检查编译是否成功
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    // 获取编译错误信息
    const err = gl.getShaderInfoLog(shader);
    // 删除失败的着色器对象
    gl.deleteShader(shader);
    // 抛出错误
    throw new Error(`Shader 编译失败: ${err}`);
  }
  // 返回编译成功的着色器
  return shader;
}

// 创建并链接着色器程序的函数
function createProgram(vertexSrc, fragmentSrc) {
  // 创建着色器程序对象
  const program = gl.createProgram();
  // 创建并编译顶点着色器
  const vs = createShader(gl.VERTEX_SHADER, vertexSrc);
  // 创建并编译片段着色器
  const fs = createShader(gl.FRAGMENT_SHADER, fragmentSrc);
  // 将顶点着色器附加到程序
  gl.attachShader(program, vs);
  // 将片段着色器附加到程序
  gl.attachShader(program, fs);
  // 链接程序
  gl.linkProgram(program);
  // 检查链接是否成功
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    // 获取链接错误信息
    const err = gl.getProgramInfoLog(program);
    // 删除失败的程序对象
    gl.deleteProgram(program);
    // 抛出错误
    throw new Error(`Program 链接失败: ${err}`);
  }
  // 删除已附加的着色器对象（不再需要，已链接到程序中）
  gl.deleteShader(vs);
  // 删除已附加的着色器对象
  gl.deleteShader(fs);
  // 返回链接成功的程序
  return program;
}

// 创建着色器程序（包含顶点和片段着色器）
const program = createProgram(vertexSource, fragmentSource);
// 激活使用该着色器程序
gl.useProgram(program);

// 定义全屏四边形的顶点数据（两个三角形组成一个矩形）
const quadVerts = new Float32Array([
  // 第一个三角形：左下、右下、左上
  -1, -1,  // 左下角
  1, -1,   // 右下角
  -1, 1,   // 左上角
  // 第二个三角形：左上、右下、右上
  -1, 1,   // 左上角
  1, -1,   // 右下角
  1, 1,    // 右上角
]);

// 创建顶点数组对象（VAO）
const vao = gl.createVertexArray();
// 创建顶点缓冲区对象（VBO）
const vbo = gl.createBuffer();
// 绑定VAO（后续操作将作用于此VAO）
gl.bindVertexArray(vao);
// 绑定VBO到ARRAY_BUFFER目标
gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
// 将顶点数据上传到GPU缓冲区（STATIC_DRAW表示数据不会频繁更改）
gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
// 启用顶点属性数组索引0（对应着色器中的location = 0）
gl.enableVertexAttribArray(0);
// 设置顶点属性指针：索引0，2个分量，浮点类型，不归一化，无步长，无偏移
gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
// 解绑VAO（完成设置）
gl.bindVertexArray(null);

// 创建程序生成的棋盘格纹理
function createCheckerTexture(size = 128, tiles = 8) {
  // 创建RGBA纹理数据数组（每个像素4个字节：R、G、B、A）
  const data = new Uint8Array(size * size * 4);
  // 计算每个棋盘格的大小
  const tileSize = size / tiles;
  // 遍历纹理的每个像素
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 计算当前像素在数组中的索引（RGBA格式，每个像素4个元素）
      const idx = (y * size + x) * 4;
      // 判断当前像素属于哪个棋盘格，并确定是浅色还是深色
      const checker = ((Math.floor(x / tileSize) + Math.floor(y / tileSize)) % 2 === 0);
      // 根据棋盘格类型设置基础亮度值
      const base = checker ? 220 : 40;
      // 设置红色分量
      data[idx] = base;
      // 设置绿色分量（浅色稍暗，深色稍亮）
      data[idx + 1] = checker ? 210 : 60;
      // 设置蓝色分量（固定值，增加暖色调）
      data[idx + 2] = 50;
      // 设置alpha分量（完全不透明）
      data[idx + 3] = 255;
    }
  }
  // 创建纹理对象
  const texture = gl.createTexture();
  // 绑定纹理到TEXTURE_2D目标
  gl.bindTexture(gl.TEXTURE_2D, texture);
  // 上传纹理数据到GPU
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  // 设置纹理缩小过滤方式（使用线性过滤和mipmap）
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  // 设置纹理放大过滤方式（使用线性过滤）
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  // 设置纹理S方向（水平）的包裹模式为重复
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  // 设置纹理T方向（垂直）的包裹模式为重复
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  // 生成mipmap（多级渐远纹理）
  gl.generateMipmap(gl.TEXTURE_2D);
  // 解绑纹理
  gl.bindTexture(gl.TEXTURE_2D, null);
  // 返回创建的纹理对象
  return texture;
}

// 创建棋盘格纹理
const checkerTexture = createCheckerTexture();
// 激活纹理单元0
gl.activeTexture(gl.TEXTURE0);
// 将棋盘格纹理绑定到当前激活的纹理单元
gl.bindTexture(gl.TEXTURE_2D, checkerTexture);

// 从URL异步加载纹理图片的函数
function loadTexture(url) {
  // 返回一个Promise，用于异步处理
  return new Promise((resolve, reject) => {
    // 创建纹理对象
    const texture = gl.createTexture();
    // 创建Image对象用于加载图片
    const image = new Image();
    // 设置跨域属性，允许加载跨域图片
    image.crossOrigin = "anonymous";
    // 图片加载成功时的回调
    image.onload = () => {
      // 绑定纹理到TEXTURE_2D目标
      gl.bindTexture(gl.TEXTURE_2D, texture);
      // 将图片数据上传到GPU纹理（从图片对象直接上传）
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      // 设置纹理缩小过滤方式
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      // 设置纹理放大过滤方式
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      // 设置纹理S方向的包裹模式
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      // 设置纹理T方向的包裹模式
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      // 生成mipmap
      gl.generateMipmap(gl.TEXTURE_2D);
      // 解绑纹理
      gl.bindTexture(gl.TEXTURE_2D, null);
      // 成功时解析Promise，返回纹理对象
      resolve(texture);
    };
    // 图片加载失败时的回调
    image.onerror = () => {
      // 失败时拒绝Promise，返回错误
      reject(new Error(`无法加载纹理: ${url}`));
    };
    // 设置图片源URL，开始加载
    image.src = url;
  });
}

// 获取着色器中统一变量的位置引用
const uResolution = gl.getUniformLocation(program, "uResolution");
// 获取相机位置统一变量的位置
const uCameraPos = gl.getUniformLocation(program, "uCameraPos");
// 获取相机右向量统一变量的位置
const uCameraRight = gl.getUniformLocation(program, "uCameraRight");
// 获取相机上向量统一变量的位置
const uCameraUp = gl.getUniformLocation(program, "uCameraUp");
// 获取相机前向量统一变量的位置
const uCameraForward = gl.getUniformLocation(program, "uCameraForward");
// 获取时间统一变量的位置
const uTime = gl.getUniformLocation(program, "uTime");
// 获取棋盘格纹理统一变量的位置
const uCheckerTex = gl.getUniformLocation(program, "uCheckerTex");
// 获取球体纹理统一变量的位置
const uSphereTex = gl.getUniformLocation(program, "uSphereTex");

// 相机控制参数
// 水平旋转角度（弧度），控制相机左右旋转
let cameraYaw = 0.0; // 水平旋转角度（弧度）
// 垂直旋转角度（弧度），控制相机上下旋转
let cameraPitch = 0.0; // 垂直旋转角度（弧度）
// 相机距离原点的距离
let cameraDistance = 10.0; // 相机距离原点的距离
// 相机距离的最小值（防止过近）
const minDistance = 4.0;
// 相机距离的最大值（防止过远）
const maxDistance = 25.0;
// 垂直旋转的最大角度限制（约85度，防止翻转）
const maxPitch = Math.PI / 2 - 0.15; // 约85度

// 鼠标交互状态
// 标记是否正在拖拽（鼠标按下并移动）
let isDragging = false;
// 记录上一次鼠标的X坐标
let lastMouseX = 0;
// 记录上一次鼠标的Y坐标
let lastMouseY = 0;

// 计算相机位置和方向
function updateCamera() {
  // 观察目标（原点）
  const target = [0, 0, 0]; // 观察目标（原点）
  
  // 根据 yaw 和 pitch 计算相机位置
  // 计算pitch的余弦值（用于球坐标计算）
  const cosPitch = Math.cos(cameraPitch);
  // 计算相机方向的X分量（球坐标转换）
  const x = Math.cos(cameraYaw) * cosPitch;
  // 计算相机方向的Y分量（球坐标转换）
  const y = Math.sin(cameraPitch);
  // 计算相机方向的Z分量（球坐标转换）
  const z = Math.sin(cameraYaw) * cosPitch;
  
  // 根据目标位置、方向和距离计算相机位置
  const cameraPos = [
    target[0] - x * cameraDistance,  // 相机X坐标
    target[1] - y * cameraDistance,   // 相机Y坐标
    target[2] - z * cameraDistance    // 相机Z坐标
  ];
  
  // 计算相机基向量
  // 前向量（从目标指向相机的方向）
  const forward = [x, y, z];
  // 右向量（通过上向量和前向量的叉积计算）
  const right = normalize(cross([0, 1, 0], forward));
  // 上向量（通过前向量和右向量的叉积计算）
  const up = normalize(cross(forward, right));
  
  // 返回相机位置和三个基向量
  return { cameraPos, right, up, forward };
}

// 向量归一化函数（将向量转换为单位向量）
function normalize(v) {
  // 计算向量的长度（模）
  const len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  // 如果长度太小（接近零向量），返回零向量
  if (len < 1e-6) return [0, 0, 0];
  // 返回归一化后的向量（每个分量除以长度）
  return [v[0] / len, v[1] / len, v[2] / len];
}

// 向量叉积函数（计算两个向量的叉积）
function cross(a, b) {
  // 返回叉积结果向量
  return [
    // X分量：a.y * b.z - a.z * b.y
    a[1] * b[2] - a[2] * b[1],
    // Y分量：a.z * b.x - a.x * b.z
    a[2] * b[0] - a[0] * b[2],
    // Z分量：a.x * b.y - a.y * b.x
    a[0] * b[1] - a[1] * b[0]
  ];
}

// 鼠标事件处理
// 监听鼠标按下事件
canvas.addEventListener("mousedown", (e) => {
  // 检查是否按下左键（button === 0）
  if (e.button === 0) { // 左键
    // 设置拖拽状态为true
    isDragging = true;
    // 记录当前鼠标位置
    lastMouseX = e.clientX;
    // 记录当前鼠标位置
    lastMouseY = e.clientY;
    // 更改鼠标光标样式为抓取手势
    canvas.style.cursor = "grabbing";
  }
});

// 监听鼠标移动事件
canvas.addEventListener("mousemove", (e) => {
  // 如果正在拖拽
  if (isDragging) {
    // 计算鼠标在X方向的移动距离
    const deltaX = e.clientX - lastMouseX;
    // 计算鼠标在Y方向的移动距离
    const deltaY = e.clientY - lastMouseY;
    
    // 根据鼠标水平移动更新相机水平旋转角度（负号使旋转方向符合直觉）
    cameraYaw -= deltaX * 0.01;
    // 根据鼠标垂直移动更新相机垂直旋转角度
    cameraPitch += deltaY * 0.01;
    
    // 限制 pitch 范围（防止相机翻转）
    cameraPitch = Math.max(-maxPitch, Math.min(maxPitch, cameraPitch));
    
    // 更新上一次鼠标位置
    lastMouseX = e.clientX;
    // 更新上一次鼠标位置
    lastMouseY = e.clientY;
  }
});

// 监听鼠标释放事件
canvas.addEventListener("mouseup", (e) => {
  // 检查是否释放左键
  if (e.button === 0) {
    // 取消拖拽状态
    isDragging = false;
    // 恢复默认鼠标光标样式
    canvas.style.cursor = "default";
  }
});

// 监听鼠标离开canvas事件
canvas.addEventListener("mouseleave", () => {
  // 取消拖拽状态（防止鼠标在canvas外释放时状态未重置）
  isDragging = false;
  // 恢复默认鼠标光标样式
  canvas.style.cursor = "default";
});

// 监听鼠标滚轮事件（用于缩放）
canvas.addEventListener("wheel", (e) => {
  // 阻止默认的滚动行为
  e.preventDefault();
  // 计算滚轮滚动距离（转换为缩放增量）
  const delta = e.deltaY * 0.01;
  // 更新相机距离（向前滚动缩小，向后滚动放大）
  cameraDistance += delta;
  // 限制相机距离在最小值和最大值之间
  cameraDistance = Math.max(minDistance, Math.min(maxDistance, cameraDistance));
});

// 禁用右键菜单
canvas.addEventListener("contextmenu", (e) => {
  // 阻止默认的右键菜单弹出
  e.preventDefault();
});

// 激活着色器程序
gl.useProgram(program);
// 设置棋盘格纹理统一变量为纹理单元0
gl.uniform1i(uCheckerTex, 0);

// 初始化球体纹理变量
let sphereTexture = null;
// 异步加载球体纹理图片
loadTexture("container.png")
  .then((texture) => {
    // 保存加载成功的纹理对象
    sphereTexture = texture;
    // 激活纹理单元1
    gl.activeTexture(gl.TEXTURE1);
    // 将球体纹理绑定到纹理单元1
    gl.bindTexture(gl.TEXTURE_2D, sphereTexture);
    // 设置球体纹理统一变量为纹理单元1
    gl.uniform1i(uSphereTex, 1);
    // 输出成功信息到控制台
    console.log("球体纹理加载成功");
  })
  .catch((err) => {
    // 输出错误信息到控制台
    console.error("纹理加载失败:", err);
  });

// 渲染函数（每帧调用）
function render(timeMs) {
  // 调整canvas大小（如果窗口大小改变）
  resizeCanvas();
  // 激活着色器程序
  gl.useProgram(program);
  // 设置分辨率统一变量（传递canvas的宽度和高度）
  gl.uniform2f(uResolution, canvas.width, canvas.height);
  // 设置时间统一变量（将毫秒转换为秒）
  gl.uniform1f(uTime, timeMs * 0.001);

  // 更新相机
  // 根据当前相机参数计算相机位置和方向
  const { cameraPos, right, up, forward } = updateCamera();
  // 设置相机位置统一变量
  gl.uniform3f(uCameraPos, cameraPos[0], cameraPos[1], cameraPos[2]);
  // 设置相机右向量统一变量
  gl.uniform3f(uCameraRight, right[0], right[1], right[2]);
  // 设置相机上向量统一变量
  gl.uniform3f(uCameraUp, up[0], up[1], up[2]);
  // 设置相机前向量统一变量
  gl.uniform3f(uCameraForward, forward[0], forward[1], forward[2]);

  // 确保纹理已绑定
  // 激活纹理单元0
  gl.activeTexture(gl.TEXTURE0);
  // 绑定棋盘格纹理
  gl.bindTexture(gl.TEXTURE_2D, checkerTexture);
  // 如果球体纹理已加载
  if (sphereTexture) {
    // 激活纹理单元1
    gl.activeTexture(gl.TEXTURE1);
    // 绑定球体纹理
    gl.bindTexture(gl.TEXTURE_2D, sphereTexture);
  }

  // 绑定顶点数组对象
  gl.bindVertexArray(vao);
  // 绘制三角形（6个顶点，组成2个三角形）
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  // 解绑顶点数组对象
  gl.bindVertexArray(null);

  // 请求下一帧渲染（实现动画循环）
  requestAnimationFrame(render);
}

// 启动渲染循环（请求第一帧）
requestAnimationFrame(render);

