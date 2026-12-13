#version 300 es

void main() {
    // gl_VertexID 依次为 0、1、2。位运算生成 (0,0)、(2,0)、(0,2)。
    vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    // 映射到裁剪坐标后，三个顶点为 (-1,-1)、(3,-1)、(-1,3)。
    // 视口外的部分会被裁掉，留下覆盖整个画布的片元，供光线跟踪计算。如果两个三角形会有拼接，不如直接覆盖。
    gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}



//每个像素都要跑一次光线跟踪：片元着色器的 main() 会根据 gl_FragCoord 计算该像素对应的视线方向，再调用 traceRay。所以 GPU 只需要保证每个像素至少有一个片元即可，不需要真实的几何模型。

//省掉顶点缓冲：不用创建 VBO/IBO，JS 里只 bindVertexArray(gl.createVertexArray()) 绑定一个空 VAO 就够了。

//比全屏四边形更高效：两个三角形拼成的四边形在对角线处会有重复片元；单个大三角形没有内部接缝，片元恰好只被光栅化一次。

//配合 gl_FragCoord 足够精确：片元着色器用 gl_FragCoord.xy 和 uResolution 归一化到 [-1,1] 来算像素位置，不依赖插值出来的 varying，所以顶点位置是否"美观"无所谓，只要覆盖全屏即可。

