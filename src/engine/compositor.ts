/** WebGL2 compositor: layers are graded into a buffer, then blended down. */
import { curveTable, wheelRgb } from '../core/scene.ts';
import { lutBytes } from '../core/lut.ts';
import type { FaceBox } from '../core/faces.ts';
import type { BlendMode, ChromaKey, Clip, ColorSettings, Lut } from '../core/types.ts';
import { TRANSITIONS } from '../core/design.ts';
import { COMPOSITE_FS, COPY_FS, FULL_VS, LAYER_FS, QUAD_VS, TRANSITION_FS } from './shaders.ts';

export interface DrawLayer {
  source: TexImageSource;
  /** Stable key for sources that never change, so they upload once. */
  cacheKey?: string;
  sourceWidth: number;
  sourceHeight: number;
  /** Centre and size in project pixels. */
  cx: number;
  cy: number;
  width: number;
  height: number;
  /** Radians. */
  rotation: number;
  opacity: number;
  flipH: boolean;
  flipV: boolean;
  crop: Clip['crop'];
  wipe: number;
  color: ColorSettings;
  chroma?: ChromaKey;
  /** Pixelated, at most MAX_FACES. */
  faces: FaceBox[];
  lut?: Lut;
}

const BLENDS: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'add', 'darken', 'lighten', 'difference', 'softlight'];
const IDENTITY = JSON.stringify([{ x: 0, y: 0 }, { x: 1, y: 1 }]);

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
}

export function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(hex);
  return m ? [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255] : [0, 0, 0];
}

