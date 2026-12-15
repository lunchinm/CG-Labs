import quadVertSrc from '../shaders/quad.vert?raw';
import rasterVertSrc from '../shaders/raster.vert?raw';
import rasterFragSrc from '../shaders/raster.frag?raw';
import whittedFragSrc from '../shaders/whitted.frag?raw';
import pathFragSrc from '../shaders/pathtrace.frag?raw';
import seaFragSrc from '../shaders/sea.frag?raw';
import seaHeightFragSrc from '../shaders/sea_height.frag?raw';
import atrousFragSrc from '../shaders/atrous.frag?raw';
import displayFragSrc from '../shaders/display.frag?raw';
import { buildPackedScene, PackedScene, PackedTex } from './bvh';
import { CameraParams, LightParams, RenderParams, RenderStyle, SceneMode, SceneObject } from '../scene/types';
import { computeCameraBasis, intersectRayAABB, norm3, sub3, Vec3 } from '../geometry/math';

interface ProgInfo {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface AsyncProg {
  prog: WebGLProgram;
  vs: WebGLShader;
  fs: WebGLShader;
  uniformNames: string[];
  info: ProgInfo | null;
}

interface KHRParallelCompile {
  COMPLETION_STATUS_KHR: number;
}

export interface OffscreenPTState {
  active: boolean;
  compiling: boolean;
  done: boolean;
  spp: number;
  targetSpp: number;
  width: number;
  height: number;
}

interface OffscreenPTJob {
  active: boolean;
  compiling: boolean;
  done: boolean;
  spp: number;
  targetSpp: number;
  width: number;
  height: number;
  ping: number;
  sceneMode: SceneMode;
  camera: CameraParams;
  renderParams: RenderParams;
  lightParams: LightParams;
  animTime: number;
  batchSync: WebGLSync | null;
  batchStartedAt: number;
  batchCount: number;
  startedAt: number;
}

const MODE_INT: Record<SceneMode, number> = {
  gallery: 0,
  sea: 1,
  solar: 2,
  sculpture: 3,
};

const STYLE_INT: Record<RenderStyle, number> = {
  realistic: 0,
  pixel: 1,
  toon: 2,
  oil: 3,
  ink: 4,
};

const RT_UNIFORMS = [
  'u_prevAccum', 'u_triTex', 'u_bvhTex', 'u_matTex', 'u_skyTex',
  'u_camPos', 'u_camFwd', 'u_camRight', 'u_camUp',
  'u_dof', 'u_env', 'u_sunDir', 'u_texSizes', 'u_resolution',
];

const ATROUS_UNIFORMS = ['u_inputTex', 'u_albedoTex', 'u_texelSize', 'u_params'];

export class LuminaEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private quadVao: WebGLVertexArrayObject;
  private rasterVao: WebGLVertexArrayObject;
  private rasterVbo: WebGLBuffer;
  private floatFboExt: unknown;
  private parallelExt: KHRParallelCompile | null;

  private displayProg: ProgInfo;
  private rasterProg: ProgInfo;
  private whittedAsync: AsyncProg | null = null;
  private pathAsync: AsyncProg | null = null;
  private atrousAsync: AsyncProg | null = null;
  private seaAsync: AsyncProg | null = null;
  private seaHeightAsync: AsyncProg | null = null;
  private seaHeightTex: WebGLTexture | null = null;
  private seaHeightFbo: WebGLFramebuffer | null = null;
  private seaHeightDirty = true;
  private precompileStarted = false;
  private warmupFbo: WebGLFramebuffer | null = null;
  private warmupTex: WebGLTexture | null = null;
  private warmupTex2: WebGLTexture | null = null;
  private pathWarmed = false;
  private atrousWarmed = false;
  private seaWarmed = false;
  private pathWarmSync: WebGLSync | null = null;
  private atrousWarmSync: WebGLSync | null = null;
  private seaWarmSync: WebGLSync | null = null;
  private pathWarmStartedAt = 0;

  // 主视口帧缓冲
  private accumTex: [WebGLTexture | null, WebGLTexture | null] = [null, null];
  private albedoTex: [WebGLTexture | null, WebGLTexture | null] = [null, null];
  private accumFbo: [WebGLFramebuffer | null, WebGLFramebuffer | null] = [null, null];
  private denoiseTex: [WebGLTexture | null, WebGLTexture | null] = [null, null];
  private denoiseFbo: [WebGLFramebuffer | null, WebGLFramebuffer | null] = [null, null];
  private ping = 0;
  private fboW = 0;
  private fboH = 0;

  // 独立离屏路径追踪出图帧缓冲（完全隔离主视口，零画面突变）
  private ptAccumTex: [WebGLTexture | null, WebGLTexture | null] = [null, null];
  private ptAlbedoTex: [WebGLTexture | null, WebGLTexture | null] = [null, null];
  private ptAccumFbo: [WebGLFramebuffer | null, WebGLFramebuffer | null] = [null, null];
  private ptDenoiseTex: [WebGLTexture | null, WebGLTexture | null] = [null, null];
  private ptDenoiseFbo: [WebGLFramebuffer | null, WebGLFramebuffer | null] = [null, null];
  private ptOutTex: WebGLTexture | null = null;
  private ptOutFbo: WebGLFramebuffer | null = null;
  private ptFboW = 0;
  private ptFboH = 0;
  private ptJob: OffscreenPTJob | null = null;
  private ptReadCanvas: HTMLCanvasElement | null = null;

  private triTex: WebGLTexture | null = null;
  private bvhTex: WebGLTexture | null = null;
  private matTex: WebGLTexture | null = null;
  private skyTex: WebGLTexture | null = null;
  private skyLoaded = false;

  private packed: PackedScene | null = null;
  private sceneMode: SceneMode = 'gallery';
  private camera!: CameraParams;
  private renderParams!: RenderParams;
  private lightParams!: LightParams;

