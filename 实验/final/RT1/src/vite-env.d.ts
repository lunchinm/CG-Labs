/// <reference types="vite/client" />

// GLSL 着色器源字符串导入声明（Vite ?raw）
declare module '*.vert?raw' {
  const content: string;
  export default content;
}

declare module '*.frag?raw' {
  const content: string;
  export default content;
}
