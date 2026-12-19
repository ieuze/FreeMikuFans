/**
 * MIT License
 *
 * Copyright (c) MONZikWasTaken (2026 Monzik Allen)
 * Ported from MONZikWasTaken/Framegen v2.6.3 (`extension/rt/sr.js` & `extension/src/upscale.js`)
 * for FreeMikuFans native WebGPU TinySR 2x neural upscaler.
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

import { wgslConvRB, wgslConvRBSg, WGSL_TO_F32, WGSL_TO_F16 } from './conv.js'

const WG = 8
const UPSCALE_RATIO = 1.15
const DEFAULT_TUNE = { coc: 8, slab: 12, sg: true, w4: true, v2: true }

const BUFFER_USAGE = globalThis.GPUBufferUsage || {
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  STORAGE: 0x0080,
  QUERY_RESOLVE: 0x0200,
}

const TEXTURE_USAGE = globalThis.GPUTextureUsage || {
  TEXTURE_BINDING: 0x04,
  STORAGE_BINDING: 0x08,
}

const MAP_MODE_READ = globalThis.GPUMapMode?.READ ?? 0x0001

/**
 * Normalizes a Uint8Array / ArrayBuffer into a tightly sized ArrayBuffer.
 *
 * @param {ArrayBuffer | ArrayBufferView} raw
 * @returns {ArrayBuffer}
 */
function toExactArrayBuffer(raw) {
  if (raw instanceof ArrayBuffer) {
    return raw
  }
  if (ArrayBuffer.isView(raw)) {
    if (raw.byteOffset === 0 && raw.byteLength === raw.buffer.byteLength) {
      return raw.buffer
    }
    return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
  }
  throw new TypeError('TinySR weights must be an ArrayBuffer or TypedArray')
}

/**
 * Bounded timestamp query ring to measure SR GPU pass duration off the hot path.
 *
 * @param {GPUDevice} device
 * @param {number} [slotCount]
 */
function createGpuTimestampRing(device, slotCount = 4) {
  if (!device.features?.has('timestamp-query')) {
    return null
  }
  const slots = []
  const byteSize = 16
  let destroyed = false

  try {
    for (let i = 0; i < slotCount; i++) {
      let queries = null
      let resolve = null
      let read = null
      try {
        queries = device.createQuerySet({ type: 'timestamp', count: 2 })
        resolve = device.createBuffer({
          size: byteSize,
          usage: BUFFER_USAGE.QUERY_RESOLVE | BUFFER_USAGE.COPY_SRC,
        })
        read = device.createBuffer({
          size: byteSize,
          usage: BUFFER_USAGE.COPY_DST | BUFFER_USAGE.MAP_READ,
        })
        slots.push({ busy: false, queries, resolve, read })
      } catch (error) {
        try { queries?.destroy() } catch {}
        try { resolve?.destroy() } catch {}
        try { read?.destroy() } catch {}
        throw error
      }
    }
  } catch {
    for (const slot of slots) {
      try { slot.queries.destroy() } catch {}
      try { slot.resolve.destroy() } catch {}
      try { slot.read.destroy() } catch {}
    }
    return null
  }

  const release = (slot) => {
    if (slot && !destroyed) {
      slot.busy = false
    }
  }

  return {
    acquire() {
      if (destroyed) {
        return null
      }
      const slot = slots.find(s => !s.busy)
      if (!slot) {
        return null
      }
      slot.busy = true
      return slot
    },
    release,
    writes(slot) {
      return {
        timestampWrites: {
          querySet: slot.queries,
          beginningOfPassWriteIndex: 0,
          endOfPassWriteIndex: 1,
        },
      }
    },
    encodeReadback(enc, slot) {
      enc.resolveQuerySet(slot.queries, 0, 2, slot.resolve, 0)
      enc.copyBufferToBuffer(slot.resolve, 0, slot.read, 0, byteSize)
    },
    collect(slot) {
      let mapped = false
      try {
        return slot.read.mapAsync(MAP_MODE_READ, 0, byteSize).then(() => {
          mapped = true
          const values = new BigUint64Array(slot.read.getMappedRange(0, byteSize))
          return values[1] >= values[0] ? Number(values[1] - values[0]) / 1e6 : NaN
        }).catch(() => NaN).finally(() => {
          if (mapped) {
            try { slot.read.unmap() } catch {}
          }
          release(slot)
        })
      } catch {
        release(slot)
        return Promise.resolve(NaN)
      }
    },
    destroy() {
      if (destroyed) {
        return
      }
      destroyed = true
      for (const slot of slots) {
        slot.busy = true
        try {
          if (slot.read.mapState === 'mapped') {
            slot.read.unmap()
          }
        } catch {}
        try { slot.queries.destroy() } catch {}
        try { slot.resolve.destroy() } catch {}
        try { slot.read.destroy() } catch {}
      }
    },
  }
}

