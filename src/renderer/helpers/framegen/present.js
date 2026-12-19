/**
 * MIT License
 *
 * Copyright (c) MONZikWasTaken (2026 Monzik Allen)
 * Ported from MONZikWasTaken/Framegen v2.6.3 (`extension/src/present.js`)
 * for FreeMikuFans native WebGPU video presenter.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { pictureMode, pictureGradeWGSL } from './pictureModes.js'

const BLIT_VS = /* wgsl */`
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
struct VOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  var o: VOut;
  o.pos = vec4(p[i], 0.0, 1.0);
  o.uv = vec2(p[i].x * 0.5 + 0.5, 0.5 - p[i].y * 0.5);
  return o;
}`

/**
 * Normalizes sharpness settings into Framegen's `[0, 1.5]` unsharp-mask gain range.
 * Accepts either percentage values `(2..100]` (from UI sliders) or direct gains `[0..2]`.
 *
 * @param {number} value
 * @returns {number}
 */
export function normalizeSharpness(value) {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) {
    return 0
  }
  if (num > 2) {
    return Math.min(1.5, (Math.min(100, num) / 100) * 1.5)
  }
  return Math.min(2, num)
}

/**
 * @param {number} sharpness
 * @param {boolean} hdr
 * @param {string} mode
 * @param {number} [peak]
 * @returns {string}
 */
function buildFragmentShader(sharpness, hdr, mode, peak = 2) {
  const effectiveSharpness = Math.max(normalizeSharpness(sharpness), pictureMode(mode).detail)
  const sampleColor = effectiveSharpness > 0
    ? /* wgsl */`
fn sampleColor(uv: vec2<f32>) -> vec3<f32> {
  let c = textureSampleLevel(tex, samp, uv, 0.0).rgb;
  let px = 1.0 / vec2<f32>(textureDimensions(tex));
  let blur = (textureSampleLevel(tex, samp, uv + vec2<f32>(px.x, 0.0), 0.0).rgb
    + textureSampleLevel(tex, samp, uv - vec2<f32>(px.x, 0.0), 0.0).rgb
    + textureSampleLevel(tex, samp, uv + vec2<f32>(0.0, px.y), 0.0).rgb
    + textureSampleLevel(tex, samp, uv - vec2<f32>(0.0, px.y), 0.0).rgb) * 0.25;
  return clamp(c + (c - blur) * ${effectiveSharpness.toFixed(2)}, vec3<f32>(0.0), vec3<f32>(1.0));
}`
    : /* wgsl */`
fn sampleColor(uv: vec2<f32>) -> vec3<f32> {
  return textureSampleLevel(tex, samp, uv, 0.0).rgb;
}`

  const tail = hdr
    ? /* wgsl */`
@fragment fn fs(v: VOut) -> @location(0) vec4<f32> {
  let c = grade(sampleColor(v.uv));
  let lin = pow(max(c, vec3(0.0)), vec3(2.2));
  let y = dot(lin, vec3(0.2126, 0.7152, 0.0722));
  let t = smoothstep(0.35, 1.0, y);
  let gain = 1.0 + ${(Math.max(1, peak) - 1).toFixed(3)} * t * t;
  return vec4(pow(lin * gain, vec3(1.0 / 2.2)), 1.0);
}`
    : /* wgsl */`
@fragment fn fs(v: VOut) -> @location(0) vec4<f32> {
  return vec4<f32>(grade(sampleColor(v.uv)), 1.0);
}`

  return sampleColor + pictureGradeWGSL(mode) + tail
}

/**
 * WebGPU overlay canvas presenter supporting 7+ picture modes, unsharp-mask sharpening,
 * fp16 extended-range HDR inverse tone mapping, and compare-split scissor rect.
 */
export class Presenter {
  /**
   * @param {GPUDevice} device
   * @param {HTMLCanvasElement} canvas
   * @param {(...args: any[]) => void} [log]
   */
  constructor(device, canvas, log = () => {}) {
    this.device = device
    this.log = log
    this.sdrFormat = navigator.gpu.getPreferredCanvasFormat()
    this.ctx = canvas.getContext('webgpu')
    if (!this.ctx) {
      throw new Error('Failed to acquire WebGPU canvas context')
    }
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
    this.pipe = null
    this.sourcePipe = null
    this.hdr = false
    this.gen = 0
    this.ready = Promise.resolve()
    this.bindGroups = new Map()
    this.sourceBindGroups = new Map()
    this.presents = 0
  }

