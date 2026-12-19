/**
 * MIT License
 *
 * Copyright (c) MONZikWasTaken (2026 Monzik Allen)
 * Ported & adapted from MONZikWasTaken/Framegen v2.6.3 (`extension/src/engine.js`)
 * for FreeMikuFans Electron + WebGPU singleton engine management.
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

import * as adapters from './videoSource.js'

// Internal network sizes per Quality rung. The engine clamps them to the frame.
export const SIZES = Object.freeze({
  288: [512, 288],
  360: [640, 352],
  480: [848, 480],
  720: [1280, 720],
  1080: [1920, 1088],
})

export const INPUT_SLOTS = 12
export const OUTPUT_SLOTS = 8
export const MODEL = 'fg2'
export const LIGHT_MODEL = 'fg2s'

const FIT_LINES = 480
const PRECISE_LINES = 800
const STAGE_TTL_MS = 24 * 3600 * 1000
const KERNELS_PER_FRAME = 2

// Scene cuts at mean cell difference > 90/765 so fast anime motion is not misclassified as cuts
export const SCENE_CUT = 90 / 765
export const HELD_FRAMES = Object.freeze({ mean: 2.5 / 765, max: 45 / 765 })

const STORAGE_KEYS = Object.freeze({
  TUNE: 'fmf_framegen_tune',
  STAGE: 'fmf_framegen_stage',
  KERNELS: 'fmf_framegen_kernels',
})

const MODEL_FILES = Object.freeze({
  [MODEL]: Object.freeze({
    graph: ['graph2.json'],
    manifest: ['flyhighfg2.json'],
    weights: ['flyhighfg2.bin'],
  }),
  [LIGHT_MODEL]: Object.freeze({
    graph: ['graph2s.json', 'graph2_s.json'],
    manifest: ['flyhighfg2s.json', 'flyhighfg2_s.json'],
    weights: ['flyhighfg2s.bin', 'flyhighfg2_s.bin'],
  }),
})

const DEFAULT_KERNELS = Object.freeze([
  'age_tiles', 'anchor_edges', 'anchor_motion', 'anchor_raise', 'anchor_spread', 'avgpool',
  'binary', 'blendmix', 'chcopy', 'chcopy_odd', 'classify', 'classify_cells', 'classify_move',
  'classify_sum', 'contrail_feats', 'contrail_gate', 'contrail_k', 'contrail_save', 'contrail_tau',
  'convex', 'film', 'fine_a', 'fine_b', 'gmatch', 'grad', 'interp', 'keep_static',
  'keep_static_age', 'keep_static_age_tex', 'keep_static_change_tex', 'keep_static_lock',
  'keep_static_near', 'luma', 'pack_maps', 'pack_maps_pick', 'photo_stats', 'pick_cols',
  'pick_rows', 'pin_stats', 'render_static', 'render_tex', 'sad', 'skreduce', 'static_mask_bits',
  'tconv', 'tconv32', 'tex_down', 'tex_down_h', 'tex_down_sep', 'tex_down_v', 'tex_in', 'tex_out',
  'unary', 'warp',
])

const SOFTWARE_ADAPTER_RE = /swiftshader|microsoft basic render|llvmpipe|software|warp/i

/**
 * @param {{ iterations: number, lines: number }} stage
 * @param {number} height
 * @returns {boolean}
 */
function belowFit(stage, height) {
  return stage.iterations === 0 && stage.lines < Math.min(FIT_LINES, height)
}

/**
 * @param {string} key
 * @param {any} fallback
 * @returns {any}
 */
function readLocalJson(key, fallback) {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (!raw) {
      return fallback
    }
    const parsed = JSON.parse(raw)
    return parsed !== null && parsed !== undefined ? parsed : fallback
  } catch {
    return fallback
  }
}

/**
 * @param {string} key
 * @param {any} value
 */
function writeLocalJson(key, value) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
  } catch {
    // Storage unavailable or quota exceeded
  }
}

export const tuneStore = {
  cache: {},
  loaded: false,
  async load() {
    const parsed = readLocalJson(STORAGE_KEYS.TUNE, {})
    this.cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    this.loaded = true
  },
  get(key) {
    return this.cache[key] || null
  },
  async put(key, value) {
    if (!this.loaded) {
      await this.load()
    }
    this.cache[key] = value
    writeLocalJson(STORAGE_KEYS.TUNE, this.cache)
  },
}