/**
 * @param {number} c
 * @param {{ wgx?: number, wgy?: number, tl?: boolean }} [tune]
 * @returns {string}
 */
function wgslIn(c, tune) {
  const wgx = (tune && tune.wgx) || 8
  const wgy = (tune && tune.wgy) || 8
  const tl = Boolean(tune && tune.tl)
  const sampleExpr = tl
    ? 'let c = textureLoad(src, vec2<i32>(sx, sy), 0).rgb;'
    : `let uv = (vec2<f32>(f32(sx), f32(sy)) + 0.5) / vec2<f32>(f32(W), f32(H));
      let c = textureSampleLevel(src, samp, uv, 0.0).rgb;`

  return /* wgsl */`
enable f16;
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<storage, read> wgt: array<f32>;
@group(0) @binding(3) var<storage, read> bias: array<f32>;
@group(0) @binding(4) var<storage, read> alpha: array<f32>;
@group(0) @binding(5) var<storage, read_write> dst: array<f16>;
@group(0) @binding(6) var<storage, read> dims: array<u32>;

@compute @workgroup_size(${wgx}, ${wgy})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = i32(dims[0]); let H = i32(dims[1]);
  let x = i32(gid.x); let y = i32(gid.y);
  if (x >= W || y >= H) { return; }
  var px: array<vec3<f32>, 9>;
  for (var ky = 0; ky < 3; ky++) {
    for (var kx = 0; kx < 3; kx++) {
      let sx = clamp(x + kx - 1, 0, W - 1);
      let sy = clamp(y + ky - 1, 0, H - 1);
      ${sampleExpr}
      px[ky * 3 + kx] = vec3<f32>(c.b, c.g, c.r);
    }
  }
  for (var co = 0; co < ${c}; co++) {
    var acc = bias[co];
    for (var k = 0; k < 9; k++) {
      let wb = co * 27 + k;
      acc += px[k].x * wgt[wb] + px[k].y * wgt[wb + 9] + px[k].z * wgt[wb + 18];
    }
    let v = select(alpha[co] * acc, acc, acc >= 0.0);
    dst[co * H * W + y * W + x] = f16(v);
  }
}`
}

/**
 * @param {number} w
 * @param {number} h
 * @param {number} s
 * @returns {string}
 */
function wgslShuffle(w, h, s) {
  const s2 = s * s
  return /* wgsl */`
enable f16;
@group(0) @binding(0) var<storage, read> det: array<f16>;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var outTex: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let ox = i32(gid.x); let oy = i32(gid.y);
  if (ox >= ${w * s} || oy >= ${h * s}) { return; }
  let x = ox / ${s}; let y = oy / ${s};
  let sub = u32((oy % ${s}) * ${s} + ox % ${s});
  let p = u32(y * ${w} + x);
  let db = f32(det[sub * ${h * w}u + p]);
  let dg = f32(det[(sub + ${s2}u) * ${h * w}u + p]);
  let dr = f32(det[(sub + ${2 * s2}u) * ${h * w}u + p]);
  let uv = (vec2<f32>(f32(ox), f32(oy)) + 0.5) / vec2<f32>(${w * s}.0, ${h * s}.0);
  let base = textureSampleLevel(srcTex, samp, uv, 0.0).rgb;
  let b = clamp(base.b + db, 0.0, 1.0);
  let g = clamp(base.g + dg, 0.0, 1.0);
  let r = clamp(base.r + dr, 0.0, 1.0);
  textureStore(outTex, vec2<i32>(ox, oy), vec4<f32>(r, g, b, 1.0));
}`
}

/**
 * Creates the TinySR 2x neural upscaler WebGPU compute pipeline.
 * Gracefully returns `null` when the GPU device lacks `shader-f16`.
 *
 * @param {GPUDevice} device
 * @param {{
 *   weightsBin: ArrayBuffer | ArrayBufferView,
 *   weightsManifest: Record<string, { shape: number[], offset: number }>,
 *   channels?: number,
 *   convTune?: { coc?: number, slab?: number, sg?: boolean, w4?: boolean, v2?: boolean }
 * }} options
 * @returns {Promise<{
 *   process: (srcTex: GPUTexture, dstTex: GPUTexture, w: number, h: number) => boolean,
 *   processTimed: (srcTex: GPUTexture, dstTex: GPUTexture, w: number, h: number) => { timing: Promise<number> | null } | null,
 *   destroy: () => void,
 *   hasGpuTimestamps: boolean,
 *   scale: number
 * } | null>}
 */