  /**
   * Configures the WebGPU canvas format (SDR or fp16 extended HDR) and asynchronously
   * compiles both the enhanced presentation pipeline and the raw compare-split pipeline.
   *
   * @param {{ hdr?: boolean, hdrPeak?: number, sharpness?: number, pictureMode?: string }} [options]
   * @returns {boolean} Whether extended HDR output is active after configuration
   */
  configure({ hdr = false, hdrPeak = 2, sharpness = 0, pictureMode: mode = 'original' } = {}) {
    let hdrOn = Boolean(hdr)
    try {
      this.ctx.configure({
        device: this.device,
        format: hdrOn ? 'rgba16float' : this.sdrFormat,
        alphaMode: 'opaque',
        ...(hdrOn ? { colorSpace: 'srgb', toneMapping: { mode: 'extended' } } : {}),
      })
    } catch (err) {
      this.log('HDR canvas configure failed, falling back to SDR', err)
      hdrOn = false
      this.ctx.configure({
        device: this.device,
        format: this.sdrFormat,
        alphaMode: 'opaque',
      })
    }

    const targetFormat = hdrOn ? 'rgba16float' : this.sdrFormat
    const buildPipeline = (fsCode) => {
      const module = this.device.createShaderModule({ code: BLIT_VS + fsCode })
      return this.device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: targetFormat }] },
      })
    }

    this.pipe = null
    this.sourcePipe = null
    this.invalidate()

    const gen = ++this.gen
    this.ready = Promise.all([
      buildPipeline(buildFragmentShader(sharpness, hdrOn, mode, hdrPeak)),
      buildPipeline(buildFragmentShader(0, false, 'original')),
    ]).then(([pipe, sourcePipe]) => {
      if (this.gen !== gen) {
        return
      }
      this.pipe = pipe
      this.sourcePipe = sourcePipe
      this.invalidate()
    }).catch((err) => {
      this.log('Presenter pipeline compilation error', err)
    })

    this.hdr = hdrOn
    return hdrOn
  }

  /**
   * Draws HDR calibration step bars on a preview canvas. Returns false if HDR is unavailable.
   *
   * @param {HTMLCanvasElement} canvas
   * @param {number[]} levels
   * @returns {Promise<boolean>}
   */
  async drawLevels(canvas, levels) {
    const ctx = canvas.getContext('webgpu')
    if (!ctx || !Array.isArray(levels) || levels.length === 0) {
      return false
    }
    try {
      ctx.configure({
        device: this.device,
        format: 'rgba16float',
        alphaMode: 'opaque',
        colorSpace: 'srgb',
        toneMapping: { mode: 'extended' },
      })
    } catch {
      return false
    }

    const values = levels.map(l => Math.pow(l, 1 / 2.2).toFixed(4)).join(', ')
    const module = this.device.createShaderModule({
      code: /* wgsl */`
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  return vec4(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  var v = array<f32, ${levels.length}>(${values});
  let i = min(u32(pos.x / ${(canvas.width / levels.length).toFixed(3)}), ${levels.length - 1}u);
  return vec4(vec3(v[i]), 1.0);
}`,
    })
    const pipe = await this.device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
    })
    const enc = this.device.createCommandEncoder()
    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: ctx.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    })
    pass.setPipeline(pipe)
    pass.draw(3)
    pass.end()
    this.device.queue.submit([enc.finish()])
    return true
  }

  /**
   * @param {GPURenderPipeline} pipe
   * @param {Map<GPUTexture, GPUBindGroup>} cache
   * @param {GPUTexture} texture
   * @returns {GPUBindGroup}
   */
  bindGroup(pipe, cache, texture) {
    let bg = cache.get(texture)
    if (!bg) {
      if (cache.size > 48) {
        cache.clear()
      }
      bg = this.device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: texture.createView() },
          { binding: 1, resource: this.sampler },
        ],
      })
      cache.set(texture, bg)
    }
    return bg
  }

  /**
   * Presents `texture` onto the configured canvas. When `compare` is provided, draws
   * the ungraded source texture on the left of `splitX` via hardware scissor rect.
   *
   * @param {GPUTexture} texture
   * @param {{ compare?: GPUTexture | null, splitX?: number, width?: number, height?: number }} [options]
   * @returns {boolean}
   */
  present(texture, { compare = null, splitX = 0.5, width = 0, height = 0 } = {}) {
    if (!this.pipe) {
      return false
    }
    const currentTex = this.ctx.getCurrentTexture()
    const enc = this.device.createCommandEncoder()
    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: currentTex.createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    })
    pass.setPipeline(this.pipe)
    pass.setBindGroup(0, this.bindGroup(this.pipe, this.bindGroups, texture))
    pass.draw(3)

    if (compare && this.sourcePipe && width > 0 && height > 0) {
      const clampedSplit = Math.max(0.01, Math.min(0.99, Number(splitX) || 0.5))
      const scissorW = Math.max(1, Math.min(currentTex.width, Math.round(clampedSplit * currentTex.width)))
      const scissorH = Math.min(currentTex.height, height)
      if (scissorW > 0 && scissorH > 0) {
        pass.setScissorRect(0, 0, scissorW, scissorH)
        pass.setPipeline(this.sourcePipe)
        pass.setBindGroup(0, this.bindGroup(this.sourcePipe, this.sourceBindGroups, compare))
        pass.draw(3)
      }
    }

    pass.end()
    this.device.queue.submit([enc.finish()])
    this.presents++
    return true
  }

  invalidate() {
    this.bindGroups.clear()
    this.sourceBindGroups.clear()
  }

  destroy() {
    this.gen++
    this.pipe = null
    this.sourcePipe = null
    this.invalidate()
    try {
      this.ctx.unconfigure()
    } catch {
      // Never configured or context already lost
    }
  }
}
