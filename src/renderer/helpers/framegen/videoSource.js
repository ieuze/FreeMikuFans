/**
 * MIT License
 *
 * Copyright (c) MONZikWasTaken (2026 Monzik Allen)
 * Ported from MONZikWasTaken/Framegen v2.6.3 (`extension/engine/adapters.js`)
 * for FreeMikuFans native WebGPU video player integration.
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

export const FIREFOX = typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent)

/**
 * Pacer defaults for browsers that read back the canvas via CPU.
 * On Electron/Chromium this returns an empty object.
 *
 * @param {boolean} [slowPresent]
 * @returns {Record<string, number>}
 */
export function pacerDefaults(slowPresent = false) {
  return FIREFOX && slowPresent ? { min_present_interval_ms: 7 } : {}
}

/**
 * Keeps GPU queue polling responsive on runtimes where `mapAsync` waits on
 * periodic GPU ticks (Firefox). Disabled by default on Chromium/Electron.
 */
export class ReadbackNudge {
  /**
   * @param {GPUDevice} device
   * @param {boolean} [enabled]
   */
  constructor(device, enabled = FIREFOX) {
    this.device = device
    this.enabled = enabled
    this.pending = 0
    this.held = false
    this.running = false
  }

  /**
   * @template T
   * @param {Promise<T>} promise
   * @returns {Promise<T>}
   */
  wrap(promise) {
    if (!this.enabled) {
      return promise
    }
    this.pending++
    this.kick()
    return promise.finally(() => {
      this.pending--
    })
  }

  /**
   * @param {boolean} on
   */
  hold(on) {
    this.held = Boolean(on)
    if (this.enabled && this.held) {
      this.kick()
    }
  }

  kick() {
    if (this.running) {
      return
    }
    this.running = true
    const tick = () => {
      if (this.pending <= 0 && !this.held) {
        this.running = false
        return
      }
      try {
        this.device.queue.submit([])
      } catch {
        // Device is gone
      }
      setTimeout(tick, 1)
    }
    setTimeout(tick, 0)
  }
}

/**
 * Compiles every kernel a session or stream runs and awaits GPU completion before
 * presenting the first real frame.
 *
 * @param {GPUDevice} device
 * @param {any} sessionOrStream
 * @returns {Promise<void>}
 */
export async function warmUp(device, sessionOrStream) {
  sessionOrStream.warmUp()
  await device.queue.onSubmittedWorkDone()
  if (typeof sessionOrStream.settlePrecise === 'function') {
    await sessionOrStream.settlePrecise()
    await device.queue.onSubmittedWorkDone()
  }
}

const BLIT_EXTERNAL = /* wgsl */`
struct VOut { @builtin(position) p: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var pos = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  let p = pos[i];
  var o: VOut;
  o.p = vec4<f32>(p, 0.0, 1.0);
  o.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return o;
}
@group(0) @binding(0) var t: texture_external;
@group(0) @binding(1) var s: sampler;
@fragment fn fs(i: VOut) -> @location(0) vec4<f32> {
  return vec4<f32>(textureSampleBaseClampToEdge(t, s, i.uv).rgb, 1.0);
}`

/**
 * @param {GPUDevice} device
 * @param {string} code
 * @param {GPUTextureFormat} format
 * @returns {GPURenderPipeline}
 */
function createBlitPipeline(device, code, format) {
  const module = device.createShaderModule({ code })
  return device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  })
}

/**
 * @param {GPUDevice} device
 * @param {GPURenderPipeline} pipe
 * @param {GPUBindGroup} bindGroup
 * @param {GPUTextureView} view
 */
function submitBlit(device, pipe, bindGroup, view) {
  const enc = device.createCommandEncoder()
  const pass = enc.beginRenderPass({
    colorAttachments: [
      {
        view,
        loadOp: 'clear',
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        storeOp: 'store',
      },
    ],
  })
  pass.setPipeline(pipe)
  pass.setBindGroup(0, bindGroup)
  pass.draw(3)
  pass.end()
  device.queue.submit([enc.finish()])
}

/**
 * Renders the current `<video>` frame into a persistent `rgba8unorm` slot texture,
 * scaling to fit the slot.
 *
 * CRITICAL (Chromium / Bilibili HW-decode chroma bug #35):
 * Always prefers `device.importExternalTexture({ source: video })` + WGSL external
 * texture blit (`textureSampleBaseClampToEdge`), NEVER raw `copyExternalImageToTexture`
 * directly from `<video>`. When `importExternalTexture` is unavailable, falls back to
 * drawing through a 2D `OffscreenCanvas` first.
 */
