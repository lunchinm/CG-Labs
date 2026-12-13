// 页面只用一个画布呈现渲染结果。状态元素在初始化时覆盖画布，也负责显示错误。
const canvas = document.querySelector('canvas');
const statusElement = document.querySelector('#status');
// 光线跟踪的计算量随像素数增加。高像素密度或大窗口下按同一比例缩小绘图缓冲区。
const maxPixels = 750_000;

// 单个 GLSL 阶段先编译成着色器对象。驱动报告的行号对应传入的 GLSL 源字符串。
function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader));
    }
    return shader;
}

function start() {
    // 画面是全不透明的，片元着色器自行做子像素采样，因此关闭画布的 Alpha 和默认抗锯齿。
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) {
        throw new Error('当前浏览器无法创建 WebGL 2.0 上下文');
    }

    // GLSL 存放在 HTML 的文本脚本块中，页面可直接读取，适用于本地文件和网页预览。
    const vertex = compile(gl, gl.VERTEX_SHADER, document.getElementById('vertex-source').textContent.trim());
    const fragment = compile(gl, gl.FRAGMENT_SHADER, document.getElementById('fragment-source').textContent.trim());
    // 链接后得到可用的 WebGL 程序，两个中间着色器对象可以释放。
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program));
    }
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.useProgram(program);
    // 顶点着色器直接根据 gl_VertexID 生成坐标，这里绑定一个没有顶点属性的 VAO。
    gl.bindVertexArray(gl.createVertexArray());
    // 缓存分辨率的 uniform 位置，画布调整尺寸时只更新对应的值。
    const resolution = gl.getUniformLocation(program, 'uResolution');

    function render() {
        // clientWidth 和 clientHeight 是 CSS 布局尺寸，canvas.width 和 canvas.height 是渲染像素数。
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return;

        // 优先匹配设备的像素密度。由于缩放作用于两个维度，像素预算换算成尺寸时要开平方。
        const scale = Math.min(devicePixelRatio, Math.sqrt(maxPixels / (width * height)));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(resolution, canvas.width, canvas.height);
        // 以一个全屏三角形触发每个像素的片元着色器。
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // 场景和相机固定。先绘制首帧，之后由画布尺寸变化触发重绘。
    render();
    statusElement.hidden = true;
    new ResizeObserver(render).observe(canvas);
}

try {
    start();
} catch (error) {
    // 开发者可以在控制台查看详细错误，页面上同时保留可读的失败原因。
    console.error(error);
    statusElement.textContent = `初始化失败：${error.message}`;
}