export const stageStore = {
  cache: {},
  loaded: false,
  async load() {
    const parsed = readLocalJson(STORAGE_KEYS.STAGE, {})
    this.cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    this.loaded = true
  },
  get(key) {
    const entry = this.cache[key]
    return entry && Date.now() - entry.at < STAGE_TTL_MS ? entry : null
  },
  async put(key, value) {
    if (!this.loaded) {
      await this.load()
    }
    this.cache[key] = value
    writeLocalJson(STORAGE_KEYS.STAGE, this.cache)
  },
}

export const kernelStore = {
  names: null,
  async load() {
    if (this.names) {
      return this.names
    }
    const stored = readLocalJson(STORAGE_KEYS.KERNELS, [])
    const extras = Array.isArray(stored) ? stored.filter(item => typeof item === 'string') : []
    this.names = [...new Set([...DEFAULT_KERNELS, ...extras])]
    return this.names
  },
  async remember(compiled) {
    if (!Array.isArray(compiled) || compiled.length === 0) {
      return
    }
    const names = await this.load()
    const fresh = compiled.filter(k => typeof k === 'string' && !names.includes(k))
    if (fresh.length === 0) {
      return
    }
    names.push(...fresh)
    writeLocalJson(
      STORAGE_KEYS.KERNELS,
      names.filter(k => !DEFAULT_KERNELS.includes(k))
    )
  },
}

const nextFrame = () => new Promise((resolve) => {
  const timer = setTimeout(resolve, 50)
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(() => {
      clearTimeout(timer)
      resolve()
    })
  }
})

/**
 * Discrete Intel Arc cards carry an A/B model number or HPG architecture; integrated
 * GPUs inside CPUs do not.
 *
 * @param {string} name
 * @returns {boolean}
 */
export function isIntegrated(name) {
  return /intel|iris|uhd|graphics 6|vega|radeon\(tm\) graphics|apu/i.test(name) &&
    !/nvidia|geforce|rtx|gtx|radeon rx|gen-12hp|xe-?2?-?hpg|arc(?:\(tm\))? [ab]\d/i.test(name)
}

/**
 * Fallback WebGL renderer string lookup when WebGPU adapter metadata is sparse.
 *
 * @returns {string}
 */
export function webglRenderer() {
  try {
    if (typeof document === 'undefined') {
      return ''
    }
    const gl = document.createElement('canvas').getContext('webgl', { powerPreference: 'high-performance' })
    if (!gl) {
      return ''
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '')
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return name
  } catch {
    return ''
  }
}

/**
 * Extracts a clean display GPU name from an ANGLE/WebGL renderer string.
 *
 * @param {string} renderer
 * @returns {string}
 */
export function rendererName(renderer) {
  if (!renderer) {
    return ''
  }
  if (/or similar/i.test(renderer)) {
    const vendor = [
      ['NVIDIA', /nvidia|geforce/i],
      ['AMD', /amd|radeon/i],
      ['Intel', /intel/i],
      ['Apple', /apple/i],
    ].find(([, re]) => re.test(renderer))
    return vendor ? `${vendor[0]} GPU` : ''
  }
  const inside = /^ANGLE \([^,]*, (.*)$/.exec(renderer)?.[1] ?? renderer
  return inside.replace(/ (?:\(0x[0-9a-f]+\) ?)?(?:Direct3D|OpenGL|Vulkan|Metal|vs_\d).*$/i, '').trim()
}

/**
 * Normalizes an IPC file payload into a `Uint8Array`, or `null` when missing/empty.
 *
 * @param {any} raw
 * @returns {Uint8Array | null}
 */
function toUint8Array(raw) {
  if (!raw) {
    return null
  }
  const payload = raw instanceof Uint8Array || raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)
    ? raw
    : raw.data
  if (!payload) {
    return null
  }
  if (payload instanceof Uint8Array) {
    return payload.byteLength > 0 ? payload : null
  }
  if (payload instanceof ArrayBuffer) {
    return payload.byteLength > 0 ? new Uint8Array(payload) : null
  }
  if (ArrayBuffer.isView(payload)) {
    return payload.byteLength > 0
      ? new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength)
      : null
  }
  return null
}