export async function createSR(device, { weightsBin, weightsManifest, channels, convTune }) {
  if (!device?.features?.has('shader-f16')) {
    return null
  }

  const binBuf = toExactArrayBuffer(weightsBin)
  const c = channels || (weightsManifest['c1.weight'] ? weightsManifest['c1.weight'].shape[0] : 16)
  const c4 = weightsManifest['c4.weight'].shape[0]
  const scale = c4 === 48 ? 4 : (c4 === 3 ? 1 : 2)

  const allBufs = new Set()
  const trackBuf = (buffer) => {
    allBufs.add(buffer)
    return buffer
  }
  const bufN = (bytes) => trackBuf(device.createBuffer({
    size: Math.ceil(bytes / 4) * 4,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  }))

  const wbuf = {}
  for (const [name, meta] of Object.entries(weightsManifest)) {
    const n = meta.shape.reduce((a, b) => a * b, 1)
    wbuf[name] = bufN(n * 4)
    device.queue.writeBuffer(wbuf[name], 0, binBuf, meta.offset * 4, n * 4)
  }

  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  })

  const pipeAsync = (code) => device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code }), entryPoint: 'main' },
  })

  const needW4 = Boolean(convTune && convTune.w4)
  const inTune = { tl: true, wgx: 16, wgy: 8 }
  const [pIn, pToH, pToF] = await Promise.all([
    pipeAsync(wgslIn(c, inTune)),
    pipeAsync(WGSL_TO_F16),
    needW4 ? pipeAsync(WGSL_TO_F32) : null,
  ])

  const wbufH = {}
  {
    const enc = device.createCommandEncoder()
    for (const name of ['c2.weight', 'c3.weight', 'c4.weight']) {
      const n = weightsManifest[name].shape.reduce((a, b) => a * b, 1)
      const half = trackBuf(device.createBuffer({
        size: Math.ceil(n / 2) * 4,
        usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_SRC,
      }))
      const pass = enc.beginComputePass()
      pass.setPipeline(pToH)
      pass.setBindGroup(0, device.createBindGroup({
        layout: pToH.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: wbuf[name] } },
          { binding: 1, resource: { buffer: half } },
        ],
      }))
      pass.dispatchWorkgroups(Math.ceil(n / 256))
      pass.end()

      if (needW4) {
        const wide = trackBuf(device.createBuffer({
          size: n * 4,
          usage: BUFFER_USAGE.STORAGE,
        }))
        const p2 = enc.beginComputePass()
        p2.setPipeline(pToF)
        p2.setBindGroup(0, device.createBindGroup({
          layout: pToF.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: half } },
            { binding: 1, resource: { buffer: wide } },
          ],
        }))
        p2.dispatchWorkgroups(Math.ceil(n / 256))
        p2.end()
        wbufH[name] = wide
      } else {
        wbufH[name] = half
      }
    }
    device.queue.submit([enc.finish()])
  }

  const onesAlpha = bufN(c4 * 4)
  device.queue.writeBuffer(onesAlpha, 0, new Float32Array(c4).fill(1))

  const states = new Map()
  let destroyed = false

  const destroyStateBuffers = (state) => {
    for (const buffer of [state.fa, state.fb, state.det, state.dims]) {
      if (!buffer) {
        continue
      }
      try { buffer.destroy() } catch {}
      allBufs.delete(buffer)
    }
  }

  function stateFor(w, h) {
    if (destroyed) {
      return null
    }
    const key = `${w}x${h}`
    const st = states.get(key)
    if (st) {
      return st.ready ? st : null
    }
    const building = { ready: false }
    states.set(key, building)

    ;(async () => {
      const dims = bufN(8)
      device.queue.writeBuffer(dims, 0, new Uint32Array([w, h]))
      const fa = bufN(c * w * h * 2)
      const fb = bufN(c * w * h * 2)
      const det = bufN(c4 * w * h * 2)
      Object.assign(building, { dims, fa, fb, det })

      const baseT = convTune || { coc: Math.min(8, c), slab: c, w4: false, v2: false }
      const safeCoc = (co, preferred) => {
        const candidate = Math.max(1, Math.floor(Number(preferred) || 1))
        if (co % candidate === 0) {
          return candidate
        }
        return co % 8 === 0 ? 8 : (co % 4 === 0 ? 4 : 1)
      }
      const fit = (t, sg) => {
        const ts = (t.wgx || 8) * 2 + 2
        const th2 = (t.wgy || 8) * 2 + 2
        const sharedBytes = (slabVal) => slabVal * ts * th2 * 2 +
          (sg ? 0 : t.coc * slabVal * 9 * (t.w4 ? 4 : 2))
        let slabVal = Math.max(1, Math.min(c, Math.floor(Number(t.slab) || c)))
        while (slabVal > 1 && sharedBytes(slabVal) > 16384) {
          slabVal--
        }
        if (sharedBytes(slabVal) > 16384) {
          throw new Error('TinySR kernel exceeds shared-memory budget')
        }
        return { ...t, slab: slabVal }
      }

      const useSg = Boolean(baseT.sg) && device.features.has('subgroups')
      const midCoc = c % 16 === 0 ? 16 : safeCoc(c, baseT.coc)
      const outCoc = c4 <= 16 ? c4 : safeCoc(c4, baseT.coc)
      const spec = (co, coc) => ({
        ci: c,
        co,
        sg: useSg,
        tune: fit({ ...baseT, coc, slab: c }, useSg),
      })
      const compile = async (v) => ({
        pipe: await pipeAsync(
          (v.sg ? wgslConvRBSg : wgslConvRB)(v.ci, v.co, w, h, w, h, false, v.tune)
        ),
        tune: v.tune,
      })

      const [mid, out, pShuf] = await Promise.all([
        compile(spec(c, midCoc)),
        compile(spec(c4, outCoc)),
        pipeAsync(wgslShuffle(w, h, scale)),
      ])
      if (destroyed) {
        return
      }

      const pMid = mid.pipe
      const pOutConv = out.pipe
      const midBg = (wname, aname, sBuf, dBuf) => device.createBindGroup({
        layout: pMid.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: sBuf } },
          { binding: 1, resource: { buffer: wbufH[wname] } },
          { binding: 2, resource: { buffer: wbuf[wname.replace('.weight', '.bias')] } },
          { binding: 3, resource: { buffer: wbuf[aname] } },
          { binding: 4, resource: { buffer: dBuf } },
        ],
      })
      const dispatchDims = (t, co) => [
        Math.ceil(w / ((t.wgx || 8) * 2)),
        Math.ceil(h / ((t.wgy || 8) * 2)),
        co / t.coc,
      ]

      Object.assign(building, {
        midDims: dispatchDims(mid.tune, c),
        outDims: dispatchDims(out.tune, c4),
        dims,
        fa,
        fb,
        det,
        pMid,
        pOutConv,
        pShuf,
        bgM2: midBg('c2.weight', 'a2.weight', fa, fb),
        bgM3: midBg('c3.weight', 'a3.weight', fb, fa),
        bgOut: device.createBindGroup({
          layout: pOutConv.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: fa } },
            { binding: 1, resource: { buffer: wbufH['c4.weight'] } },
            { binding: 2, resource: { buffer: wbuf['c4.bias'] } },
            { binding: 3, resource: { buffer: onesAlpha } },
            { binding: 4, resource: { buffer: det } },
          ],
        }),
        ready: true,
      })

      if (states.size > 6) {
        for (const [kk, stateEntry] of states) {
          if (kk !== key && stateEntry.ready) {
            destroyStateBuffers(stateEntry)
            states.delete(kk)
          }
        }
      }
    })().catch(() => {
      if (destroyed) {
        return
      }
      destroyStateBuffers(building)
      if (states.get(key) === building) {
        states.delete(key)
      }
    })

    return null
  }

  const gx = (n) => Math.ceil(n / WG)
  const bgCache = new WeakMap()
  const timestampRing = createGpuTimestampRing(device)
  const hasGpuTimestamps = Boolean(timestampRing)

  function submitProcess(srcTex, dstTex, w, h, measure) {
    const state = stateFor(w, h)
    if (!state) {
      return null
    }
    let perSrc = bgCache.get(srcTex)
    if (!perSrc) {
      perSrc = new WeakMap()
      bgCache.set(srcTex, perSrc)
    }
    let bgs = perSrc.get(dstTex)
    if (!bgs || bgs.state !== state) {
      const srcView = srcTex.createView()
      bgs = {
        in: device.createBindGroup({
          layout: pIn.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: srcView },
            { binding: 2, resource: { buffer: wbuf['c1.weight'] } },
            { binding: 3, resource: { buffer: wbuf['c1.bias'] } },
            { binding: 4, resource: { buffer: wbuf['a1.weight'] } },
            { binding: 5, resource: { buffer: state.fa } },
            { binding: 6, resource: { buffer: state.dims } },
          ],
        }),
        shuf: device.createBindGroup({
          layout: state.pShuf.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: state.det } },
            { binding: 1, resource: srcView },
            { binding: 2, resource: sampler },
            { binding: 3, resource: dstTex.createView() },
          ],
        }),
        state,
      }
      perSrc.set(dstTex, bgs)
    }

    const timingSlot = measure && timestampRing ? timestampRing.acquire() : null
    try {
      const enc = device.createCommandEncoder()
      const pass = timingSlot
        ? enc.beginComputePass(timestampRing.writes(timingSlot))
        : enc.beginComputePass()
      pass.setPipeline(pIn)
      pass.setBindGroup(0, bgs.in)
      pass.dispatchWorkgroups(Math.ceil(w / 16), Math.ceil(h / 8))
      pass.setPipeline(state.pMid)
      pass.setBindGroup(0, state.bgM2)
      pass.dispatchWorkgroups(state.midDims[0], state.midDims[1], state.midDims[2])
      pass.setBindGroup(0, state.bgM3)
      pass.dispatchWorkgroups(state.midDims[0], state.midDims[1], state.midDims[2])
      pass.setPipeline(state.pOutConv)
      pass.setBindGroup(0, state.bgOut)
      pass.dispatchWorkgroups(state.outDims[0], state.outDims[1], state.outDims[2])
      pass.setPipeline(state.pShuf)
      pass.setBindGroup(0, bgs.shuf)
      pass.dispatchWorkgroups(gx(w * scale), gx(h * scale))
      pass.end()
      if (timingSlot) {
        timestampRing.encodeReadback(enc, timingSlot)
      }
      device.queue.submit([enc.finish()])
      return { timing: timingSlot ? timestampRing.collect(timingSlot) : null }
    } catch (error) {
      if (timingSlot) {
        timestampRing.release(timingSlot)
      }
      throw error
    }
  }

  function process(srcTex, dstTex, w, h) {
    return submitProcess(srcTex, dstTex, w, h, false) !== null
  }

  function processTimed(srcTex, dstTex, w, h) {
    return submitProcess(srcTex, dstTex, w, h, true)
  }

  function destroy() {
    if (destroyed) {
      return
    }
    destroyed = true
    if (timestampRing) {
      timestampRing.destroy()
    }
    for (const state of states.values()) {
      if (state.ready) {
        destroyStateBuffers(state)
      }
    }
    states.clear()
    for (const buffer of allBufs) {
      try { buffer.destroy() } catch {}
    }
    allBufs.clear()
  }

  if (timestampRing && device.lost) {
    device.lost.then(destroy).catch(destroy)
  }

  return { process, processTimed, destroy, hasGpuTimestamps, scale }
}

