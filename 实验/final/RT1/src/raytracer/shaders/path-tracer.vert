#version 300 es

// 全屏三角形：仅依赖 gl_VertexID，无需 VBO/属性。
// 三个顶点在裁剪空间为 (-1,-1)、(3,-1)、(-1,3)，超出视口的部分被裁掉，
// 留下一个覆盖整屏的大三角形，保证每个像素恰好光栅化一次。
void main() {
    vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
