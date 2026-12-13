// ========== WebGL2 光线跟踪程序主文件 ==========
// 功能：初始化WebGL2上下文，编译着色器，设置渲染循环

// 获取DOM元素
const canvas = document.getElementById('canvas');  // 画布元素
const statusEl = document.getElementById('status');  // 状态显示元素

// 获取WebGL2上下文（必需，用于GPU渲染）
let gl = canvas.getContext('webgl2');

// 检查浏览器是否支持WebGL 2.0
if (!gl) {
    const errorMsg = '您的浏览器不支持WebGL 2.0！请使用Chrome、Firefox或Edge等现代浏览器。';
    statusEl.textContent = '错误: ' + errorMsg;
    statusEl.style.color = 'red';
    alert(errorMsg);
    throw new Error('WebGL 2.0 not supported');
}

// ========== 画布大小管理 ==========
// 设置画布大小，使其与窗口大小匹配
function resizeCanvas() {
    const displayWidth = window.innerWidth;   // 窗口宽度
    const displayHeight = window.innerHeight; // 窗口高度
    
    // 如果画布大小与窗口大小不一致，更新画布
    if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
        canvas.width = displayWidth;
        canvas.height = displayHeight;
        // 设置WebGL视口（渲染区域）
        gl.viewport(0, 0, displayWidth, displayHeight);
        
        // 更新页面上的分辨率显示
        document.getElementById('resolution').textContent = 
            `${displayWidth} × ${displayHeight}`;
    }
}

resizeCanvas();
window.addEventListener('resize', resizeCanvas);

// ========== 着色器编译和程序创建 ==========
// 编译着色器源码
// 参数：source - 着色器源码字符串，type - 着色器类型（VERTEX_SHADER或FRAGMENT_SHADER）
// 返回：编译后的着色器对象
function compileShader(source, type) {
    // 创建着色器对象
    const shader = gl.createShader(type);
    // 设置着色器源码
    gl.shaderSource(shader, source);
    // 编译着色器
    gl.compileShader(shader);
    
    // 检查编译是否成功
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const error = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);  // 清理失败的着色器
        console.error('着色器编译错误:', error);
        throw new Error('着色器编译失败: ' + error);
    }
    
    return shader;
}

// 创建完整的着色器程序（顶点着色器 + 片元着色器）
// 参数：vertexSource - 顶点着色器源码，fragmentSource - 片元着色器源码
// 返回：链接后的着色器程序对象
function createProgram(vertexSource, fragmentSource) {
    // 编译顶点着色器和片元着色器
    const vertexShader = compileShader(vertexSource, gl.VERTEX_SHADER);
    const fragmentShader = compileShader(fragmentSource, gl.FRAGMENT_SHADER);
    
    // 创建着色器程序
    const program = gl.createProgram();
    // 附加着色器到程序
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    // 链接程序（将顶点和片元着色器连接起来）
    gl.linkProgram(program);
    
    // 检查链接是否成功
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const error = gl.getProgramInfoLog(program);
        gl.deleteProgram(program);  // 清理失败的程序
        throw new Error('程序链接失败: ' + error);
    }
    
    return program;
}

// 从HTML中的script标签获取着色器源码
// 参数：id - script标签的ID
// 返回：处理后的着色器源码字符串
function getShaderSource(id) {
    const script = document.getElementById(id);
    if (!script) {
        throw new Error(`找不到着色器脚本: ${id}`);
    }
    // 去除前导和尾随空白，确保#version在第一行
    let source = script.textContent.trim();
    // 确保以#version开头（GLSL要求#version必须在第一行）
    if (!source.startsWith('#version')) {
        // 如果第一行不是#version，尝试找到它
        const lines = source.split('\n');
        const versionIndex = lines.findIndex(line => line.trim().startsWith('#version'));
        if (versionIndex >= 0) {
            source = lines.slice(versionIndex).join('\n');
        }
    }
    return source;
}