export class Compositor {
  private gl: WebGL2RenderingContext;
  private programs: Record<'layer' | 'composite' | 'transition' | 'copy', { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }>;
  private targets: Target[] = [];
  private width = 0;
  private height = 0;
  private sourceTex: WebGLTexture;
  private curvesTex: WebGLTexture;
  private lutTex = new Map<string, WebGLTexture>();
  private still = new Map<string, WebGLTexture>();
  private base = 0;
  /** Project pixels per frame, independent of the canvas resolution. */
  private projectWidth = 1;
  private projectHeight = 1;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('This browser has no WebGL2, which Bumva needs for the picture.');
    this.gl = gl;
    const compile = (vs: string, fs: string) => {
      const p = gl.createProgram()!;
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(s)}`);
        gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'a');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Program: ${gl.getProgramInfoLog(p)}`);
      return { p, u: new Map<string, WebGLUniformLocation | null>() };
    };
    this.programs = {
      layer: compile(QUAD_VS, LAYER_FS), composite: compile(FULL_VS, COMPOSITE_FS),
      transition: compile(FULL_VS, TRANSITION_FS), copy: compile(FULL_VS, COPY_FS),
    };
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.sourceTex = this.texture();
    this.curvesTex = this.texture();
  }

  private texture(target: number = WebGL2RenderingContext.TEXTURE_2D): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(target, tex);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (target === gl.TEXTURE_3D) gl.texParameteri(target, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    return tex;
  }

  /** Canvas pixel size and the project frame it stands for. */
  resize(width: number, height: number, projectWidth: number, projectHeight: number): void {
    this.projectWidth = projectWidth;
    this.projectHeight = projectHeight;
    if (width === this.width && height === this.height) return;
    const gl = this.gl;
    this.width = this.canvas.width = width;
    this.height = this.canvas.height = height;
    for (const t of this.targets) {
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.tex);
    }
    // 0 and 1: ping-pong base. 2: layer. 3 and 4: transition sides.
    this.targets = Array.from({ length: 5 }, () => {
      const tex = this.texture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { fbo, tex };
    });
  }

  private use(name: keyof Compositor['programs']) {
    const prog = this.programs[name];
    this.gl.useProgram(prog.p);
    return (uniform: string) => {
      if (!prog.u.has(uniform)) prog.u.set(uniform, this.gl.getUniformLocation(prog.p, uniform));
      return prog.u.get(uniform)!;
    };
  }

  private bind(unit: number, tex: WebGLTexture, target: number = WebGL2RenderingContext.TEXTURE_2D): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(target, tex);
  }

  private into(index: number | null, clear = true): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, index === null ? null : this.targets[index]!.fbo);
    gl.viewport(0, 0, this.width, this.height);
    if (clear) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  begin(background: string): void {
    this.base = 0;
    this.into(0, false);
    const [r, g, b] = hexRgb(background);
    this.gl.clearColor(r, g, b, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  private upload(layer: DrawLayer): WebGLTexture {
    const gl = this.gl;
    if (layer.cacheKey) {
      const hit = this.still.get(layer.cacheKey);
      if (hit) {
        this.still.delete(layer.cacheKey);
        this.still.set(layer.cacheKey, hit);
        return hit;
      }
    }
    const tex = layer.cacheKey ? this.texture() : this.sourceTex;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.source);
    if (layer.cacheKey) {
      this.still.set(layer.cacheKey, tex);
      while (this.still.size > 48) {
        const [key, old] = this.still.entries().next().value!;
        gl.deleteTexture(old);
        this.still.delete(key);
      }
    }
    return tex;
  }

  private lut(lut: Lut): WebGLTexture {
    let tex = this.lutTex.get(lut.id);
    if (!tex) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE2);
      tex = this.texture(gl.TEXTURE_3D);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, lut.size, lut.size, lut.size, 0, gl.RGB, gl.UNSIGNED_BYTE, lutBytes(lut.data));
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      this.lutTex.set(lut.id, tex);
    }
    return tex;
  }

  private drawInto(target: number, layer: DrawLayer): void {
    const gl = this.gl;
    const tex = this.upload(layer);
    this.into(target);
    const u = this.use('layer');
    // Unit quad -> rotated rectangle in project pixels -> clip space (y up).
    const cos = Math.cos(layer.rotation);
    const sin = Math.sin(layer.rotation);
    const { width: w, height: h, cx, cy } = layer;
    const sx = 2 / this.projectWidth;
    const sy = -2 / this.projectHeight;
    const ox = cx - (cos * w - sin * h) / 2;
    const oy = cy - (sin * w + cos * h) / 2;
    gl.uniformMatrix3fv(u('uMatrix'), false, [cos * w * sx, sin * w * sy, 0, -sin * h * sx, cos * h * sy, 0, ox * sx - 1, oy * sy + 1, 1]);

    const c = layer.color;
    this.bind(0, tex);
    gl.uniform1i(u('uTex'), 0);
    const useCurves = Object.values(c.curves).some((pts) => JSON.stringify(pts) !== IDENTITY);
    this.bind(1, this.curvesTex);
    if (useCurves) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveTable(c.curves));
    gl.uniform1i(u('uCurves'), 1);
    gl.uniform1i(u('uUseCurves'), useCurves ? 1 : 0);
    gl.uniform1i(u('uLut'), 2);
    if (layer.lut) {
      this.bind(2, this.lut(layer.lut), gl.TEXTURE_3D);
      gl.uniform1f(u('uLutSize'), layer.lut.size);
    }
    gl.uniform1i(u('uUseLut'), layer.lut ? 1 : 0);
    gl.uniform4f(u('uCrop'), layer.crop.left, layer.crop.top, layer.crop.right, layer.crop.bottom);
    gl.uniform2f(u('uFlip'), layer.flipH ? 1 : 0, layer.flipV ? 1 : 0);
    gl.uniform2f(u('uTexel'), 1 / Math.max(1, layer.sourceWidth), 1 / Math.max(1, layer.sourceHeight));
    gl.uniform1f(u('uOpacity'), layer.opacity);
    gl.uniform1f(u('uWipe'), layer.wipe);
    for (const [name, value] of [['uExposure', c.exposure], ['uContrast', c.contrast], ['uSaturation', c.saturation], ['uTemperature', c.temperature], ['uTint', c.tint], ['uHighlights', c.highlights], ['uShadows', c.shadows], ['uVignette', c.vignette], ['uBlur', c.blur], ['uSharpen', c.sharpen]] as const) {
      gl.uniform1f(u(name), value);
    }
    gl.uniform3fv(u('uLift'), wheelRgb(c.lift));
    gl.uniform3fv(u('uGamma'), wheelRgb(c.gamma));
    gl.uniform3fv(u('uGain'), wheelRgb(c.gain));
    gl.uniform1i(u('uFaceCount'), layer.faces.length);
    // Centre and radius of an ellipse with room for hair, chin and ears.
    if (layer.faces.length) gl.uniform4fv(u('uFaces'), layer.faces.flatMap(([x, y, width, height]) => [x + width / 2, y + height / 2, width * 0.7, height * 0.7]));
    gl.uniform1i(u('uUseKey'), layer.chroma ? 1 : 0);
    if (layer.chroma) {
      gl.uniform3fv(u('uKeyColor'), hexRgb(layer.chroma.color));
      gl.uniform3f(u('uKey'), layer.chroma.similarity, layer.chroma.smoothness, layer.chroma.spill);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private composite(layerTarget: number, mode: BlendMode): void {
    const gl = this.gl;
    const next = this.base ^ 1;
    this.into(next);
    const u = this.use('composite');
    this.bind(0, this.targets[this.base]!.tex);
    this.bind(1, this.targets[layerTarget]!.tex);
    gl.uniform1i(u('uBase'), 0);
    gl.uniform1i(u('uLayer'), 1);
    gl.uniform1i(u('uMode'), Math.max(0, BLENDS.indexOf(mode)));
    gl.uniformMatrix3fv(u('uMatrix'), false, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.base = next;
  }

  draw(layer: DrawLayer, mode: BlendMode): void {
    this.drawInto(2, layer);
    this.composite(2, mode);
  }

  transition(from: DrawLayer | null, to: DrawLayer | null, type: string, progress: number, mode: BlendMode): void {
    const gl = this.gl;
    if (from) this.drawInto(3, from);
    else this.into(3);
    if (to) this.drawInto(4, to);
    else this.into(4);
    this.into(2);
    const u = this.use('transition');
    this.bind(0, this.targets[3]!.tex);
    this.bind(1, this.targets[4]!.tex);
    gl.uniform1i(u('uFrom'), 0);
    gl.uniform1i(u('uTo'), 1);
    gl.uniform1f(u('uP'), progress);
    gl.uniform1f(u('uAspect'), this.projectWidth / this.projectHeight);
    gl.uniform1i(u('uType'), Math.max(0, TRANSITIONS.indexOf(type as (typeof TRANSITIONS)[number])));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.composite(2, mode);
  }

  /** Put the finished frame on the canvas. */
  present(): void {
    this.into(null);
    const u = this.use('copy');
    this.bind(0, this.targets[this.base]!.tex);
    this.gl.uniform1i(u('uTex'), 0);
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
  }
}