/**
 * Reads an allowlisted Framegen engine/weight file via Electron main-process IPC.
 *
 * @param {string} filename
 * @returns {Promise<Uint8Array | null>}
 */
export async function readFramegenModelFile(filename) {
  const ftElectron = globalThis.window?.ftElectron
  if (!ftElectron || typeof ftElectron.framegenModelReadFile !== 'function') {
    return null
  }
  try {
    const raw = await ftElectron.framegenModelReadFile(filename)
    return toUint8Array(raw)
  } catch {
    return null
  }
}

/**
 * Reads the first available filename from a candidate list (handles exact upstream names
 * with graceful fallback).
 *
 * @param {readonly string[]} candidates
 * @returns {Promise<Uint8Array | null>}
 */
async function readFirstAvailableModelFile(candidates) {
  for (const name of candidates) {
    const bytes = await readFramegenModelFile(name)
    if (bytes) {
      return bytes
    }
  }
  return null
}

/**
 * Checks whether the Framegen engine and weights are installed locally.
 *
 * @returns {Promise<{ installed: boolean, version: string | null, status: any }>}
 */
export async function isFramegenModelInstalled() {
  const ftElectron = globalThis.window?.ftElectron
  if (!ftElectron || typeof ftElectron.framegenModelStatus !== 'function') {
    return { installed: false, version: null, status: null }
  }
  try {
    const status = await ftElectron.framegenModelStatus()
    return {
      installed: Boolean(status?.installed),
      version: typeof status?.version === 'string' ? status.version : null,
      status: status || null,
    }
  } catch {
    return { installed: false, version: null, status: null }
  }
}

/**
 * @typedef {{
 *   available: boolean,
 *   hasWebGpu: boolean,
 *   hasAdapter: boolean,
 *   isSoftwareFallback: boolean,
 *   hwAccelDisabled: boolean,
 *   hasF16: boolean,
 *   f16: boolean,
 *   isIntegrated: boolean,
 *   gpuName: string,
 *   adapterName: string,
 *   backendClass: string,
 *   hdrSupported: boolean,
 *   reason: string | null
 * }} FramegenGpuCapabilities
 */

/** @type {FramegenGpuCapabilities | null} */
let cachedGpuCapabilities = null

/**
 * Runs a lightweight pre-flight GPU capability check without compiling WASM or loading weights.
 * Rejects when hardware acceleration is disabled, WebGPU is unavailable, no adapter exists,
 * or Chromium falls back to a software renderer (SwiftShader / Basic Render).
 *
 * @param {{ forceRefresh?: boolean }} [options]
 * @returns {Promise<FramegenGpuCapabilities>}
 */
