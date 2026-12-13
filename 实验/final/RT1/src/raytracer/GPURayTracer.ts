import { Vec3, Color } from './Geometry';
import { RayCamera } from './Camera';
import { SceneData } from './SceneBuilder';
import { Logger } from '../utils/Logger';
import { packSceneTextures, PackedTexture } from './SceneTexture';
import vertSrc from './shaders/path-tracer.vert?raw';
import fragSrc from './shaders/path-tracer.frag?raw';

export interface SeaMountain {
  x: number; z: number; height: number; radius: number;
}

export interface GPURayTracerOptions {
  camera: RayCamera; width: number; height: number;
  aaSamples: number; maxDepth: number; bgColor: Color;
  lightDir: Vec3; lightColor: Color; lightIntensity: number;
  /** 渲染模式档位：0=光线投射, 1=Whitted, 2=路径追踪 */
  renderTier: number;
  /** 天空模式：0=太空星空, 1=黄昏海景, 2=默认白天 */
  skyMode: number;
  /** 山与海 raymarch 参数 */
  seaY?: number;
  seaMountains?: SeaMountain[];
}

const UNIFORM_NAMES = [
  'u_camera_pos', 'u_camera_forward', 'u_camera_right', 'u_camera_up',
  'u_hw_hh_fl', 'u_params1', 'u_params2', 'u_frame_seed',
  'u_light_dir', 'u_light_color',
] as const;

export class GPURayTracer {
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private triTexture: WebGLTexture | null = null;
  private matTexture: WebGLTexture | null = null;
  private skyTexture: WebGLTexture | null = null;
  private skyTextureReady = false;
  private width = 640; private height = 480;
  private initialized = false;
  private accumFrames = 4;
  private renderTier = 2;
  private skyMode = 0;
  private triCount = 0; private matCount = 0;
  private maxTexSize = 2048;
  private seaParams = new Float32Array(24); // u_sea_mountains[6] × vec4

  private locs: Record<string, WebGLUniformLocation | null> = {};

  /** 进度回调: (完成百分比, 耗时秒) */
  onProgress?: (percent: number, elapsedSec: number) => void;

  setAccumFrames(n: number): void { this.accumFrames = Math.max(1, Math.min(8, Math.round(n))); }

  static isSupported(): boolean {
    if (typeof document === 'undefined') return false;
    const canvas = document.createElement('canvas');
    return !!canvas.getContext('webgl2');
  }

  async init(): Promise<void> {
    if (this.initialized) return;

    const canvas = document.createElement('canvas');
    canvas.width = 1; canvas.height = 1;
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('浏览器不支持 WebGL2');
    this.gl = gl;
    this.maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

    const renderer = gl.getParameter(gl.RENDERER) as string;
    const vendor = gl.getParameter(gl.VENDOR) as string;
    Logger.info('GPU', `WebGL2: ${vendor} - ${renderer} (maxTex=${this.maxTexSize})`);

    this.program = this.createProgram(vertSrc, fragSrc);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    gl.useProgram(this.program);
    for (const name of UNIFORM_NAMES) this.locs[name] = gl.getUniformLocation(this.program, name);
    this.locs['u_triangles'] = gl.getUniformLocation(this.program, 'u_triangles');
    this.locs['u_materials'] = gl.getUniformLocation(this.program, 'u_materials');
    this.locs['u_sky_texture'] = gl.getUniformLocation(this.program, 'u_sky_texture');
    this.locs['u_sea_mountains'] = gl.getUniformLocation(this.program, 'u_sea_mountains[0]');

    this.initialized = true;
  }