/**
 * Manages the TinySR 2x neural upscaler lifecycle and output textures on the present path.
 * Loads `rt_sr.bin` and `rt_sr.json` via `readModelFile` and disables cleanly when
 * `shader-f16` is not supported on the GPU.
 */
export class Upscaler {
  /**
   * @param {GPUDevice} device
   * @param {(filename: string) => Promise<Uint8Array | null>} readModelFile
   * @param {{ nudge?: { wrap: (p: Promise<any>) => Promise<any> }, log?: (...args: any[]) => void }} [options]
   */
  constructor(device, readModelFile, { nudge = null, log = () => {} } = {}) {
    this.device = device
    this.readModelFile = readModelFile
    this.nudge = nudge || { wrap: (p) => p }
    this.log = log
    this.sr = null
    this.loading = null
    this.unsupported = !device?.features?.has('shader-f16')
    this.destroyed = false
    this.outputs = new Map()
    this.processed = 0
    this.pendingCost = false
    this.costs = []
    this.slowMs = 0
    this.invalidated = false
  }

  get ready() {
    return Boolean(this.sr) && !this.unsupported
  }

  get scale() {
    return this.sr ? (this.sr.scale || 2) : 2
  }

  /**
   * Three consecutive timed frames above the budget disable TinySR for this video
   * so interpolation stays smooth.
   *
   * @param {number} budgetMs
   * @returns {boolean}
   */
  tooSlow(budgetMs) {
    if (this.slowMs) {
      return true
    }
    if (this.costs.length < 3 || !(budgetMs > 0) || !this.costs.every(ms => ms > budgetMs)) {
      return false
    }
    this.slowMs = Math.min(...this.costs)
    this.log('SR off, too slow', this.slowMs.toFixed(1), 'ms/frame, budget', budgetMs.toFixed(1))
    return true
  }