export async function probeFramegenGpuCapabilities({ forceRefresh = false } = {}) {
  if (!forceRefresh && cachedGpuCapabilities) {
    return cachedGpuCapabilities
  }

  let hdrSupported
  try {
    hdrSupported = Boolean(globalThis.window?.matchMedia?.('(dynamic-range: high)')?.matches)
  } catch {
    hdrSupported = false
  }

  const base = {
    available: false,
    hasWebGpu: false,
    hasAdapter: false,
    isSoftwareFallback: false,
    hwAccelDisabled: false,
    hasF16: false,
    f16: false,
    isIntegrated: false,
    gpuName: '',
    adapterName: '',
    backendClass: 'unavailable',
    hdrSupported,
    reason: null,
  }

  // 1. Check Electron hardware acceleration setting first
  const ftElectron = globalThis.window?.ftElectron
  if (ftElectron && typeof ftElectron.getDisableHardwareAcceleration === 'function') {
    try {
      const disabled = await ftElectron.getDisableHardwareAcceleration()
      if (disabled) {
        cachedGpuCapabilities = {
          ...base,
          hwAccelDisabled: true,
          reason: 'hardware-acceleration-disabled',
        }
        return cachedGpuCapabilities
      }
    } catch {
      // Continue probing navigator.gpu
    }
  }

  // 2. Check navigator.gpu availability
  if (typeof navigator === 'undefined' || !navigator.gpu) {
    cachedGpuCapabilities = {
      ...base,
      reason: 'no-webgpu',
    }
    return cachedGpuCapabilities
  }

  // 3. Request high-performance WebGPU adapter
  let adapter
  try {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
  } catch {
    adapter = null
  }

  if (!adapter) {
    cachedGpuCapabilities = {
      ...base,
      hasWebGpu: true,
      reason: 'no-adapter',
    }
    return cachedGpuCapabilities
  }

  const info = adapter.info || {}
  const rawName = info.description ||
    [info.vendor, info.architecture, info.device].filter(Boolean).join(' ')
  const fallbackName = rendererName(webglRenderer())
  const gpuName = rawName || fallbackName || 'WebGPU Adapter'

  const isFallback = Boolean(
    adapter.isFallbackAdapter ||
    info.isFallbackAdapter ||
    SOFTWARE_ADAPTER_RE.test(rawName) ||
    (!rawName && SOFTWARE_ADAPTER_RE.test(fallbackName))
  )

  if (isFallback) {
    cachedGpuCapabilities = {
      ...base,
      hasWebGpu: true,
      hasAdapter: true,
      isSoftwareFallback: true,
      gpuName,
      adapterName: gpuName,
      reason: 'software-adapter',
    }
    return cachedGpuCapabilities
  }

  const hasF16 = Boolean(adapter.features?.has('shader-f16'))
  const integrated = isIntegrated(gpuName)

  cachedGpuCapabilities = {
    available: true,
    hasWebGpu: true,
    hasAdapter: true,
    isSoftwareFallback: false,
    hwAccelDisabled: false,
    hasF16,
    f16: hasF16,
    isIntegrated: integrated,
    gpuName,
    adapterName: gpuName,
    backendClass: hasF16 ? 'webgpu-f16' : 'portable-f32',
    hdrSupported,
    reason: null,
  }
  return cachedGpuCapabilities
}

/**
 * Wraps the FlyHigh WebGPU/WASM `FhEngine`, its loaded models, and cached kernel compilation
 * state so they survive `FtShakaVideoPlayer` remounts across videos and multi-P switches.
 */
export class EngineBackend {
  /**
   * @param {any} mod
   * @param {typeof adapters} adapterLib
   * @param {any} engine
   * @param {(filename: string) => Promise<Uint8Array | null>} readModelFile
   * @param {FramegenGpuCapabilities} capabilities
   */
  constructor(mod, adapterLib, engine, readModelFile, capabilities) {
    this.kind = 'engine'
    this.freed = false
    this.mod = mod
    this.adapters = adapterLib
    this.engine = engine
    this.readModelFile = readModelFile
    this.capabilities = capabilities
    this.models = {}
    this.modelLoading = {}
    this.device = engine.device()
    this.info = engine.info()
    this.hidden = !capabilities.gpuName
    this.name = capabilities.gpuName || rendererName(webglRenderer()) || this.info.name || 'unknown GPU'
    this.class = this.info.class || capabilities.backendClass
    this.f16 = this.info.class ? this.info.class !== 'portable-f32' : capabilities.hasF16
    this.timestamps = Boolean(this.info.timestamps)
    this.integrated = isIntegrated(this.hidden ? webglRenderer() : this.name)
    this.hdrSupported = Boolean(capabilities.hdrSupported)
    this.nudge = new adapterLib.ReadbackNudge(this.device)
    this.precompiled = false
    this.precompilePromise = null
  }

  get model() {
    return this.models[MODEL] || this.models[LIGHT_MODEL] || null
  }

  /**
   * @param {'fg2' | 'fg2s'} [id]
   * @returns {Promise<any>}
   */
  loadModel(id = MODEL) {
    if (this.models[id]) {
      return Promise.resolve(this.models[id])
    }
    if (!this.modelLoading[id]) {
      const files = MODEL_FILES[id] || MODEL_FILES[MODEL]
      this.modelLoading[id] = Promise.all([
        readFirstAvailableModelFile(files.weights),
        readFirstAvailableModelFile(files.manifest),
        readFirstAvailableModelFile(files.graph),
      ]).then(([weightsBytes, manifestBytes, graphBytes]) => {
        if (this.freed) {
          throw new Error('Framegen GPU backend was replaced')
        }
        if (!weightsBytes || !manifestBytes || !graphBytes) {
          const err = new Error(`Missing Framegen model files for ${id}`)
          err.code = 'not-installed'
          throw err
        }
        const decoder = new TextDecoder()
        const manifestText = decoder.decode(manifestBytes)
        const graphText = decoder.decode(graphBytes)
        this.models[id] = this.engine.loadModel(graphText, manifestText, weightsBytes)
        return this.models[id]
      }).finally(() => {
        delete this.modelLoading[id]
      })
    }
    return this.modelLoading[id]
  }