  private frameCount = 0;
  private renderMode: 'whitted' | 'pathtrace' = 'whitted';
  private animTime = 0;
  private interacting = false;
  private animating = false;
  private maxAccumSamples = 256;
  private rasterFallbackActive = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;
    this.floatFboExt = gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_float_linear');
    this.parallelExt = gl.getExtension('KHR_parallel_shader_compile') as KHRParallelCompile | null;

    this.quadVao = gl.createVertexArray()!;
    this.rasterVao = gl.createVertexArray()!;
    this.rasterVbo = gl.createBuffer()!;
    gl.bindVertexArray(this.rasterVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rasterVbo);
    const stride = 9 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);
    gl.bindVertexArray(this.quadVao);

    // 仅同步编译两个极简着色器（< 20ms），确保页面 < 0.5s 立刻出 3D 画面
    this.displayProg = this.compileProgramSync(quadVertSrc, displayFragSrc, [
      'u_accumTex', 'u_texelSize', 'u_post',
    ]);
    this.rasterProg = this.compileProgramSync(rasterVertSrc, rasterFragSrc, [
      'u_camPos', 'u_camFwd', 'u_camRight', 'u_camUp', 'u_sunDir', 'u_env',
    ]);
  }

  private compileProgramSync(vsSrc: string, fsSrc: string, uniformNames: string[]): ProgInfo {
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER)!;
    gl.shaderSource(vs, vsSrc);
    gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      throw new Error(`顶点着色器编译失败: ${gl.getShaderInfoLog(vs)}`);
    }
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(fs, fsSrc);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      throw new Error(`片元着色器编译失败: ${gl.getShaderInfoLog(fs)}`);
    }
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`着色器链接失败: ${gl.getProgramInfoLog(prog)}`);
    }
    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uniformNames) u[name] = gl.getUniformLocation(prog, name);
    return { prog, u };
  }

  private startCompileAsync(vsSrc: string, fsSrc: string, uniformNames: string[]): AsyncProg {
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER)!;
    gl.shaderSource(vs, vsSrc);
    gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(fs, fsSrc);
    gl.compileShader(fs);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    return { prog, vs, fs, uniformNames, info: null };
  }

  private pollAsyncProgram(ap: AsyncProg): ProgInfo | null {
    if (ap.info) return ap.info;
    const gl = this.gl;
    if (this.parallelExt) {
      const done = gl.getProgramParameter(ap.prog, this.parallelExt.COMPLETION_STATUS_KHR);
      if (!done) return null;
    }
    if (!gl.getProgramParameter(ap.prog, gl.LINK_STATUS)) {
      const vsLog = gl.getShaderInfoLog(ap.vs) || '';
      const fsLog = gl.getShaderInfoLog(ap.fs) || '';
      const pLog = gl.getProgramInfoLog(ap.prog) || '';
      throw new Error(`着色器编译失败: ${fsLog || vsLog || pLog}`);
    }
    gl.deleteShader(ap.vs);
    gl.deleteShader(ap.fs);
    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const name of ap.uniformNames) u[name] = gl.getUniformLocation(ap.prog, name);
    ap.info = { prog: ap.prog, u };
    return ap.info;
  }

  private isSyncSignaled(sync: WebGLSync | null): boolean {
    if (!sync) return true;
    return this.gl.getSyncParameter(sync, this.gl.SYNC_STATUS) === this.gl.SIGNALED;
  }

  private warmupProgram1x1(info: ProgInfo, kind: 'path' | 'atrous' | 'sea'): WebGLSync | null {
    const gl = this.gl;
    if (!this.warmupFbo) {
      this.warmupTex = this.createColorTex(1, 1);
      this.warmupTex2 = this.createColorTex(1, 1);
      this.warmupFbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.warmupFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.warmupTex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.warmupTex2, 0);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.warmupFbo);
    gl.drawBuffers(kind === 'path' ? [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, 1, 1);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.quadVao);
    gl.useProgram(info.prog);

    if (kind === 'path') {
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.triTex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.bvhTex);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.matTex);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.skyTex);
      gl.uniform1i(info.u['u_prevAccum'], 0);
      gl.uniform1i(info.u['u_triTex'], 1);
      gl.uniform1i(info.u['u_bvhTex'], 2);
      gl.uniform1i(info.u['u_matTex'], 3);
      gl.uniform1i(info.u['u_skyTex'], 4);
      gl.uniform4f(info.u['u_camPos'], 0, 2.5, 6.5, 0.45);
      gl.uniform4f(info.u['u_camFwd'], 0, 0, -1, 1.0);
      gl.uniform4f(info.u['u_camRight'], 1, 0, 0, 0);
      gl.uniform4f(info.u['u_camUp'], 0, 1, 0, 0);
      gl.uniform4f(info.u['u_dof'], 0, 6.0, 1, MODE_INT[this.sceneMode]);
      gl.uniform4f(info.u['u_env'], 1.5, 1.0, 0, 0);
      gl.uniform4f(info.u['u_sunDir'], 0.4, 0.8, 0.4, 1.0);
      const triW = this.packed && this.packed.triCount > 0 ? this.packed.triTex.width : 1;
      const bvhW = this.packed && this.packed.bvhNodeCount > 0 ? this.packed.bvhTex.width : 1;
      const matW = this.packed ? this.packed.matTex.width : 1;
      gl.uniform4f(info.u['u_texSizes'], triW, bvhW, matW, 0);
      gl.uniform4f(info.u['u_resolution'], 1, 1, 1, 0);
    } else if (kind === 'atrous') {
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.warmupTex2);
      gl.uniform1i(info.u['u_inputTex'], 0);
      gl.uniform1i(info.u['u_albedoTex'], 1);
      gl.uniform2f(info.u['u_texelSize'], 1, 1);
      gl.uniform4f(info.u['u_params'], 1.0, 0.85, 0, 3);
    } else {
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.seaHeightTex ?? this.warmupTex2);
      gl.uniform1i(info.u['u_prevAccum'], 0);
      gl.uniform1i(info.u['u_heightTex'], 1);
      gl.uniform4f(info.u['u_camPos'], 0.5, 4.8, 14.0, 0);
      gl.uniform4f(info.u['u_camFwd'], 0, 0, -1, 0.46);
      gl.uniform4f(info.u['u_camRight'], 1, 0, 0, 1.25);
      gl.uniform4f(info.u['u_camUp'], 0, 1, 0, 0);
      gl.uniform4f(info.u['u_env'], 2.5, 1.0, 0.014, 0);
      gl.uniform4f(info.u['u_sunDir'], 0.14, 0.10, -0.98, 1.0);
      gl.uniform4f(info.u['u_texSizes'], 0, 0, 0, 0);
      gl.uniform2f(info.u['u_resolution'], 1, 1);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return sync;
  }

  private pollWarmupFences(): void {
    const gl = this.gl;
    if (this.atrousWarmSync && this.isSyncSignaled(this.atrousWarmSync)) {
      gl.deleteSync(this.atrousWarmSync);
      this.atrousWarmSync = null;
      this.atrousWarmed = true;
    }
    if (this.seaWarmSync && this.isSyncSignaled(this.seaWarmSync)) {
      gl.deleteSync(this.seaWarmSync);
      this.seaWarmSync = null;
      this.seaWarmed = true;
    }
    if (this.pathWarmSync && this.isSyncSignaled(this.pathWarmSync)) {
      gl.deleteSync(this.pathWarmSync);
      this.pathWarmSync = null;
      this.pathWarmed = true;
      const dt = Math.round(performance.now() - this.pathWarmStartedAt);
      console.info(`[Lumina PT] pathtrace GPU warmup fence SIGNALED in ${dt} ms`);
    }
  }

  private startBackgroundPrecompile(): void {
    if (this.precompileStarted) return;
    this.precompileStarted = true;
    // whitted 就绪后立即在后台并行预编译 sea_height、sea、atrous 与 pathtrace，
    // 并用 WebGLSync 栅栏验证 GPU 真正完成 PSO 预热，避免 gl.flush() 造成假就绪
    this.ensureSeaHeightProgram();
    this.ensureSeaProgram();
    if (!this.atrousAsync) this.atrousAsync = this.startCompileAsync(quadVertSrc, atrousFragSrc, ATROUS_UNIFORMS);
    if (!this.pathAsync) this.pathAsync = this.startCompileAsync(quadVertSrc, pathFragSrc, RT_UNIFORMS);

    const timer = window.setInterval(() => {
      try {
        this.pollWarmupFences();
        // 每次心跳最多启动一个 1×1 GPU 预热，且必须等其 WebGLSync 真正 SIGNALED
        if (!this.atrousWarmed && !this.atrousWarmSync && this.atrousAsync) {
          const a = this.pollAsyncProgram(this.atrousAsync);
          if (a) { this.atrousWarmSync = this.warmupProgram1x1(a, 'atrous'); return; }
        }
        if (!this.seaWarmed && !this.seaWarmSync && this.seaAsync) {
          const s = this.pollAsyncProgram(this.seaAsync);
          if (s) { this.seaWarmSync = this.warmupProgram1x1(s, 'sea'); return; }
        }
        if (!this.pathWarmed && !this.pathWarmSync && this.pathAsync) {
          const p = this.pollAsyncProgram(this.pathAsync);
          if (p) {
            this.pathWarmStartedAt = performance.now();
            this.pathWarmSync = this.warmupProgram1x1(p, 'path');
            return;
          }
        }
        if (this.atrousWarmed && this.seaWarmed && this.pathWarmed) {
          window.clearInterval(timer);
        }
      } catch {
        window.clearInterval(timer);
      }
    }, 250);
  }

  private ensureWhittedProgram(): ProgInfo | null {
    if (!this.whittedAsync) {
      this.whittedAsync = this.startCompileAsync(quadVertSrc, whittedFragSrc, RT_UNIFORMS);
    }
    const info = this.pollAsyncProgram(this.whittedAsync);
    if (info) this.startBackgroundPrecompile();
    return info;
  }

  private ensurePathProgram(): ProgInfo | null {
    if (!this.pathAsync) {
      this.pathAsync = this.startCompileAsync(quadVertSrc, pathFragSrc, RT_UNIFORMS);
    }
    return this.pollAsyncProgram(this.pathAsync);
  }

  private ensureAtrousProgram(): ProgInfo | null {
    if (!this.atrousAsync) {
      this.atrousAsync = this.startCompileAsync(quadVertSrc, atrousFragSrc, ATROUS_UNIFORMS);
    }
    return this.pollAsyncProgram(this.atrousAsync);
  }

  private ensureSeaHeightProgram(): ProgInfo | null {
    if (!this.seaHeightAsync) {
      this.seaHeightAsync = this.startCompileAsync(quadVertSrc, seaHeightFragSrc, [
        'u_resolution', 'u_seaMountains[0]',
      ]);
    }
    return this.pollAsyncProgram(this.seaHeightAsync);
  }

  private ensureSeaProgram(): ProgInfo | null {
    if (!this.seaAsync) {
      this.seaAsync = this.startCompileAsync(quadVertSrc, seaFragSrc, [
        'u_prevAccum', 'u_heightTex', 'u_camPos', 'u_camFwd', 'u_camRight', 'u_camUp',
        'u_env', 'u_sunDir', 'u_texSizes', 'u_resolution', 'u_seaMountains[0]',
      ]);
    }
    return this.pollAsyncProgram(this.seaAsync);
  }

  private ensureSeaHeightBaked(): boolean {
    if (!this.seaHeightDirty && this.seaHeightTex) return true;
    const prog = this.ensureSeaHeightProgram();
    if (!prog || !this.packed) return false;
    const gl = this.gl;
    const size = 1024;
    if (!this.seaHeightTex || !this.seaHeightFbo) {
      this.seaHeightTex = this.createColorTex(size, size);
      this.seaHeightFbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.seaHeightFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.seaHeightTex, 0);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.seaHeightFbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, size, size);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.quadVao);
    gl.useProgram(prog.prog);
    gl.uniform2f(prog.u['u_resolution'], size, size);
    gl.uniform4fv(prog.u['u_seaMountains[0]'], this.packed.seaMountains);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.seaHeightDirty = false;
    return true;
  }

  private createColorTex(w: number, h: number, ldr = false): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const internalFmt = !ldr && this.floatFboExt ? gl.RGBA16F : gl.RGBA8;
    const type = !ldr && this.floatFboExt ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private ensureAccumFBOs(w: number, h: number): void {
    if (this.fboW === w && this.fboH === h && this.accumFbo[0] && this.accumFbo[1]) return;
    const gl = this.gl;
    for (let i = 0; i < 2; i++) {
      if (this.accumTex[i]) gl.deleteTexture(this.accumTex[i]);
      if (this.albedoTex[i]) gl.deleteTexture(this.albedoTex[i]);
      if (this.accumFbo[i]) gl.deleteFramebuffer(this.accumFbo[i]);
      if (this.denoiseTex[i]) gl.deleteTexture(this.denoiseTex[i]);
      if (this.denoiseFbo[i]) gl.deleteFramebuffer(this.denoiseFbo[i]);

      const aTex = this.createColorTex(w, h);
      const albTex = this.createColorTex(w, h);
      const aFbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, aFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aTex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, albTex, 0);
      this.accumTex[i] = aTex;
      this.albedoTex[i] = albTex;
      this.accumFbo[i] = aFbo;

      const dTex = this.createColorTex(w, h);
      const dFbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, dFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dTex, 0);
      this.denoiseTex[i] = dTex;
      this.denoiseFbo[i] = dFbo;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.fboW = w;
    this.fboH = h;
    this.frameCount = 0;
  }

  private ensureOffscreenPTFBOs(w: number, h: number): void {
    if (this.ptFboW === w && this.ptFboH === h && this.ptAccumFbo[0] && this.ptOutFbo) return;
    const gl = this.gl;
    for (let i = 0; i < 2; i++) {
      if (this.ptAccumTex[i]) gl.deleteTexture(this.ptAccumTex[i]);
      if (this.ptAlbedoTex[i]) gl.deleteTexture(this.ptAlbedoTex[i]);
      if (this.ptAccumFbo[i]) gl.deleteFramebuffer(this.ptAccumFbo[i]);
      if (this.ptDenoiseTex[i]) gl.deleteTexture(this.ptDenoiseTex[i]);
      if (this.ptDenoiseFbo[i]) gl.deleteFramebuffer(this.ptDenoiseFbo[i]);

      const aTex = this.createColorTex(w, h);
      const albTex = this.createColorTex(w, h);
      const aFbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, aFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aTex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, albTex, 0);
      this.ptAccumTex[i] = aTex;
      this.ptAlbedoTex[i] = albTex;
      this.ptAccumFbo[i] = aFbo;

      const dTex = this.createColorTex(w, h);
      const dFbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, dFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dTex, 0);
      this.ptDenoiseTex[i] = dTex;
      this.ptDenoiseFbo[i] = dFbo;
    }
    if (this.ptOutTex) gl.deleteTexture(this.ptOutTex);
    if (this.ptOutFbo) gl.deleteFramebuffer(this.ptOutFbo);
    this.ptOutTex = this.createColorTex(w, h, true);
    this.ptOutFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ptOutFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.ptOutTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.ptFboW = w;
    this.ptFboH = h;
  }

  private uploadFloatTex(old: WebGLTexture | null, packed: PackedTex): WebGLTexture {
    const gl = this.gl;
    const tex = old ?? gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, packed.width, packed.height, 0, gl.RGBA, gl.FLOAT, packed.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  loadSkyTexture(url: string): void {
    if (this.skyLoaded) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const gl = this.gl;
      const tex = this.skyTex ?? gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.skyTex = tex;
      this.skyLoaded = true;
      this.resetAccumulation();
    };
    img.src = url;
  }

  setScene(mode: SceneMode, objects: SceneObject[]): number {
    this.sceneMode = mode;
    if (mode === 'solar') this.loadSkyTexture('./textures/milkyway_real_2k.jpg');
    const maxTex = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
    const packed = buildPackedScene(objects, Math.min(2048, maxTex));
    this.packed = packed;
    if (mode !== 'sea') {
      this.triTex = this.uploadFloatTex(this.triTex, packed.triTex);
      this.bvhTex = this.uploadFloatTex(this.bvhTex, packed.bvhTex);
      this.matTex = this.uploadFloatTex(this.matTex, packed.matTex);
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.rasterVbo);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, packed.rasterData, this.gl.STATIC_DRAW);
      if (!this.whittedAsync) {
        this.whittedAsync = this.startCompileAsync(quadVertSrc, whittedFragSrc, RT_UNIFORMS);
      }
    } else {
      this.seaHeightDirty = true;
      this.ensureSeaHeightProgram();
      this.ensureSeaProgram();
    }
    this.resetAccumulation();
    return packed.triCount;
  }

  setParams(camera: CameraParams, render: RenderParams, light: LightParams): void {
    this.camera = camera;
    this.renderParams = render;
    this.lightParams = light;
    this.resetAccumulation();
  }

  setInteracting(active: boolean): void {
    if (this.interacting !== active) {
      this.interacting = active;
      this.resetAccumulation();
    }
  }

  setAnimating(active: boolean): void {
    this.animating = active;
    if (!active) this.resetAccumulation();
  }

  setAnimTime(t: number): void {
    this.animTime = t;
    this.resetAccumulation();
  }

  setRenderMode(mode: 'whitted' | 'pathtrace'): void {
    if (this.renderMode !== mode) {
      this.renderMode = mode;
      this.resetAccumulation();
    }
  }

  getRenderMode(): 'whitted' | 'pathtrace' {
    return this.renderMode;
  }

  isUsingRasterPreview(): boolean {
    return this.rasterFallbackActive;
  }

  resetAccumulation(): void {
    this.frameCount = 0;
  }

  getSampleCount(): number {
    return this.frameCount;
  }

  // ============== 后台离屏路径追踪出图（不影响主视口） ==============

  startOffscreenPathTrace(targetSpp = 128): OffscreenPTState {
    const w = Math.max(320, this.canvas.width);
    const h = Math.max(240, this.canvas.height);
    if (this.ptJob?.batchSync) {
      this.gl.deleteSync(this.ptJob.batchSync);
      this.ptJob.batchSync = null;
    }
    this.pollWarmupFences();
    // 仅当 pathtrace 与 atrous 的 GPU 预热栅栏都已真正 SIGNALED 时才直接进入出图计数
    const alreadyReady = Boolean(this.ensurePathProgram() && this.ensureAtrousProgram() && this.pathWarmed && this.atrousWarmed);
    this.ptJob = {
      active: true,
      compiling: !alreadyReady,
      done: false,
      spp: 0,
      targetSpp,
      width: w,
      height: h,
      ping: 0,
      sceneMode: this.sceneMode,
      camera: {
        ...this.camera,
        position: [...this.camera.position] as Vec3,
        target: [...this.camera.target] as Vec3,
      },
      renderParams: { ...this.renderParams },
      lightParams: { ...this.lightParams },
      animTime: this.animTime,
      batchSync: null,
      batchStartedAt: 0,
      batchCount: 0,
      startedAt: performance.now(),
    };
    console.info(`[Lumina PT] startOffscreenPathTrace target=${targetSpp} alreadyReady=${alreadyReady} (pathWarmed=${this.pathWarmed}, atrousWarmed=${this.atrousWarmed})`);
    return this.getOffscreenPTState();
  }

  cancelOffscreenPathTrace(): void {
    if (this.ptJob) {
      if (this.ptJob.batchSync) {
        this.gl.deleteSync(this.ptJob.batchSync);
        this.ptJob.batchSync = null;
      }
      this.ptJob.active = false;
    }
  }

  getOffscreenPTState(): OffscreenPTState {
    if (!this.ptJob) {
      return { active: false, compiling: false, done: false, spp: 0, targetSpp: 128, width: 0, height: 0 };
    }
    return {
      active: this.ptJob.active,
      compiling: this.ptJob.compiling,
      done: this.ptJob.done,
      spp: this.ptJob.spp,
      targetSpp: this.ptJob.targetSpp,
      width: this.ptJob.width,
      height: this.ptJob.height,
    };
  }

  stepOffscreenPathTrace(samplesPerStep = 2): OffscreenPTState {
    const job = this.ptJob;
    if (!job || !job.active || !this.packed) return this.getOffscreenPTState();

    const gl = this.gl;
    this.pollWarmupFences();

    // 严格等待 pathtrace 与 atrous 两者都完成编译且 GPU 1×1 预热栅栏真正 SIGNALED
    const pathProg = this.ensurePathProgram();
    const atrousProg = this.ensureAtrousProgram();
    if (!pathProg || !atrousProg) {
      job.compiling = true;
      return this.getOffscreenPTState();
    }
    if (!this.atrousWarmed) {
      if (!this.atrousWarmSync) this.atrousWarmSync = this.warmupProgram1x1(atrousProg, 'atrous');
      job.compiling = true;
      return this.getOffscreenPTState();
    }
    if (!this.pathWarmed) {
      if (!this.pathWarmSync) {
        this.pathWarmStartedAt = performance.now();
        this.pathWarmSync = this.warmupProgram1x1(pathProg, 'path');
      }
      job.compiling = true;
      return this.getOffscreenPTState();
    }
    job.compiling = false;

    // 逐批 WebGLSync 背压：上一批 GPU 没真正画完就不继续往命令缓冲里塞新样本，杜绝假进度卡死
    if (job.batchSync) {
      if (!this.isSyncSignaled(job.batchSync)) {
        return this.getOffscreenPTState();
      }
      gl.deleteSync(job.batchSync);
      job.batchSync = null;
      if (job.batchCount <= 3 || job.spp >= job.targetSpp) {
        const dt = Math.round(performance.now() - job.batchStartedAt);
        const elapsed = Math.round(performance.now() - job.startedAt);
        console.info(`[Lumina PT] batch #${job.batchCount} GPU done in ${dt} ms (spp=${job.spp}/${job.targetSpp}, elapsed=${elapsed} ms)`);
      }
      if (job.spp >= job.targetSpp) {
        job.active = false;
        job.done = true;
        return this.getOffscreenPTState();
      }
    }
    this.ensureOffscreenPTFBOs(job.width, job.height);

    const basis = computeCameraBasis(
      job.camera.position,
      job.camera.target,
      job.camera.fov,
      job.camera.projection,
      job.camera.orthoHalfHeight
    );
    const aspect = job.width / job.height;
    const halfH = basis.projection === 'orthographic'
      ? basis.orthoHalfHeight
      : Math.tan((basis.fov * Math.PI) / 360);
    const az = (job.lightParams.sunAzimuth * Math.PI) / 180;
    const el = (job.lightParams.sunElevation * Math.PI) / 180;
    const sunDir: Vec3 = [
      Math.cos(el) * Math.sin(az),
      Math.sin(el),
      Math.cos(el) * Math.cos(az),
    ];

    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.quadVao);
    gl.viewport(0, 0, job.width, job.height);
    gl.useProgram(pathProg.prog);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.triTex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.bvhTex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.matTex);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.skyTex);
    gl.uniform1i(pathProg.u['u_prevAccum'], 0);
    gl.uniform1i(pathProg.u['u_triTex'], 1);
    gl.uniform1i(pathProg.u['u_bvhTex'], 2);
    gl.uniform1i(pathProg.u['u_matTex'], 3);
    gl.uniform1i(pathProg.u['u_skyTex'], 4);
    gl.uniform4f(pathProg.u['u_camPos'], basis.pos[0], basis.pos[1], basis.pos[2], halfH);
    gl.uniform4f(pathProg.u['u_camFwd'], basis.forward[0], basis.forward[1], basis.forward[2], aspect);
    gl.uniform4f(pathProg.u['u_camRight'], basis.right[0], basis.right[1], basis.right[2], basis.projection === 'orthographic' ? 1 : 0);
    gl.uniform4f(
      pathProg.u['u_dof'],
      job.renderParams.aperture,
      job.renderParams.focusDist,
      job.renderParams.maxBounces,
      MODE_INT[job.sceneMode]
    );
    gl.uniform4f(pathProg.u['u_env'], job.lightParams.sunIntensity, job.lightParams.envIntensity, job.renderParams.fogDensity, this.skyLoaded ? 1 : 0);
    gl.uniform4f(pathProg.u['u_sunDir'], sunDir[0], sunDir[1], sunDir[2], job.lightParams.areaIntensity);
    gl.uniform4f(pathProg.u['u_texSizes'], this.packed.triCount > 0 ? this.packed.triTex.width : 0, this.packed.bvhNodeCount > 0 ? this.packed.bvhTex.width : 0, this.packed.matTex.width, job.animTime);

    const steps = Math.min(samplesPerStep, job.targetSpp - job.spp);
    for (let s = 0; s < steps; s++) {
      const writeIdx = 1 - job.ping;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.ptAccumFbo[writeIdx]);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.ptAccumTex[job.ping]);
      gl.uniform4f(pathProg.u['u_camUp'], basis.up[0], basis.up[1], basis.up[2], job.spp);
      gl.uniform4f(pathProg.u['u_resolution'], job.width, job.height, 1.0, job.spp > 0 ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      job.ping = writeIdx;
      job.spp++;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    job.batchStartedAt = performance.now();
    job.batchCount++;
    job.batchSync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return this.getOffscreenPTState();
  }

  renderOffscreenPreview(exposure: number, denoiseStrength: number, style?: RenderStyle): string | null {
    const job = this.ptJob;
    if (!job || !job.done || !this.ptOutFbo) return null;
    const gl = this.gl;
    const w = job.width;
    const h = job.height;

    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.quadVao);

    let displayInputTex = this.ptAccumTex[job.ping]!;
    const ap = denoiseStrength > 0.01 ? this.ensureAtrousProgram() : null;
    if (ap && this.ptDenoiseFbo[0] && this.ptDenoiseFbo[1]) {
      gl.useProgram(ap.prog);
      gl.viewport(0, 0, w, h);
      gl.uniform2f(ap.u['u_texelSize'], 1 / w, 1 / h);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.ptAlbedoTex[job.ping]);
      gl.uniform1i(ap.u['u_albedoTex'], 1);

      const steps = [1.0, 2.0, 4.0, 8.0];
      let srcTex = displayInputTex;
      for (let p = 0; p < 4; p++) {
        const dstIdx = p % 2;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.ptDenoiseFbo[dstIdx]);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform1i(ap.u['u_inputTex'], 0);
        gl.uniform4f(ap.u['u_params'], steps[p], denoiseStrength, p, 3);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        srcTex = this.ptDenoiseTex[dstIdx]!;
      }
      displayInputTex = srcTex;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ptOutFbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.displayProg.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, displayInputTex);
    gl.uniform1i(this.displayProg.u['u_accumTex'], 0);
    gl.uniform2f(this.displayProg.u['u_texelSize'], 1 / w, 1 / h);
    const styleId = STYLE_INT[style ?? job.renderParams.style ?? 'realistic'] ?? 0;
    gl.uniform4f(this.displayProg.u['u_post'], exposure, job.renderParams.bloom, 0.24, styleId);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (!this.ptReadCanvas) this.ptReadCanvas = document.createElement('canvas');
    const c = this.ptReadCanvas;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx2d = c.getContext('2d')!;
    const imgData = ctx2d.createImageData(w, h);
    const rowBytes = w * 4;
    for (let y = 0; y < h; y++) {
      const srcOff = (h - 1 - y) * rowBytes;
      const dstOff = y * rowBytes;
      imgData.data.set(pixels.subarray(srcOff, srcOff + rowBytes), dstOff);
    }
    ctx2d.putImageData(imgData, 0, 0);
    return c.toDataURL('image/png');
  }

  pickObject(ndcX: number, ndcY: number): string | null {
    if (!this.packed || !this.camera) return null;
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const basis = computeCameraBasis(
      this.camera.position,
      this.camera.target,
      this.camera.fov,
      this.camera.projection,
      this.camera.orthoHalfHeight
    );
    const halfH = basis.projection === 'orthographic'
      ? basis.orthoHalfHeight
      : Math.tan((basis.fov * Math.PI) / 360);
    const halfW = halfH * aspect;
    const sx = ndcX * halfW;
    const sy = ndcY * halfH;

    let ro: Vec3;
    let rd: Vec3;
    if (basis.projection === 'orthographic') {
      ro = [
        basis.pos[0] + basis.right[0] * sx + basis.up[0] * sy,
        basis.pos[1] + basis.right[1] * sx + basis.up[1] * sy,
        basis.pos[2] + basis.right[2] * sx + basis.up[2] * sy,
      ];
      rd = basis.forward;
    } else {
      ro = basis.pos;
      rd = norm3([
        basis.forward[0] + basis.right[0] * sx + basis.up[0] * sy,
        basis.forward[1] + basis.right[1] * sx + basis.up[1] * sy,
        basis.forward[2] + basis.right[2] * sx + basis.up[2] * sy,
      ]);
    }

    let bestId: string | null = null;
    let bestT = Infinity;
    for (const b of this.packed.objectBounds) {
      const t = intersectRayAABB(ro, rd, b.min, b.max);
      if (t > 0 && t < bestT) {
        bestT = t;
        bestId = b.id;
      }
    }
    return bestId;
  }

  private renderRasterPreview(
    targetW: number,
    targetH: number,
    basis: ReturnType<typeof computeCameraBasis>,
    halfH: number,
    aspect: number,
    sunDir: Vec3
  ): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, targetW, targetH);
    const bg = this.sceneMode === 'solar'
      ? [0.02, 0.025, 0.045]
      : (this.sceneMode === 'sculpture' ? [0.76, 0.77, 0.80] : [0.16, 0.15, 0.14]);
    gl.clearColor(bg[0], bg[1], bg[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);

    if (this.packed && this.packed.rasterVertCount > 0) {
      gl.useProgram(this.rasterProg.prog);
      gl.bindVertexArray(this.rasterVao);
      gl.uniform4f(this.rasterProg.u['u_camPos'], basis.pos[0], basis.pos[1], basis.pos[2], halfH);
      gl.uniform4f(this.rasterProg.u['u_camFwd'], basis.forward[0], basis.forward[1], basis.forward[2], aspect);
      gl.uniform4f(this.rasterProg.u['u_camRight'], basis.right[0], basis.right[1], basis.right[2], basis.projection === 'orthographic' ? 1 : 0);
      gl.uniform4f(this.rasterProg.u['u_camUp'], basis.up[0], basis.up[1], basis.up[2], 0);
      gl.uniform4f(this.rasterProg.u['u_sunDir'], sunDir[0], sunDir[1], sunDir[2], this.lightParams.areaIntensity);
      gl.uniform4f(this.rasterProg.u['u_env'], this.lightParams.sunIntensity, this.lightParams.envIntensity, MODE_INT[this.sceneMode], this.renderParams.exposure);
      gl.drawArrays(gl.TRIANGLES, 0, this.packed.rasterVertCount);
    }

    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.quadVao);
  }

  renderFrame(): boolean {
    if (!this.packed || !this.camera || !this.renderParams || !this.lightParams) return false;
    const gl = this.gl;

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const cssW = Math.max(1, this.canvas.clientWidth);
    const cssH = Math.max(1, this.canvas.clientHeight);
    const targetCanvasW = Math.round(cssW * dpr);
    const targetCanvasH = Math.round(cssH * dpr);
    if (this.canvas.width !== targetCanvasW || this.canvas.height !== targetCanvasH) {
      this.canvas.width = targetCanvasW;
      this.canvas.height = targetCanvasH;
      this.frameCount = 0;
    }

    const isPathTrace = this.renderMode === 'pathtrace' && this.sceneMode !== 'sea';
    const scale = (!isPathTrace && this.renderParams.dynamicScale && (this.interacting || this.animating)) ? 0.65 : 1.0;
    const renderW = Math.max(160, Math.round(targetCanvasW * scale));
    const renderH = Math.max(120, Math.round(targetCanvasH * scale));
    this.ensureAccumFBOs(renderW, renderH);

    const basis = computeCameraBasis(
      this.camera.position,
      this.camera.target,
      this.camera.fov,
      this.camera.projection,
      this.camera.orthoHalfHeight
    );
    const aspect = renderW / renderH;
    const halfH = basis.projection === 'orthographic'
      ? basis.orthoHalfHeight
      : Math.tan((basis.fov * Math.PI) / 360);

    const az = (this.lightParams.sunAzimuth * Math.PI) / 180;
    const el = (this.lightParams.sunElevation * Math.PI) / 180;
    const sunDir: Vec3 = [
      Math.cos(el) * Math.sin(az),
      Math.sin(el),
      this.sceneMode === 'sea' ? -Math.cos(el) * Math.cos(az) : Math.cos(el) * Math.cos(az),
    ];

    let activeProg: ProgInfo | null = null;
    if (this.sceneMode === 'sea') {
      const hReady = this.ensureSeaHeightBaked();
      activeProg = hReady ? this.ensureSeaProgram() : null;
    } else if (isPathTrace) {
      activeProg = this.ensurePathProgram();
      this.ensureAtrousProgram();
    } else {
      activeProg = this.ensureWhittedProgram();
    }

    if (!activeProg) {
      this.rasterFallbackActive = true;
      if (this.sceneMode !== 'sea') {
        this.renderRasterPreview(targetCanvasW, targetCanvasH, basis, halfH, aspect, sunDir);
      }
      return true;
    }

    if (this.rasterFallbackActive) {
      this.rasterFallbackActive = false;
      this.frameCount = 0;
    }

    const sampleCap = (this.sceneMode === 'sea') ? 16 : (isPathTrace ? this.maxAccumSamples : 8);
    if (this.frameCount >= sampleCap && !this.interacting && !this.animating) {
      return false;
    }

    const writeIdx = 1 - this.ping;
    const readTex = this.accumTex[this.ping]!;
    const writeFbo = this.accumFbo[writeIdx]!;

    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.quadVao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, writeFbo);
    gl.viewport(0, 0, renderW, renderH);

    if (this.sceneMode === 'sea') {
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      gl.useProgram(activeProg.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, readTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.seaHeightTex);
      gl.uniform1i(activeProg.u['u_prevAccum'], 0);
      gl.uniform1i(activeProg.u['u_heightTex'], 1);
      gl.uniform4f(activeProg.u['u_camPos'], basis.pos[0], basis.pos[1], basis.pos[2], basis.projection === 'orthographic' ? 1 : 0);
      gl.uniform4f(activeProg.u['u_camFwd'], basis.forward[0], basis.forward[1], basis.forward[2], halfH);
      gl.uniform4f(activeProg.u['u_camRight'], basis.right[0], basis.right[1], basis.right[2], aspect);
      gl.uniform4f(activeProg.u['u_camUp'], basis.up[0], basis.up[1], basis.up[2], this.frameCount);
      gl.uniform4f(activeProg.u['u_env'], this.lightParams.sunIntensity, this.lightParams.envIntensity, this.renderParams.fogDensity, 0);
      gl.uniform4f(activeProg.u['u_sunDir'], sunDir[0], sunDir[1], sunDir[2], this.lightParams.areaIntensity);
      gl.uniform4f(activeProg.u['u_texSizes'], 0, 0, 0, this.animTime);
      gl.uniform2f(activeProg.u['u_resolution'], renderW, renderH);
      gl.uniform4fv(activeProg.u['u_seaMountains[0]'], this.packed.seaMountains);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      gl.drawBuffers(isPathTrace ? [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0]);
      gl.useProgram(activeProg.prog);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, readTex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.triTex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.bvhTex);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.matTex);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.skyTex);

      gl.uniform1i(activeProg.u['u_prevAccum'], 0);
      gl.uniform1i(activeProg.u['u_triTex'], 1);
      gl.uniform1i(activeProg.u['u_bvhTex'], 2);
      gl.uniform1i(activeProg.u['u_matTex'], 3);
      gl.uniform1i(activeProg.u['u_skyTex'], 4);

      const isInteractive = this.interacting || this.animating;
      const isOrthoNum = basis.projection === 'orthographic' ? 1 : 0;
      const ssaaAccum = (!isInteractive && this.frameCount > 0) ? 1.0 : 0.0;

      gl.uniform4f(activeProg.u['u_camPos'], basis.pos[0], basis.pos[1], basis.pos[2], halfH);
      gl.uniform4f(activeProg.u['u_camFwd'], basis.forward[0], basis.forward[1], basis.forward[2], aspect);
      gl.uniform4f(activeProg.u['u_camRight'], basis.right[0], basis.right[1], basis.right[2], isOrthoNum);
      gl.uniform4f(activeProg.u['u_camUp'], basis.up[0], basis.up[1], basis.up[2], this.frameCount);

      gl.uniform4f(
        activeProg.u['u_dof'],
        isPathTrace ? this.renderParams.aperture : 0,
        this.renderParams.focusDist,
        this.renderParams.maxBounces,
        MODE_INT[this.sceneMode]
      );
      gl.uniform4f(activeProg.u['u_env'], this.lightParams.sunIntensity, this.lightParams.envIntensity, this.renderParams.fogDensity, this.skyLoaded ? 1 : 0);
      gl.uniform4f(activeProg.u['u_sunDir'], sunDir[0], sunDir[1], sunDir[2], this.lightParams.areaIntensity);
      gl.uniform4f(activeProg.u['u_texSizes'], this.packed.triCount > 0 ? this.packed.triTex.width : 0, this.packed.bvhNodeCount > 0 ? this.packed.bvhTex.width : 0, this.packed.matTex.width, this.animTime);
      gl.uniform4f(activeProg.u['u_resolution'], renderW, renderH, isPathTrace ? 1.0 : 0.0, ssaaAccum);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    let displayInputTex = this.accumTex[writeIdx]!;
    const denoiseStr = isPathTrace
      ? Math.max(0.45, Math.min(0.96, 1.0 - this.frameCount / 190.0))
      : 0.0;
    const ap = denoiseStr > 0.015 ? this.ensureAtrousProgram() : null;
    if (ap && this.denoiseFbo[0] && this.denoiseFbo[1]) {
      gl.useProgram(ap.prog);
      gl.viewport(0, 0, renderW, renderH);
      gl.uniform2f(ap.u['u_texelSize'], 1 / renderW, 1 / renderH);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.albedoTex[writeIdx]);
      gl.uniform1i(ap.u['u_albedoTex'], 1);

      const steps = [1.0, 2.0, 4.0, 8.0];
      let srcTex = displayInputTex;
      for (let p = 0; p < 4; p++) {
        const dstIdx = p % 2;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.denoiseFbo[dstIdx]);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform1i(ap.u['u_inputTex'], 0);
        gl.uniform4f(ap.u['u_params'], steps[p], denoiseStr, p, 3);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        srcTex = this.denoiseTex[dstIdx]!;
      }
      displayInputTex = srcTex;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, targetCanvasW, targetCanvasH);
    gl.useProgram(this.displayProg.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, displayInputTex);
    gl.uniform1i(this.displayProg.u['u_accumTex'], 0);
    gl.uniform2f(this.displayProg.u['u_texelSize'], 1 / renderW, 1 / renderH);
    const styleId = STYLE_INT[this.renderParams.style ?? 'realistic'] ?? 0;
    gl.uniform4f(this.displayProg.u['u_post'], this.renderParams.exposure, this.renderParams.bloom, 0.24, styleId);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    this.ping = writeIdx;
    this.frameCount++;
    return true;
  }

  getObjectBounds(id: string): { center: Vec3; radius: number } | null {
    if (!this.packed) return null;
    const b = this.packed.objectBounds.find((x) => x.id === id);
    if (!b) return null;
    const center: Vec3 = [
      (b.min[0] + b.max[0]) * 0.5,
      (b.min[1] + b.max[1]) * 0.5,
      (b.min[2] + b.max[2]) * 0.5,
    ];
    const dx = b.max[0] - b.min[0];
    const dy = b.max[1] - b.min[1];
    const dz = b.max[2] - b.min[2];
    const radius = Math.max(0.25, Math.hypot(dx, dy, dz) * 0.5);
    return { center, radius };
  }

  exportPNG(): string {
    return this.canvas.toDataURL('image/png');
  }

  getCameraDistance(): number {
    const d = sub3(this.camera.position, this.camera.target);
    return Math.hypot(d[0], d[1], d[2]);
  }
}