  /**
   * @returns {Promise<void>}
   */
  load() {
    if (this.unsupported || this.destroyed) {
      return Promise.resolve()
    }
    if (this.sr || this.loading) {
      return this.loading || Promise.resolve()
    }
    this.loading = (async () => {
      const [binRaw, manifestRaw] = await Promise.all([
        this.readModelFile('rt_sr.bin'),
        this.readModelFile('rt_sr.json'),
      ])
      if (!binRaw || !manifestRaw) {
        this.unsupported = true
        return
      }
      const manifestText = new TextDecoder().decode(manifestRaw)
      const weightsManifest = JSON.parse(manifestText)
      const sr = await createSR(this.device, {
        weightsBin: binRaw,
        weightsManifest,
        convTune: DEFAULT_TUNE,
      })
      if (!sr) {
        this.unsupported = true
        return
      }
      if (this.destroyed) {
        try { sr.destroy() } catch {}
        return
      }
      this.sr = sr
      this.log('TinySR ready')
    })().catch((err) => {
      this.log('TinySR init skipped', err)
      this.unsupported = true
    }).finally(() => {
      this.loading = null
    })
    return this.loading
  }

  /**
   * @param {number} sourceWidth
   * @param {number} sourceHeight
   * @param {number} canvasWidth
   * @param {number} canvasHeight
   * @returns {boolean}
   */
  static needed(sourceWidth, sourceHeight, canvasWidth, canvasHeight) {
    if (!sourceWidth || !sourceHeight || !canvasWidth || !canvasHeight) {
      return false
    }
    return canvasWidth / sourceWidth > UPSCALE_RATIO || canvasHeight / sourceHeight > UPSCALE_RATIO
  }

