import { calculateDpr, calculatePointBudget, mix, smooth } from './ambient-math';

type Point = readonly [number, number];
type UniformName = 'size' | 'pointer' | 't' | 'seed' | 'dpr' | 'color';

interface GpuRenderer {
  gl: WebGLRenderingContext;
  uniforms: Record<UniformName, WebGLUniformLocation | null>;
  buffer: WebGLBuffer;
  count: number;
}

const TAU = Math.PI * 2;
const PALETTE = [
  [83, 171, 240],
  [177, 119, 246],
  [237, 91, 111],
  [72, 199, 205],
  [111, 137, 247],
  [220, 109, 184],
] as const;
// Distribute the same point budget organically so contour bands do not read as a grid.
function jitter(column: number, row: number, salt: number): number {
  const noise = Math.sin(column * 12.9898 + row * 78.233 + salt) * 43758.5453;
  return (noise - Math.floor(noise) - .5) * .72;
}

const COLOR_PERIOD_SECONDS = 6.5;

export class AmbientEngine {
  private canvas: HTMLCanvasElement;
  private gpu: GpuRenderer | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private readonly groups: Point[][] = Array.from({ length: 24 }, () => []);
  private points: Point[] = [];
  private width = 1;
  private height = 1;
  private dpr = 1;
  private geometryKey = '';
  private elapsed = 0;
  private previous = 0;
  private frameId = 0;
  private lastDraw = 0;
  private quality = 1;
  private slowFrames = 0;
  private fastFrames = 0;
  private lastAdaptation = 0;
  private lastColorUpdate = -1;
  private enabled = true;
  private visible = true;
  private readonly seed = Math.random() * TAU;
  private readonly pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
  private scrollOffset = 0;
  private scrollTarget = 0;
  private rendererChange: (available: boolean) => void;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(canvas: HTMLCanvasElement, rendererChange: (available: boolean) => void = () => {}) {
    this.canvas = canvas;
    this.rendererChange = rendererChange;
    try {
      this.gpu = this.createGpuRenderer();
    } catch {
      this.gpu = null;
    }
    if (!this.gpu) this.useCanvasFallback();
    this.rendererChange(Boolean(this.gpu || this.context));
  }