  private compileShader(type: number, src: string): WebGLShader {
    const gl = this.gl!;
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`着色器编译失败: ${log}`);
    }
    return shader;
  }

  private createProgram(vs: string, fs: string): WebGLProgram {
    const gl = this.gl!;
    const v = this.compileShader(gl.VERTEX_SHADER, vs);
    const f = this.compileShader(gl.FRAGMENT_SHADER, fs);
    const program = gl.createProgram()!;
    gl.attachShader(program, v);
    gl.attachShader(program, f);
    gl.linkProgram(program);
    gl.deleteShader(v);
    gl.deleteShader(f);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`程序链接失败: ${log}`);
    }
    return program;
  }

  configure(options: GPURayTracerOptions): void {
    if (!this.gl) throw new Error('GPU 未初始化');
    this.width = options.width;
    this.height = options.height;
    this.renderTier = Math.min(2, Math.max(0, Math.round(options.renderTier)));
    this.skyMode = Math.min(2, Math.max(0, Math.round(options.skyMode)));
    // 山与海参数：u_sea_mountains[0]=(海面高度), [1..5]=(x,z,高度,半径)
    this.seaParams.fill(0);
    this.seaParams[0] = options.seaY ?? 0;
    const mts = options.seaMountains ?? [];
    for (let i = 0; i < 5; i++) {
      const m = mts[i];
      if (!m) continue;
      const o = (i + 1) * 4;
      this.seaParams[o] = m.x;
      this.seaParams[o + 1] = m.z;
      this.seaParams[o + 2] = m.height;
      this.seaParams[o + 3] = Math.max(0.001, m.radius);
    }
  }

  setScene(scene: SceneData): void {
    if (!this.gl) throw new Error('GPU 未初始化');
    const packed = packSceneTextures(scene, this.maxTexSize);
    this.triCount = scene.triangles.length;
    this.matCount = scene.materials.length;

    if (this.triTexture) this.gl.deleteTexture(this.triTexture);
    if (this.matTexture) this.gl.deleteTexture(this.matTexture);
    this.triTexture = this.uploadTexture(packed.triangle);
    this.matTexture = this.uploadTexture(packed.material);
    Logger.info('GPU', `场景: ${this.triCount}△, ${this.matCount}材质`);
  }

  private uploadTexture(tex: PackedTexture): WebGLTexture {
    const gl = this.gl!;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, tex.width, tex.height, 0, gl.RGBA, gl.FLOAT, tex.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  /** 加载银河 equirectangular 贴图为 skyMode=0 的 miss 射线背景 */
  async loadSkyTexture(url: string): Promise<void> {
    if (!this.gl) await this.init();
    const gl = this.gl!;
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('sky texture load failed'));
      image.src = url;
    });
    if (this.skyTexture) gl.deleteTexture(this.skyTexture);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.skyTexture = tex;
    this.skyTextureReady = true;
  }

  async render(options: GPURayTracerOptions, _frames?: number): Promise<ImageData> {
    const gl = this.gl!;
    if (!gl || !this.program) throw new Error('GPU 未初始化');

    const w = options.width;
    const h = options.height;
    const FRAMES = this.accumFrames;

    // 调整离屏绘制缓冲区到输出分辨率
    const canvas = gl.canvas as HTMLCanvasElement;
    canvas.width = w;
    canvas.height = h;
    gl.viewport(0, 0, w, h);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    // 绑定场景纹理
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.triTexture);
    gl.uniform1i(this.locs['u_triangles'], 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.matTexture);
    gl.uniform1i(this.locs['u_materials'], 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.skyTexture);
    gl.uniform1i(this.locs['u_sky_texture'], 2);

    // 相机
    const cam = options.camera;
    gl.uniform4f(this.locs['u_camera_pos'], cam.position.x, cam.position.y, cam.position.z, 0);
    gl.uniform4f(this.locs['u_camera_forward'], cam.forward.x, cam.forward.y, cam.forward.z, 0);
    gl.uniform4f(this.locs['u_camera_right'], cam.right.x, cam.right.y, cam.right.z, 0);
    gl.uniform4f(this.locs['u_camera_up'], cam.up.x, cam.up.y, cam.up.z, 0);
    gl.uniform4f(this.locs['u_hw_hh_fl'], cam.halfWidth, cam.halfHeight, cam.focalLength, 0);

    // 渲染参数（frame 每帧更新）
    gl.uniform4f(this.locs['u_params1'], options.aaSamples, options.maxDepth, w, h);
    // 帧种子固定，逐帧差异由 u_params2.z 提供；u_frame_seed.y = 天空模式, .w = 银河贴图有效
    const seed = Math.floor(Math.random() * 4294967296);
    gl.uniform4f(this.locs['u_frame_seed'], seed, options.skyMode, 0, this.skyTextureReady ? 1 : 0);

    // 光照
    gl.uniform4f(this.locs['u_light_dir'], options.lightDir.x, options.lightDir.y, options.lightDir.z, 0);
    gl.uniform4f(this.locs['u_light_color'],
      options.lightColor.x, options.lightColor.y, options.lightColor.z, options.lightIntensity);
    // 山与海 raymarch 参数（6 × vec4）
    if (this.locs['u_sea_mountains']) {
      gl.uniform4fv(this.locs['u_sea_mountains'], this.seaParams);
    }

    const accum = new Float64Array(w * h * 3);
    const buf = new Uint8Array(w * h * 4);
    const start = performance.now();

    for (let frame = 0; frame < FRAMES; frame++) {
      gl.uniform4f(this.locs['u_params2'], this.triCount, this.matCount, frame, this.renderTier);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);

      // gl_FragCoord.y 自下而上，readPixels 第 0 行即画布底行；
      // 与 ImageData 第 0 行为顶行一一对应，直接按行累加即可（无需翻转）。
      for (let y = 0; y < h; y++) {
        const bo = y * w * 4;
        const ao = y * w * 3;
        for (let x = 0; x < w; x++) {
          accum[ao + x * 3 + 0] += buf[bo + x * 4 + 0] / 255;
          accum[ao + x * 3 + 1] += buf[bo + x * 4 + 1] / 255;
          accum[ao + x * 3 + 2] += buf[bo + x * 4 + 2] / 255;
        }
      }

      if (FRAMES >= 2) {
        const pct = Math.round((frame + 1) / FRAMES * 100);
        this.onProgress?.(pct, (performance.now() - start) / 1000);
      }
    }

    // 片元着色器已完成伽马校正，这里只做多帧平均与 clamp
    const inv = 1.0 / FRAMES;
    const pix = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      pix[i * 4 + 0] = Math.round(Math.max(0, Math.min(1, accum[i * 3 + 0] * inv)) * 255);
      pix[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, accum[i * 3 + 1] * inv)) * 255);
      pix[i * 4 + 2] = Math.round(Math.max(0, Math.min(1, accum[i * 3 + 2] * inv)) * 255);
      pix[i * 4 + 3] = 255;
    }

    const elapsed = ((performance.now() - start) / 1000).toFixed(2);
    Logger.success('GPU', `${elapsed}s ${w}x${h} ${FRAMES}帧`);
    return new ImageData(pix, w, h);
  }

  destroy(): void {
    const gl = this.gl;
    if (gl) {
      if (this.triTexture) gl.deleteTexture(this.triTexture);
      if (this.matTexture) gl.deleteTexture(this.matTexture);
      if (this.skyTexture) gl.deleteTexture(this.skyTexture);
      if (this.program) gl.deleteProgram(this.program);
      if (this.vao) gl.deleteVertexArray(this.vao);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.gl = null;
    this.program = null;
    this.vao = null;
    this.triTexture = null;
    this.matTexture = null;
    this.skyTexture = null;
    this.skyTextureReady = false;
    this.initialized = false;
  }
}