export class VideoSource {
  /**
   * @param {GPUDevice} device
   * @param {{ inputTexture: (slot: number) => GPUTexture }} stream
   */
  constructor(device, stream) {
    this.device = device
    this.stream = stream
    this.pipe = null
    this.sampler = null
    this.views = new Map()
    this.external = typeof device.importExternalTexture === 'function'
    this.canvas = null
    this.ctx = null
    this.path = this.external ? 'external' : 'canvas'
  }

  /**
   * @param {number} slot
   * @param {HTMLVideoElement} video
   */
  write(slot, video) {
    const tex = this.stream.inputTexture(slot)
    if (!this.external) {
      if (!this.canvas || this.canvas.width !== tex.width || this.canvas.height !== tex.height) {
        const OffscreenCtor = globalThis.OffscreenCanvas
        if (typeof OffscreenCtor === 'function') {
          this.canvas = new OffscreenCtor(tex.width, tex.height)
        } else {
          const fallbackCanvas = document.createElement('canvas')
          fallbackCanvas.width = tex.width
          fallbackCanvas.height = tex.height
          this.canvas = fallbackCanvas
        }
        this.ctx = this.canvas.getContext('2d', { alpha: false })
      }
      this.ctx.drawImage(video, 0, 0, tex.width, tex.height)
      try {
        this.device.queue.copyExternalImageToTexture(
          { source: this.canvas },
          { texture: tex },
          [tex.width, tex.height]
        )
      } catch (err) {
        // Ensure any CORS retry starts with an origin-clean canvas
        this.canvas = null
        this.ctx = null
        throw err
      }
      return
    }

    const device = this.device
    if (!this.pipe) {
      this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
      this.pipe = createBlitPipeline(device, BLIT_EXTERNAL, 'rgba8unorm')
    }
    const ext = device.importExternalTexture({ source: video })
    const bindGroup = device.createBindGroup({
      layout: this.pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: ext },
        { binding: 1, resource: this.sampler },
      ],
    })
    let entry = this.views.get(slot)
    if (!entry || entry.texture !== tex) {
      entry = { texture: tex, view: tex.createView() }
      this.views.set(slot, entry)
    }
    submitBlit(device, this.pipe, bindGroup, entry.view)
  }

  destroy() {
    this.views.clear()
    this.canvas = null
    this.ctx = null
    this.pipe = null
    this.sampler = null
  }
}

/**
 * Samples GPU pair & mid stage timings from real stream work and feeds them
 * back into `FhPacer.costSample`.
 */
export class CostSampler {
  /**
   * @param {{ costSample: (now: number, stage: string, ms: number) => boolean, wantsPair?: () => boolean }} pacer
   * @param {ReadbackNudge} nudge
   * @param {number} [every]
   */
  constructor(pacer, nudge, every = 30) {
    this.pacer = pacer
    this.nudge = nudge
    this.every = every
    this.pushes = 0
    this.mids = 0
    this.due = { pair: false, mid: false }
    this.missed = { pair: 0, mid: 0 }
  }

  /**
   * @param {any} stream
   * @param {number} slot
   * @param {number} pts
   * @returns {any}
   */
  push(stream, slot, pts) {
    const stride = this.pushes++ % this.every === 0
    if (stride) {
      this.missed.pair = 0
    }
    const wanted = !this.pacer.wantsPair || this.pacer.wantsPair()
    const sampled = stride || (this.due.pair && wanted)
    if (!sampled && !wanted) {
      return stream.pushIdle(slot, pts)
    }
    if (sampled) {
      const result = stream.pushTimed(slot, pts)
      this.take('pair', result.cost)
      return result
    }
    return stream.push(slot, pts)
  }

  /**
   * @param {any} stream
   * @param {{ t: number, probe?: boolean }} request
   * @param {number} out
   * @returns {boolean}
   */
  generate(stream, request, out) {
    const stride = this.mids++ % this.every === 0
    if (stride) {
      this.missed.mid = 0
    }
    if (request.probe || stride || this.due.mid) {
      const result = stream.generateTimed(request.t, out)
      this.take('mid', result.written ? result.cost : null)
      return result.written
    }
    return stream.generate(request.t, out)
  }

  /**
   * @param {'pair' | 'mid'} stage
   * @param {Promise<number | null> | null | undefined} cost
   */
  take(stage, cost) {
    const miss = () => {
      this.due[stage] = ++this.missed[stage] < 8
    }
    if (!cost) {
      miss()
      return
    }
    this.due[stage] = false
    this.nudge.wrap(cost)
      .then((ms) => {
        if (ms !== null && this.pacer.costSample(performance.now(), stage, ms)) {
          this.missed[stage] = 0
        } else {
          miss()
        }
      })
      .catch(miss)
  }
}