  bind(): void {
    let resizeTimer = 0;
    window.addEventListener(
      'resize',
      () => {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => this.resize(), 100);
      },
      { passive: true },
    );
    window.addEventListener(
      'pointermove',
      (event) => {
        if (!this.enabled || event.pointerType === 'touch') return;
        this.pointer.targetX = event.clientX / this.width - 0.5;
        this.pointer.targetY = event.clientY / this.height - 0.5;
      },
      { passive: true },
    );
    window.addEventListener('pointerleave', () => {
      this.pointer.targetX = 0;
      this.pointer.targetY = 0;
    });
    const updateScroll = (): void => {
      // Scale by the viewport so a swipe also nudges the waves on touchscreens.
      this.scrollTarget = Math.min(1_250, Math.max(0, window.scrollY)) * .095;
    };
    window.addEventListener('scroll', updateScroll, { passive: true });
    updateScroll();
    this.resize();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) this.start();
    else this.stop();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible) this.start();
    else this.stop();
  }

  start(): void {
    if (this.frameId || !this.enabled || !this.visible || (!this.gpu && !this.context)) return;
    this.previous = 0;
    this.lastDraw = 0;
    this.slowFrames = 0;
    this.fastFrames = 0;
    this.frameId = window.requestAnimationFrame((now) => this.frame(now));
  }

  stop(): void {
    if (this.frameId) window.cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.previous = 0;
  }

  resize(): void {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const gpu = Boolean(this.gpu);
    const dpr = calculateDpr(width, height, window.devicePixelRatio, gpu, this.quality);
    const key = `${width}:${height}:${dpr}:${gpu}:${this.quality}`;
    if (key === this.geometryKey) return;
    this.geometryKey = key;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
    if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
    const budget = calculatePointBudget(width, gpu, this.quality);
    const step = Math.max(width < 600 ? 5.5 : 7, Math.sqrt((width * height) / budget));
    this.points = [];
    const columns = Math.max(0, Math.ceil((width - step / 2) / step));
    const rows = Math.max(0, Math.ceil((height - step / 2) / step));

    if (this.gpu) {
      const { gl, buffer } = this.gpu;
      const vertices = new Float32Array(columns * rows * 2);
      let index = 0;
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          vertices[index++] = (column + .5 + jitter(column, row, 11.8)) * step;
          vertices[index++] = (row + .5 + jitter(column, row, 52.1)) * step;
        }
      }
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
      this.gpu.count = vertices.length / 2;
    } else {
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          this.points.push([
            (column + .5 + jitter(column, row, 11.8)) * step,
            (row + .5 + jitter(column, row, 52.1)) * step,
          ]);
        }
      }
      this.context?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.paint(this.elapsed);
  }

  private useCanvasFallback(): void {
    this.geometryKey = '';
    const replacement = this.canvas.cloneNode(false) as HTMLCanvasElement;
    this.canvas.replaceWith(replacement);
    this.canvas = replacement;
    try {
      this.context = replacement.getContext('2d', { alpha: true });
    } catch {
      this.context = null;
    }
  }

  private createGpuRenderer(): GpuRenderer | null {
    const gl = this.canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
    });
    if (!gl) return null;

    const vertex = `
      precision highp float;
      attribute vec2 a_point;
      uniform vec2 u_size,u_pointer;
      uniform float u_t,u_seed,u_dpr;
      varying float v_power;
      float ridge(float n,float spread){float q=n/spread;return exp(-q*q);}
      void main(){
        vec2 p=a_point+u_pointer;float x=p.x,y=p.y;
        float u=x+98.0*sin(y*.008+u_t*.17+u_seed)+46.0*cos((x+y)*.005-u_t*.13);
        float v=y+78.0*cos(x*.007-u_t*.15)+53.0*sin((x-y)*.005+u_t*.14+u_seed);
        float n=sin(u*.0105+v*.0035+u_t*.28)+.66*sin(v*.013-u*.0038-u_t*.23)+.28*cos(u*.019+v*.008+u_t*.12);
        float w=min(1.0,(ridge(n-.10,.24)*.94+ridge(n+.91,.18)*.58+ridge(n-.54,.11)*.14)*(.78+.22*cos(x*.003-y*.004+u_t*.20)));
        float k=clamp(w,0.0,1.0);
        v_power=k;
        gl_Position=vec4(a_point.x/u_size.x*2.0-1.0,1.0-a_point.y/u_size.y*2.0,0.0,1.0);
        gl_PointSize=max(2.0,(1.15+3.3*k)*u_dpr);
      }`;
    const fragment =
      'precision mediump float;uniform vec3 u_color;varying float v_power;void main(){float r=length(gl_PointCoord-.5);float edge=1.0-smoothstep(.24,.5,r);gl_FragColor=vec4(u_color,edge*(.055+.67*v_power));}';
    const compile = (type: number, source: string): WebGLShader | null => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };
    const vertexShader = compile(gl.VERTEX_SHADER, vertex);
    const fragmentShader = compile(gl.FRAGMENT_SHADER, fragment);
    if (!vertexShader || !fragmentShader) {
      if (vertexShader) gl.deleteShader(vertexShader);
      if (fragmentShader) gl.deleteShader(fragmentShader);
      return null;
    }
    const program = gl.createProgram();
    // WebGL can return null when allocation fails, despite the DOM type declaration.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!program) {
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
      return null;
    }
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    // Keep the fallback available when the graphics driver cannot allocate a buffer.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!buffer) {
      gl.deleteProgram(program);
      return null;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const position = gl.getAttribLocation(program, 'a_point');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const names: readonly UniformName[] = [
      'size',
      'pointer',
      't',
      'seed',
      'dpr',
      'color',
    ];
    const uniforms = Object.fromEntries(
      names.map((name) => [name, gl.getUniformLocation(program, `u_${name}`)]),
    ) as Record<UniformName, WebGLUniformLocation | null>;
    gl.clearColor(0, 0, 0, 0);
    gl.disable(gl.DEPTH_TEST);
    this.canvas.addEventListener('webglcontextlost', (event) => this.handleContextLoss(event), {
      once: true,
    });
    return { gl, uniforms, buffer, count: 0 };
  }

  private handleContextLoss(event: Event): void {
    event.preventDefault();
    this.stop();
    this.gpu = null;
    this.useCanvasFallback();
    this.rendererChange(Boolean(this.context));
    this.resize();
    this.start();
  }

  private colorAt(time: number): number[] {
    const slot = Math.floor(time / COLOR_PERIOD_SECONDS);
    const blend = smooth((time % COLOR_PERIOD_SECONDS) / COLOR_PERIOD_SECONDS);
    const from = PALETTE[slot % PALETTE.length] ?? PALETTE[0];
    const to = PALETTE[(slot + 1) % PALETTE.length] ?? PALETTE[1];
    const color = from.map((value, index) => mix(value, to[index] ?? value, blend));
    if (time - this.lastColorUpdate > 0.12 || time < this.lastColorUpdate) {
      this.lastColorUpdate = time;
      document.documentElement.style.setProperty('--tone', color.map(Math.round).join(','));
      document.documentElement.style.setProperty(
        '--accent',
        `rgb(${color.map((value) => Math.round(mix(value, 255, 0.36))).join(',')})`,
      );
    }
    return color;
  }

  private contour(x: number, y: number, time: number): number {
    const u =
      x + 98 * Math.sin(y * 0.008 + time * 0.17 + this.seed) + 46 * Math.cos((x + y) * 0.005 - time * 0.13);
    const v =
      y + 78 * Math.cos(x * 0.007 - time * 0.15) + 53 * Math.sin((x - y) * 0.005 + time * 0.14 + this.seed);
    return (
      Math.sin(u * 0.0105 + v * 0.0035 + time * 0.28) +
      0.66 * Math.sin(v * 0.013 - u * 0.0038 - time * 0.23) +
      0.28 * Math.cos(u * 0.019 + v * 0.008 + time * 0.12)
    );
  }

  private paint(time: number): void {
    if (!this.gpu && !this.context) return;
    const color = this.colorAt(time);
    const amplitude = this.reducedMotion.matches ? .42 : 1;
    const offsetX = this.pointer.x * 104 * amplitude;
    const offsetY = (this.pointer.y * 72 + this.scrollOffset) * amplitude;

    if (this.gpu) {
      const { gl, uniforms, count } = this.gpu;
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(uniforms.size, this.width, this.height);
      gl.uniform2f(uniforms.pointer, offsetX, offsetY);
      gl.uniform1f(uniforms.t, time);
      gl.uniform1f(uniforms.seed, this.seed);
      gl.uniform1f(uniforms.dpr, this.dpr);
      gl.uniform3f(uniforms.color, (color[0] ?? 0) / 255, (color[1] ?? 0) / 255, (color[2] ?? 0) / 255);
      gl.drawArrays(gl.POINTS, 0, count);
      return;
    }

    const context = this.context;
    if (!context) return;
    context.clearRect(0, 0, this.width, this.height);
    for (const group of this.groups) group.length = 0;
    for (const point of this.points) {
      const x = point[0] + offsetX;
      const y = point[1] + offsetY;
      const contour = this.contour(x, y, time);
      const wave = Math.min(
        1,
        (Math.exp(-Math.pow((contour - 0.1) / 0.24, 2)) * 0.94 +
          Math.exp(-Math.pow((contour + 0.91) / 0.18, 2)) * 0.58 +
          Math.exp(-Math.pow((contour - 0.54) / 0.11, 2)) * 0.14) *
          (0.78 + 0.22 * Math.cos(x * 0.003 - y * 0.004 + time * 0.2)),
      );
      const group = this.groups[Math.min(23, Math.floor(wave * 24))];
      group?.push(point);
    }
    const tone = color.map(Math.round).join(',');
    this.groups.forEach((group, index) => {
      if (group.length === 0) return;
      const strength = index / 23;
      const radius = 0.48 + 1.6 * strength;
      context.fillStyle = `rgba(${tone},${0.045 + 0.65 * strength})`;
      context.beginPath();
      for (const [x, y] of group) {
        context.moveTo(x + radius, y);
        context.arc(x, y, radius, 0, TAU);
      }
      context.fill();
    });
  }

  private frame(now: number): void {
    this.frameId = 0;
    if (!this.enabled || !this.visible || (!this.gpu && !this.context)) return;
    if (!this.previous) this.previous = now;
    const delta = Math.min((now - this.previous) / 1_000, 0.1);
    this.elapsed += delta * (this.reducedMotion.matches ? .68 : 1.2);
    this.previous = now;
    this.pointer.x += (this.pointer.targetX - this.pointer.x) * (1 - Math.exp(-delta * 5));
    this.pointer.y += (this.pointer.targetY - this.pointer.y) * (1 - Math.exp(-delta * 5));
    this.scrollOffset += (this.scrollTarget - this.scrollOffset) * (1 - Math.exp(-delta * 6));
    const interval = 1_000 / (this.reducedMotion.matches || (!this.gpu && this.quality < 0.65) ? 30 : 60);
    const sinceDraw = now - this.lastDraw;
    if (!this.lastDraw || sinceDraw >= interval - 0.8) {
      this.lastDraw =
        !this.lastDraw || sinceDraw > interval * 2 ? now : now - Math.max(0, sinceDraw - interval);
      const began = performance.now();
      this.paint(this.elapsed);
      this.adaptQuality(now, delta, performance.now() - began, interval);
    }
    this.frameId = window.requestAnimationFrame((time) => this.frame(time));
  }

  private adaptQuality(now: number, delta: number, cost: number, interval: number): void {
    const slow = cost > Math.min(14, interval * 0.65) || delta > Math.max(0.025, (interval / 1_000) * 1.35);
    this.slowFrames = slow ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    this.fastFrames =
      !slow && delta > 0 && delta < Math.max(0.02, (interval / 1_000) * 1.15) && cost < 6
        ? this.fastFrames + 1
        : 0;
    let nextQuality = this.quality;
    if (now - this.lastAdaptation > 3_500 && this.slowFrames > 24 && this.quality > 0.46)
      nextQuality = Math.max(0.46, this.quality * 0.8);
    else if (now - this.lastAdaptation > 14_000 && this.fastFrames > 240 && this.quality < 1)
      nextQuality = Math.min(1, this.quality * 1.15);
    if (nextQuality === this.quality) return;
    this.quality = nextQuality;
    this.slowFrames = 0;
    this.fastFrames = 0;
    this.lastAdaptation = now;
    document.body.classList.toggle('motion-lite', this.quality < 0.85);
    this.resize();
  }
}