  /**
   * Ensures required model(s) are loaded and remembered kernels are precompiled once
   * on the singleton backend so subsequent videos warm-start in <50 ms.
   *
   * @param {{ quality?: 'auto' | 'fg2' | 'fg2s', onProgress?: (done: number, total: number) => void }} [options]
   * @returns {Promise<void>}
   */
  async prepareInterpolation({ quality = 'auto', onProgress = () => {} } = {}) {
    await Promise.all([
      tuneStore.loaded ? null : tuneStore.load(),
      stageStore.loaded ? null : stageStore.load(),
    ])

    const wantsLight = quality === LIGHT_MODEL ||
      (quality === 'auto' && (this.integrated || this.needsLight(stageStore)))
    const wantsFull = quality === MODEL || (quality === 'auto' && !this.integrated)

    await Promise.all([
      wantsFull ? this.loadModel(MODEL) : null,
      wantsLight ? this.loadModel(LIGHT_MODEL) : null,
    ])

    if (this.freed) {
      return
    }

    if (!this.precompiled) {
      if (!this.precompilePromise) {
        this.precompilePromise = this.precompile(onProgress)
          .then(() => {
            if (!this.freed) {
              this.precompiled = true
            }
          })
          .catch((err) => {
            console.warn('[Framegen] Kernel precompile skipped:', err)
          })
          .finally(() => {
            this.precompilePromise = null
          })
      }
      await this.precompilePromise
    }
  }

  /**
   * Selects FlyHighFG2 or FlyHighFG2s based on user quality preference, GPU type,
   * and remembered stage history.
   *
   * @param {{ height: number, width: number, integrated?: boolean, quality?: string }} spec
   * @param {typeof stageStore} stages
   * @returns {'fg2' | 'fg2s'}
   */
  modelFor(spec, stages) {
    if (spec.quality === LIGHT_MODEL) {
      return LIGHT_MODEL
    }
    if (spec.quality === MODEL) {
      return MODEL
    }
    if (spec.integrated) {
      return LIGHT_MODEL
    }
    const kept = stages.get(this.stageKey({ ...spec, model: MODEL }))
    return kept && belowFit(kept, spec.height) ? LIGHT_MODEL : MODEL
  }

  /**
   * @param {typeof stageStore} stages
   * @returns {boolean}
   */
  needsLight(stages) {
    const prefix = `stage2|${this.name}|`
    return Object.keys(stages.cache).some((key) => {
      const kept = key.startsWith(prefix) && stages.get(key)
      return Boolean(kept) && belowFit(kept, Number(key.slice(key.lastIndexOf('x') + 1)))
    })
  }

  /**
   * @param {{ model: string, width: number, height: number, res: number, video?: boolean, fixed?: boolean, integrated?: boolean, quality?: string }} spec
   * @param {{ iterations: number, internal: [number, number] } | null} stage
   * @returns {boolean}
   */
  outgrown(spec, stage) {
    return spec.quality !== MODEL &&
      spec.model === MODEL &&
      this.autoStage(spec) &&
      Boolean(stage) &&
      belowFit({ iterations: stage.iterations, lines: stage.internal[1] }, spec.height)
  }

  /**
   * @param {any} spec
   */
  sessionOptions(spec) {
    if (this.autoStage(spec)) {
      const known = spec.stage?.iterations
      const full = spec.stage?.lines > PRECISE_LINES
      return {
        width: spec.width,
        height: spec.height,
        internal: 'auto',
        k: 0,
        preciseMotion: known === 0 || spec.model === LIGHT_MODEL ? false : 'auto',
        ...(known >= 2 && !full ? { preciseIterations: known } : {}),
        repair: spec.repair,
        render: spec.render,
        staticProtection: spec.guard,
        nearestSource: true,
        fastRender: true,
        linearT: true,
        tune: spec.tune || null,
      }
    }
    const [rw, rh] = SIZES[spec.res] || SIZES[480]
    const iw = Math.min(rw, spec.width)
    const ih = Math.min(rh, spec.height)
    const fast = !spec.video && (iw < spec.width || ih < spec.height)
    return {
      width: spec.width,
      height: spec.height,
      internal: [iw, ih],
      k: 1,
      repair: spec.repair,
      render: spec.render,
      staticProtection: spec.guard,
      nearestSource: true,
      fastRender: fast,
      linearT: fast,
      tune: spec.tune || null,
    }
  }