  /**
   * @param {number} width
   * @param {number} height
   * @returns {GPUTexture}
   */
  output(width, height) {
    const key = `${width}x${height}`
    let out = this.outputs.get(key)
    if (out) {
      return out
    }
    out = this.device.createTexture({
      label: `fc-sr-${key}`,
      size: [width * this.scale, height * this.scale],
      format: 'rgba8unorm',
      usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.STORAGE_BINDING,
    })
    this.outputs.set(key, out)
    if (this.outputs.size > 4) {
      for (const [k, tex] of this.outputs) {
        if (k !== key) {
          try { tex.destroy() } catch {}
          this.outputs.delete(k)
        }
      }
      this.invalidated = true
    }
    return out
  }

  /**
   * @param {GPUTexture} texture
   * @param {number} _now
   * @param {{ costSample?: (now: number, stage: string, ms: number) => void } | null} pacer
   * @returns {GPUTexture | null}
   */
  process(texture, _now, pacer) {
    if (!this.sr || this.unsupported || this.destroyed) {
      return null
    }
    const out = this.output(texture.width, texture.height)
    const timed = this.sr.hasGpuTimestamps && !this.pendingCost && (this.processed % 8 === 0)
    let ok
    if (timed) {
      const result = this.sr.processTimed(texture, out, texture.width, texture.height)
      ok = result !== null
      if (ok && result.timing && pacer && typeof pacer.costSample === 'function') {
        this.pendingCost = true
        this.nudge.wrap(result.timing)
          .then((ms) => {
            if (!(Number.isFinite(ms) && ms > 0)) {
              return
            }
            this.costs = [...this.costs, ms].slice(-3)
            pacer.costSample(performance.now(), 'present', ms)
          })
          .catch(() => {})
          .finally(() => {
            this.pendingCost = false
          })
      }
    } else {
      ok = this.sr.process(texture, out, texture.width, texture.height)
    }
    if (!ok) {
      return null
    }
    this.processed++
    return out
  }

  destroy() {
    this.destroyed = true
    try { this.sr?.destroy() } catch {}
    this.sr = null
    for (const tex of this.outputs.values()) {
      try { tex.destroy() } catch {}
    }
    this.outputs.clear()
  }
}
