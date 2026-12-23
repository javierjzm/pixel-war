import { COUNTRY_CODES } from "../../../shared/countries.ts";
import { FLAG_SIZE, FLAGS_PER_ROW } from "../../../shared/flagAtlas.ts";
import { COLS, ROWS } from "../../../shared/grid.ts";
import atlasUrl from "./assets/flags.webp";

/** Two bytes per block of size x size tiles: flag index (0 = unpainted) and opacity (0 = sea). */
export type Level = { size: number; cols: number; rows: number; data: Uint8Array };
export type Frame = { level: Level; scale: number; x: number; y: number; ratio: number };

const VERTEX = `#version 300 es
void main() {
  // One triangle that covers the whole screen.
  gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2D uTiles;
uniform sampler2D uLand;
uniform sampler2DArray uFlags;
uniform vec2 uWorld;
uniform vec2 uOffset;
uniform float uScale;
uniform float uSize;
uniform float uHeight;
uniform float uRatio;
out vec4 color;

const vec3 LAND = vec3(0.110, 0.184, 0.247);
const vec3 UNPAINTED = vec3(0.251, 0.337, 0.427);

void main() {
  vec2 world = (vec2(gl_FragCoord.x, uHeight - gl_FragCoord.y) - uOffset) / uScale;
  if (any(lessThan(world, vec2(0.0))) || any(greaterThanEqual(world, uWorld))) discard;

  vec2 block = world / uSize;
  vec2 inside = fract(block);
  vec2 info = texelFetch(uTiles, ivec2(block), 0).rg;
  int flag = int(info.r * 255.0 + 0.5);

  // Gap between tiles, with soft edges.
  float side = uSize * uScale;
  float gap = min(2.0 * uRatio, side * 0.12);
  vec2 edge = clamp(min(inside, 1.0 - inside) * side - gap * 0.5 + 0.5, 0.0, 1.0);
  float alpha = info.g * edge.x * edge.y;

  vec3 tile = UNPAINTED;
  if (flag > 0) {
    vec2 uv = (inside - 0.5) * side / (side - gap) + 0.5;
    // Slightly sharper than exact, so small flags keep their stripes.
    float footprint = 0.7 / (side - gap);
    tile = textureGrad(uFlags, vec3(uv, float(flag - 1)), vec2(footprint, 0.0), vec2(0.0, footprint)).rgb;
  }

  // Single tiles are drawn whole; larger blocks sit on the land and are cut to the coastline.
  if (uSize < 1.5) color = vec4(tile * alpha, alpha);
  else color = vec4(mix(LAND, tile, alpha), 1.0) * texture(uLand, world / uWorld).a;
}`;

const UNIFORMS = ["uTiles", "uLand", "uFlags", "uWorld", "uOffset", "uScale", "uSize", "uHeight", "uRatio"] as const;

/** Draws every visible tile with its flag in a single GPU pass, whatever their number. */
export class TileRenderer {
  /** False until the flags load, and wherever WebGL 2 is missing or lost. */
  ready = false;
  private readonly gl: WebGL2RenderingContext | null;
  private readonly uniforms = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  private readonly textures = new Map<Level, WebGLTexture>();
  private readonly land: HTMLCanvasElement;
  private readonly onChange: () => void;
  private readonly abort = new AbortController();

  constructor(canvas: HTMLCanvasElement, land: HTMLCanvasElement, onChange: () => void) {
    this.land = land;
    this.onChange = onChange;
    this.gl = canvas.getContext("webgl2", { antialias: false, depth: false, powerPreference: "high-performance" });
    const { signal } = this.abort;
    canvas.addEventListener(
      "webglcontextlost",
      (event) => {
        event.preventDefault();
        this.ready = false;
        this.textures.clear();
        onChange();
      },
      { signal },
    );
    canvas.addEventListener("webglcontextrestored", () => void this.setup(), { signal });
    void this.setup();
  }

  private async setup() {
    const { gl } = this;
    if (!gl || gl.isContextLost() || gl.getParameter(gl.MAX_TEXTURE_SIZE) < this.land.width) return;
    const atlas = new Image();
    atlas.src = atlasUrl;
    try {
      await atlas.decode();
    } catch {
      return; // The map stays on flat colours.
    }
    if (this.abort.signal.aborted || gl.isContextLost()) return;

    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error(gl.getProgramInfoLog(program));
      return;
    }
    gl.useProgram(program);
    for (const name of UNIFORMS) this.uniforms[name] = gl.getUniformLocation(program, name);
    gl.uniform1i(this.uniforms.uTiles, 0);
    gl.uniform1i(this.uniforms.uLand, 1);
    gl.uniform1i(this.uniforms.uFlags, 2);
    gl.uniform2f(this.uniforms.uWorld, COLS, ROWS);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.land);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    // One layer per flag: neighbours in the atlas can never bleed into each other.
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
    const levels = Math.floor(Math.log2(FLAG_SIZE)) + 1;
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, FLAG_SIZE, FLAG_SIZE, COUNTRY_CODES.length);
    const flag = document.createElement("canvas");
    flag.width = flag.height = FLAG_SIZE;
    const ctx = flag.getContext("2d", { willReadFrequently: true })!;
    COUNTRY_CODES.forEach((_, i) => {
      const x = (i % FLAGS_PER_ROW) * FLAG_SIZE;
      const y = Math.floor(i / FLAGS_PER_ROW) * FLAG_SIZE;
      ctx.drawImage(atlas, x, y, FLAG_SIZE, FLAG_SIZE, 0, 0, FLAG_SIZE, FLAG_SIZE);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, FLAG_SIZE, FLAG_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, flag);
    });
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.ready = true;
    this.onChange();
  }

  private bind(level: Level) {
    const gl = this.gl!;
    const existing = this.textures.get(level);
    if (existing) return gl.bindTexture(gl.TEXTURE_2D, existing);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, level.cols, level.rows, 0, gl.RG, gl.UNSIGNED_BYTE, level.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.textures.set(level, texture);
  }

  /** Sends changed blocks to the GPU: one by one when few, the whole level otherwise. */
  update(level: Level, blocks: Iterable<number>, count: number) {
    const { gl } = this;
    if (!gl || !this.textures.has(level)) return;
    this.bind(level);
    const { cols, rows, data } = level;
    if (count > 256) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RG, gl.UNSIGNED_BYTE, data);
      return;
    }
    for (const block of blocks) {
      const pixel = data.subarray(block * 2, block * 2 + 2);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, block % cols, Math.floor(block / cols), 1, 1, gl.RG, gl.UNSIGNED_BYTE, pixel);
    }
  }

  forget(level: Level) {
    this.gl?.deleteTexture(this.textures.get(level) ?? null);
    this.textures.delete(level);
  }

  draw({ level, scale, x, y, ratio }: Frame) {
    const gl = this.gl!;
    const { width, height } = gl.canvas;
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.bind(level);
    gl.uniform2f(this.uniforms.uOffset, x * ratio, y * ratio);
    gl.uniform1f(this.uniforms.uScale, scale * ratio);
    gl.uniform1f(this.uniforms.uSize, level.size);
    gl.uniform1f(this.uniforms.uHeight, height);
    gl.uniform1f(this.uniforms.uRatio, ratio);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  destroy() {
    this.abort.abort();
    for (const level of [...this.textures.keys()]) this.forget(level);
  }
}