  /**
   * @param {any} spec
   */
  streamOptions(spec) {
    return {
      mode: spec.video ? 'video' : 'realtime',
      cadence: Boolean(spec.video),
      sceneCut: { threshold: SCENE_CUT },
      heldFrames: spec.held ? HELD_FRAMES : null,
      inputs: INPUT_SLOTS,
      outputs: OUTPUT_SLOTS,
    }
  }

  /**
   * @param {any} spec
   * @returns {boolean}
   */
  autoStage(spec) {
    return !spec.fixed &&
      !spec.integrated &&
      !this.adapters.FIREFOX &&
      spec.res === 480 &&
      !spec.video &&
      Math.max(spec.width, spec.height) > 960
  }

  /**
   * @param {any} spec
   * @returns {string}
   */
  stageKey(spec) {
    return `${spec.model === LIGHT_MODEL ? 'stage2s' : 'stage2'}|${this.name}|${spec.width}x${spec.height}`
  }

  /**
   * @param {any} spec
   * @returns {string}
   */
  tuneKey(spec) {
    const opts = this.sessionOptions(spec)
    const internal = Array.isArray(opts.internal) ? `${opts.internal[0]}x${opts.internal[1]}` : opts.internal
    return `${spec.model === LIGHT_MODEL ? 'fh2s' : 'fh2'}|${this.name}|${internal}|${opts.width}x${opts.height}`
  }

  /**
   * @param {any} spec
   */
  modelOf(spec) {
    const id = spec.model || MODEL
    const model = this.models[id]
    if (!model) {
      throw new Error(`Framegen model ${id} is not loaded`)
    }
    return model
  }

  /**
   * @param {any} spec
   */
  openStream(spec) {
    return this.engine.stream(this.modelOf(spec), this.sessionOptions(spec), this.streamOptions(spec))
  }

  /**
   * @param {boolean} [slowPresent]
   */
  pacerDefaults(slowPresent = false) {
    return this.adapters.pacerDefaults(slowPresent)
  }

  /**
   * @param {any} options
   */
  createPacer(options) {
    return new this.mod.FhPacer(options)
  }

  /**
   * @param {any} spec
   */
  async autotune(spec) {
    const table = await this.engine.autotune(this.modelOf(spec), { ...this.sessionOptions(spec), tune: null })
    return table || null
  }

  /**
   * @param {any} stream
   */
  warmUp(stream) {
    return this.adapters.warmUp(this.device, stream)
  }

  report() {
    return this.engine.report()
  }

  /**
   * Precompiles remembered WGSL compute kernels asynchronously off the main thread.
   *
   * @param {(done: number, total: number) => void} [onProgress]
   */
  async precompile(onProgress = () => {}) {
    const names = await kernelStore.load()
    if (this.engine.kernelSource && !this.adapters.FIREFOX) {
      await Promise.all(names.map((name) => {
        const kernel = this.engine.kernelSource(name)
        if (!kernel) {
          return null
        }
        const module = this.device.createShaderModule({ label: name, code: kernel.code })
        return this.device.createComputePipelineAsync({
          label: name,
          layout: 'auto',
          compute: { module, entryPoint: kernel.entry },
        }).catch(() => null)
      }))
    }
    for (let i = 0; i < names.length; i += KERNELS_PER_FRAME) {
      if (this.freed) {
        return
      }
      onProgress(i, names.length)
      if (this.engine.precompile(names.slice(i, i + KERNELS_PER_FRAME))) {
        await this.device.queue.onSubmittedWorkDone()
        await nextFrame()
      }
    }
  }

  rememberKernels() {
    try {
      return kernelStore.remember(this.engine.compiledKernels())
    } catch {
      return Promise.resolve()
    }
  }