// 创建全屏四边形（用于渲染整个屏幕）
// 返回：包含顶点缓冲区和顶点数量的对象
function createQuad() {
    // 定义四个顶点位置（NDC坐标，范围-1到1）
    // 使用TRIANGLE_STRIP模式，只需4个顶点即可绘制两个三角形
    const positions = new Float32Array([
        -1, -1,  // 左下
         1, -1,  // 右下
        -1,  1,  // 左上
         1,  1,  // 右上
    ]);
    
    // 创建GPU缓冲区
    const buffer = gl.createBuffer();
    // 绑定为顶点缓冲区
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    // 上传顶点数据到GPU
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    
    return {
        buffer: buffer,  // 顶点缓冲区
        count: 4        // 顶点数量
    };
}

// ========== 主函数：初始化并启动渲染 ==========
function main() {
    try {
        // ========== 步骤1：加载着色器源码 ==========
        statusEl.textContent = '加载着色器...';
        
        // 从HTML中的script标签获取着色器源码
        const vertexSource = getShaderSource('vertex-shader');    // 顶点着色器
        const fragmentSource = getShaderSource('fragment-shader'); // 片元着色器（包含光线跟踪算法）
        
        // ========== 步骤2：编译和链接着色器程序 ==========
        statusEl.textContent = '编译着色器...';
        
        // 创建完整的着色器程序（顶点着色器 + 片元着色器）
        const program = createProgram(vertexSource, fragmentSource);
        
        // ========== 步骤3：创建几何体 ==========
        statusEl.textContent = '初始化场景...';
        
        // 创建全屏四边形（用于覆盖整个屏幕，每个像素都会执行片元着色器）
        const quad = createQuad();
        
        // ========== 步骤4：获取着色器变量位置 ==========
        // 获取顶点属性位置（用于传递顶点数据）
        const positionLocation = gl.getAttribLocation(program, 'a_position');
        
        if (positionLocation === -1) {
            throw new Error('找不到顶点属性 a_position');
        }
        
        // 获取uniform变量位置（用于传递全局参数）
        const resolutionLocation = gl.getUniformLocation(program, 'u_resolution');  // 屏幕分辨率
        const timeLocation = gl.getUniformLocation(program, 'u_time');            // 光源运行时间（秒）
        
        if (!resolutionLocation) {
            throw new Error('找不到必需的uniform变量: u_resolution');
        }
        
        if (!timeLocation) {
            throw new Error('找不到光源运动所需的 uniform 变量 u_time');
        }
        
        // ========== 步骤5：启动渲染循环 ==========
        statusEl.textContent = '渲染中...';
        statusEl.style.color = 'lime';
        
        // 第一帧从光源的初始位置开始，动画时间随实际帧间隔推进。
        let startTime;
        function render(time) {
            if (startTime === undefined) startTime = time;
            // 清除画布（使用黑色）
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            
            // 激活着色器程序
            gl.useProgram(program);
            
            // 设置uniform变量（传递给着色器的全局参数）
            gl.uniform2f(resolutionLocation, canvas.width, canvas.height);  // 屏幕分辨率
            gl.uniform1f(timeLocation, (time - startTime) * 0.001);
            
            // 设置顶点属性（告诉GPU如何读取顶点数据）
            gl.bindBuffer(gl.ARRAY_BUFFER, quad.buffer);  // 绑定顶点缓冲区
            gl.enableVertexAttribArray(positionLocation); // 启用顶点属性
            // 指定顶点属性格式：位置0，2个浮点数（x, y），步长为0（紧密排列），偏移为0
            gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
            
            // 绘制全屏四边形（使用TRIANGLE_STRIP模式，4个顶点绘制2个三角形）
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, quad.count);
            
            // 检查WebGL错误（用于调试）
            const error = gl.getError();
            if (error !== gl.NO_ERROR) {
                console.warn('WebGL错误:', error);
            }
            
            // 请求下一帧（持续渲染）
            requestAnimationFrame(render);
        }
        
        // 开始渲染循环
        requestAnimationFrame(render);
        
        // 延迟更新状态信息
        setTimeout(() => {
            statusEl.textContent = '运行正常';
        }, 2000);
        
    } catch (error) {
        // 错误处理：显示错误信息
        console.error('初始化失败:', error);
        statusEl.textContent = '错误: ' + error.message;
        statusEl.style.color = 'red';
        alert('初始化失败: ' + error.message + '\n\n请查看控制台获取详细信息。');
    }
}

// ========== 程序入口 ==========
// 页面加载完成后启动程序
main();