  free() {
    if (this.freed) {
      return
    }
    this.freed = true
    this.precompiled = false
    this.precompilePromise = null
    this.nudge?.hold(false)
    for (const model of Object.values(this.models)) {
      try { model.free() } catch {}
    }
    this.models = {}
    this.modelLoading = {}
    try { this.engine.free() } catch {}
  }
}

/** @type {EngineBackend | null} */
let singletonBackend = null
/** @type {Promise<EngineBackend> | null} */
let singletonBackendPromise = null
let engineGeneration = 0

/** @type {Set<(reason: string) => void>} */
const resetListeners = new Set()

/**
 * Registers a callback invoked when the singleton engine resets (e.g. model update/delete
 * or GPU device loss) so active overlays dispose per-video streams cleanly.
 *
 * @param {(reason: string) => void} listener
 * @returns {() => void}
 */
export function subscribeFramegenEngineReset(listener) {
  resetListeners.add(listener)
  return () => {
    resetListeners.delete(listener)
  }
}

/**
 * @param {string} reason
 */
function notifyResetListeners(reason) {
  for (const listener of resetListeners) {
    try {
      listener(reason)
    } catch (err) {
      console.warn('[Framegen] Engine reset listener error:', err)
    }
  }
}

/**
 * Returns the module-level singleton `EngineBackend`, loading `flyhigh_web.js` and
 * `flyhigh_web_bg.wasm` from `userData/models/framegen/` via Blob URL so the runtime,
 * WASM binary, and weights stay atomically version-locked and OTA-updatable.
 *
 * @returns {Promise<EngineBackend>}
 */
export async function getFramegenEngine() {
  if (singletonBackend && !singletonBackend.freed) {
    return singletonBackend
  }
  if (singletonBackendPromise) {
    return singletonBackendPromise
  }

  const gen = ++engineGeneration
  singletonBackendPromise = (async () => {
    const caps = await probeFramegenGpuCapabilities()
    if (!caps.available) {
      const err = new Error(`Framegen WebGPU unavailable: ${caps.reason || 'unknown'}`)
      err.code = caps.reason || 'unavailable'
      throw err
    }

    const installInfo = await isFramegenModelInstalled()
    if (!installInfo.installed) {
      const err = new Error('Framegen engine/models are not installed')
      err.code = 'not-installed'
      throw err
    }

    const [jsBytes, wasmBytes] = await Promise.all([
      readFramegenModelFile('flyhigh_web.js'),
      readFramegenModelFile('flyhigh_web_bg.wasm'),
    ])
    if (!jsBytes || !wasmBytes) {
      const err = new Error('Framegen engine files could not be read')
      err.code = 'not-installed'
      throw err
    }

    const blob = new Blob([jsBytes], { type: 'text/javascript' })
    const blobUrl = URL.createObjectURL(blob)
    let mod
    try {
      mod = await import(/* webpackIgnore: true */ blobUrl)
    } finally {
      URL.revokeObjectURL(blobUrl)
    }

    if (typeof mod?.default !== 'function' || typeof mod?.FhEngine?.create !== 'function') {
      throw new Error('Invalid flyhigh_web.js module export')
    }

    await mod.default({ module_or_path: wasmBytes })
    const engine = await mod.FhEngine.create({})

    if (gen !== engineGeneration) {
      try { engine.free() } catch {}
      throw new Error('Framegen engine initialization was superseded')
    }

    const backend = new EngineBackend(mod, adapters, engine, readFramegenModelFile, caps)
    singletonBackend = backend

    if (backend.device?.lost) {
      backend.device.lost.then((info) => {
        if (singletonBackend !== backend) {
          return
        }
        console.warn('[Framegen] WebGPU device lost:', info?.reason || 'unknown', info?.message || '')
        singletonBackend = null
        cachedGpuCapabilities = null
        backend.free()
        notifyResetListeners('device-lost')
      }).catch(() => {})
    }

    return backend
  })().finally(() => {
    singletonBackendPromise = null
  })

  return singletonBackendPromise
}

/**
 * Disposes the cached singleton `EngineBackend` and clears capability caches.
 * Must be called whenever the user updates or deletes Framegen models in Settings.
 */
export function resetFramegenEngine() {
  engineGeneration++
  const current = singletonBackend
  singletonBackend = null
  singletonBackendPromise = null
  cachedGpuCapabilities = null
  notifyResetListeners('reset')
  if (current) {
    current.free()
  }
}
