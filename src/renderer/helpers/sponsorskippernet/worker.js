/**
 * Dedicated Module Web Worker for Local Offline SponsorSkipperNet v1.6.0 Inference
 *
 * Dynamically loads `onnxruntime-web` JSPI from `static/ort/` (single-threaded WASM + WebGPU,
 * requiring zero COOP/COEP headers), caches ONNX sessions across videos (0 reload overhead),
 * runs 30s overlapping SenseVoice encoder -> 4.0 Hz pooling -> 1200s sliding-window SponsorHead
 * -> `sponsorDecoder.js`, and emits progressive segment/progress updates.
 *
 * Adapted from SponsorSkipperNet v1.6.0 `extension/src/offscreen/engine.ts`.
 * Copyright (c) 2026 SponsorSkipperNet Contributors (MIT License).
 */

import {
  ACOUSTIC_FEAT_DIM,
  FBANK_FRAME_LENGTH_SAMPLES,
  FBANK_SAMPLE_RATE,
  computeAcousticBoundaryFeaturesSlice,
  extractSenseVoiceFrontendWithFbank,
  parseCmvnJson,
} from './fbank.js'
import {
  MODEL_CATEGORIES,
  POS_FEAT_DIM,
  SENSEVOICE_HIDDEN_DIM,
  SPONSOR_V2_HZ,
  SPONSOR_V2_STEP_SEC,
  accumulateEncoderOutputToGrid,
  buildOverlappingSubChunkPlan,
  buildPositionFeatures,
  decodeSegmentsFromProbs,
  downsample4HzTo1Hz,
  findContainingRange,
  forwardBackwardFillRows,
  getTotalScannedSeconds,
  mergeTimeRanges,
  stabilizeStreamingSegments,
  toNormalizedSponsorSegments,
} from './sponsorDecoder.js'

const NUM_CLASSES = MODEL_CATEGORIES.length
const MAX_WINDOW_SEC = 1200
const CATCH_UP_BUFFER_SEC = 120
const CATCH_UP_MAX_COOLDOWN_MS = 1200
const MAX_CHUNK_COOLDOWN_MS = 15000

const THROTTLE_PRESETS = {
  fast: { targetSpeed: 0, maxDutyCycle: 1.0, forceWasm: false },
  full: { targetSpeed: 0, maxDutyCycle: 1.0, forceWasm: false },
  balanced: { targetSpeed: 12, maxDutyCycle: 0.5, forceWasm: false },
  quiet: { targetSpeed: 5, maxDutyCycle: 0.2, forceWasm: false },
  eco: { targetSpeed: 3, maxDutyCycle: 0.25, forceWasm: true },
}

let ort = null
let ortLoadPromise = null
let configuredOrtBaseUrl = ''

let cachedEncoderBytes = null
let cachedHeadBytes = null
let cmvnStats = null

let encoderSession = null
let encoderBackend = 'unknown'
let encoderPreference = null

let headSession = null
let headBackend = 'unknown'
let headPreference = null
let headIsV2 = true

let activeBackend = 'unknown'
let webGpuRuntimeFailed = false

let inferenceQueue = Promise.resolve()
const cancelledJobs = new Set()
const jobAbortControllers = new Map()
const jobStates = new Map()

/**
 * Resolve ORT static directory URL with trailing slash.
 *
 * @param {string | undefined} rawBaseUrl
 * @returns {string}
 */
function normalizeOrtBaseUrl(rawBaseUrl) {
  let resolved
  if (typeof rawBaseUrl === 'string' && rawBaseUrl.trim()) {
    resolved = rawBaseUrl.trim()
  } else {
    resolved = new URL('./static/ort/', self.location.href).href
  }
  return resolved.endsWith('/') ? resolved : `${resolved}/`
}

/**
 * Dynamically import `onnxruntime-web` JSPI (preferred) or WebGPU bundle from `static/ort/`.
 *
 * @param {string | undefined} rawBaseUrl
 */
async function ensureOrtLoaded(rawBaseUrl) {
  if (ort) return ort
  if (ortLoadPromise) return ortLoadPromise

  const base = normalizeOrtBaseUrl(rawBaseUrl || configuredOrtBaseUrl)
  configuredOrtBaseUrl = base

  ortLoadPromise = (async () => {
    const candidates = [
      { file: 'ort.jspi.bundle.min.mjs', isJspi: true },
      { file: 'ort.webgpu.bundle.min.mjs', isJspi: false },
    ]

    let lastErr = null
    for (const candidate of candidates) {
      const moduleUrl = `${base}${candidate.file}`
      try {
        const imported = await import(/* webpackIgnore: true */ moduleUrl)
        const runtime = imported?.InferenceSession ? imported : imported?.default
        if (!runtime || typeof runtime.InferenceSession?.create !== 'function') {
          throw new Error(`Invalid ONNX Runtime module exported from ${candidate.file}`)
        }

        if (runtime.env) {
          runtime.env.logLevel = 'error'
        }
        if (runtime.env?.wasm) {
          if (candidate.isJspi) {
            runtime.env.wasm.wasmPaths = {
              mjs: `${base}ort-wasm-simd-threaded.jspi.mjs`,
              wasm: `${base}ort-wasm-simd-threaded.jspi.wasm`,
            }
          } else {
            runtime.env.wasm.wasmPaths = base
          }
          runtime.env.wasm.numThreads = 1
          runtime.env.wasm.proxy = false
        }

        ort = runtime
        return ort
      } catch (err) {
        lastErr = err
      }
    }

    ortLoadPromise = null
    throw lastErr || new Error(`Failed to load onnxruntime-web from ${base}`)
  })()

  return ortLoadPromise
}

/**
 * @returns {Promise<boolean>}
 */
async function isWebGpuAvailable() {
  try {
    const gpu = globalThis.navigator?.gpu
    if (!gpu || typeof gpu.requestAdapter !== 'function') {
      return false
    }
    const adapter = await gpu.requestAdapter()
    return adapter !== null
  } catch {
    return false
  }
}

/**
 * @param {any} session
 */
async function safeReleaseSession(session) {
  if (!session) return
  try {
    await session.release()
  } catch {
    // Best-effort cleanup
  }
}

/**
 * @param {any} tensor
 */
function safeDisposeTensor(tensor) {
  if (!tensor) return
  try {
    if (typeof tensor.dispose === 'function') {
      tensor.dispose()
    }
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Create an ONNX Runtime session with `'auto'` (WebGPU -> WASM fallback), `'webgpu'`, or `'wasm'`.
 *
 * @param {Uint8Array} modelBytes
 * @param {'auto' | 'webgpu' | 'wasm'} preference
 * @param {string} label
 * @returns {Promise<{ session: any, backend: 'webgpu' | 'wasm' }>}
 */
async function createSessionWithFallback(modelBytes, preference, label) {
  const runtime = await ensureOrtLoaded(configuredOrtBaseUrl)

  if (preference === 'wasm') {
    const session = await runtime.InferenceSession.create(modelBytes, {
      executionProviders: ['wasm'],
      logSeverityLevel: 3,
    })
    return { session, backend: 'wasm' }
  }

  if (preference === 'webgpu') {
    const hasGpu = await isWebGpuAvailable()
    if (!hasGpu) {
      throw new Error(`WebGPU is unavailable for ${label}. Switch backend to Auto or WASM in Settings.`)
    }
    const session = await runtime.InferenceSession.create(modelBytes, {
      executionProviders: ['webgpu'],
      logSeverityLevel: 3,
    })
    return { session, backend: 'webgpu' }
  }

  // 'auto': try WebGPU first with seamless fallback to CPU WASM
  let webgpuError = null
  if (!webGpuRuntimeFailed && (await isWebGpuAvailable())) {
    try {
      const session = await runtime.InferenceSession.create(modelBytes, {
        executionProviders: ['webgpu'],
        logSeverityLevel: 3,
      })
      return { session, backend: 'webgpu' }
    } catch (err) {
      webgpuError = err
      const errText = err instanceof Error ? err.message : String(err)
      console.warn(`[SponsorSkipperNet] WebGPU session creation failed for ${label}, falling back to WASM:`, err)
      if (
        errText.includes('initializeWebAssembly') ||
        errText.includes('initWasm') ||
        errText.includes('.wasm')
      ) {
        throw err
      }
      webGpuRuntimeFailed = true
    }
  }

  try {
    const session = await runtime.InferenceSession.create(modelBytes, {
      executionProviders: ['wasm'],
      logSeverityLevel: 3,
    })
    return { session, backend: 'wasm' }
  } catch (wasmErr) {
    if (webgpuError) {
      const gMsg = webgpuError instanceof Error ? webgpuError.message : String(webgpuError)
      const wMsg = wasmErr instanceof Error ? wasmErr.message : String(wasmErr)
      throw new Error(`WebGPU failed (${gMsg}); WASM fallback failed (${wMsg})`, { cause: wasmErr })
    }
    throw wasmErr
  }
}

/**
 * @param {any} session
 * @returns {boolean} True if V2 4 Hz head (has `acoustic_feats` input)
 */
function validateSponsorHeadSession(session) {
  const inputs = new Set(session.inputNames || [])
  const outputs = new Set(session.outputNames || [])
  const missingInputs = ['feats', 'pos_feats', 'mask'].filter((name) => !inputs.has(name))
  if (missingInputs.length > 0) {
    throw new Error(`Invalid SponsorSkipperNet head: missing inputs ${missingInputs.join(', ')}`)
  }
  if (!outputs.has('frame_probs')) {
    throw new Error('Invalid SponsorSkipperNet head: missing frame_probs output')
  }
  return inputs.has('acoustic_feats')
}

/**
 * @param {'auto' | 'webgpu' | 'wasm'} preference
 */
async function ensureEncoderSession(preference) {
  if (!cachedEncoderBytes) {
    throw new Error('SponsorSkipperNet encoder weights are not initialized in worker')
  }
  const effectiveMatch =
    encoderSession &&
    encoderPreference === preference &&
    !(preference === 'auto' && webGpuRuntimeFailed && encoderBackend === 'webgpu')

  if (effectiveMatch) {
    activeBackend = encoderBackend
    return encoderSession
  }

  await safeReleaseSession(encoderSession)
  encoderSession = null
  encoderBackend = 'unknown'
  encoderPreference = null

  const created = await createSessionWithFallback(cachedEncoderBytes, preference, 'SenseVoice Encoder')
  encoderSession = created.session
  encoderBackend = created.backend
  encoderPreference = preference
  activeBackend = created.backend
  return encoderSession
}

/**
 * @param {'auto' | 'webgpu' | 'wasm'} preference
 */
async function ensureHeadSession(preference) {
  if (!cachedHeadBytes) {
    throw new Error('SponsorSkipperNet head weights are not initialized in worker')
  }
  const effectiveMatch =
    headSession &&
    headPreference === preference &&
    !(preference === 'auto' && webGpuRuntimeFailed && headBackend === 'webgpu')

  if (effectiveMatch) {
    if (activeBackend === 'unknown') activeBackend = headBackend
    return headSession
  }

  await safeReleaseSession(headSession)
  headSession = null
  headBackend = 'unknown'
  headPreference = null
  headIsV2 = true

  const created = await createSessionWithFallback(cachedHeadBytes, preference, 'SponsorSkipperNet Head')
  let isV2
  try {
    isV2 = validateSponsorHeadSession(created.session)
  } catch (err) {
    await safeReleaseSession(created.session)
    throw err
  }

  headSession = created.session
  headBackend = created.backend
  headPreference = preference
  headIsV2 = isV2
  if (activeBackend === 'unknown' || !encoderSession) {
    activeBackend = created.backend
  }
  return headSession
}

/**
 * Resolve effective backend preference (forcing WASM in `'eco'` mode).
 *
 * @param {string} backend
 * @param {string} throttleMode
 * @returns {'auto' | 'webgpu' | 'wasm'}
 */
function resolveBackendPreference(backend, throttleMode) {
  if (throttleMode === 'eco') return 'wasm'
  if (backend === 'webgpu' || backend === 'wasm') return backend
  return 'auto'
}

/**
 * Compute cooldown sleep duration (ms) between 30s encoder chunks for `throttleMode`.
 *
 * @param {number} chunkAudioSec
 * @param {number} elapsedMs
 * @param {string} throttleMode
 * @param {number} scannedSecSoFar
 * @returns {number}
 */
function computeChunkCooldownMs(chunkAudioSec, elapsedMs, throttleMode, scannedSecSoFar) {
  const preset = THROTTLE_PRESETS[throttleMode] || THROTTLE_PRESETS.quiet
  if (preset.targetSpeed <= 0 && preset.maxDutyCycle >= 1) {
    return 0
  }

  const safeElapsed = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0)
  const safeAudioSec = Math.max(0, Number.isFinite(chunkAudioSec) ? chunkAudioSec : 0)
  const paceSleepMs =
    preset.targetSpeed > 0 && safeAudioSec > 0
      ? (safeAudioSec / preset.targetSpeed) * 1000 - safeElapsed
      : 0
  const dutySleepMs = preset.maxDutyCycle < 1 ? safeElapsed * (1 / preset.maxDutyCycle - 1) : 0

  let sleepMs = Math.max(0, paceSleepMs, dutySleepMs)
  if (scannedSecSoFar < CATCH_UP_BUFFER_SEC) {
    sleepMs = Math.min(sleepMs, CATCH_UP_MAX_COOLDOWN_MS)
  }
  return Math.min(Math.round(sleepMs), MAX_CHUNK_COOLDOWN_MS)
}

/**
 * @param {number} ms
 * @param {AbortSignal} signal
 */
function sleepCooldown(ms, signal) {
  if (ms <= 0 || signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const onAbort = () => {
      globalThis.clearTimeout(timer)
      resolve()
    }
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Ensure a job's 4.0 Hz feature grid has capacity for at least `requiredBins`.
 *
 * @param {any} job
 * @param {number} requiredBins
 */
function ensureJobGridCapacity(job, requiredBins) {
  const needed = Math.max(SPONSOR_V2_HZ, Math.ceil(requiredBins))
  if (needed <= job.capacityBins) return

  const nextCap = Math.max(needed, Math.ceil(job.capacityBins * 1.25))
  const nextFeats = new Float32Array(nextCap * SENSEVOICE_HIDDEN_DIM)
  nextFeats.set(job.feats4Hz, 0)
  const nextAcoustic = new Float32Array(nextCap * ACOUSTIC_FEAT_DIM)
  nextAcoustic.set(job.acoustic4Hz, 0)
  const nextMask = new Uint8Array(nextCap)
  nextMask.set(job.filledMask4Hz, 0)

  job.capacityBins = nextCap
  job.feats4Hz = nextFeats
  job.acoustic4Hz = nextAcoustic
  job.filledMask4Hz = nextMask
}

/**
 * Run a single 30s SenseVoice encoder chunk with runtime WebGPU -> WASM fallback on `'auto'`.
 *
 * @param {{ current: any }} sessionRef
 * @param {'auto' | 'webgpu' | 'wasm'} preference
 * @param {{ feats: Float32Array, numFrames: number, featDim: number }} fe
 * @param {AbortSignal} signal
 */
async function runEncoderChunkWithFallback(sessionRef, preference, fe, signal) {
  const execute = async (session) => {
    const speechTensor = new ort.Tensor('float32', fe.feats, [1, fe.numFrames, fe.featDim])
    const lengthsTensor = new ort.Tensor('int32', Int32Array.from([fe.numFrames]), [1])
    let encTensor
    try {
      const outputs = await session.run({
        speech: speechTensor,
        speech_lengths: lengthsTensor,
      })
      encTensor = outputs.encoder_out || outputs[session.outputNames[0]]
      if (!encTensor) {
        throw new Error('SenseVoice encoder returned empty output')
      }
      const encCopy = new Float32Array(encTensor.data)
      const dims = encTensor.dims || []
      const outFrames = dims.length >= 2 ? Number(dims[1]) : fe.numFrames
      const hiddenDim = dims.length >= 3 ? Number(dims[2]) : SENSEVOICE_HIDDEN_DIM
      return { encCopy, outFrames, hiddenDim }
    } finally {
      safeDisposeTensor(speechTensor)
      safeDisposeTensor(lengthsTensor)
      safeDisposeTensor(encTensor)
    }
  }

  try {
    return await execute(sessionRef.current)
  } catch (err) {
    if (preference === 'auto' && encoderBackend === 'webgpu' && !signal.aborted) {
      console.warn('[SponsorSkipperNet] WebGPU encoder execution failed, falling back to WASM:', err)
      webGpuRuntimeFailed = true
      sessionRef.current = await ensureEncoderSession(preference)
      return execute(sessionRef.current)
    }
    throw err
  }
}

/**
 * Run a single SponsorHead pass on `numSteps` bins.
 *
 * @param {any} session
 * @param {boolean} isV2
 * @param {Float32Array} feats
 * @param {Float32Array | null} acoustic
 * @param {number} numSteps
 * @param {number} offsetSec
 * @param {number} totalDuration
 * @param {number} stepSec
 */
async function runSingleHeadWindowPass(
  session,
  isV2,
  feats,
  acoustic,
  numSteps,
  offsetSec,
  totalDuration,
  stepSec
) {
  const posFeats = buildPositionFeatures(numSteps, offsetSec, totalDuration, stepSec)
  const mask = new Float32Array(numSteps)
  mask.fill(1.0)

  const featsTensor = new ort.Tensor('float32', feats, [1, numSteps, SENSEVOICE_HIDDEN_DIM])
  const posTensor = new ort.Tensor('float32', posFeats, [1, numSteps, POS_FEAT_DIM])
  const maskTensor = new ort.Tensor('float32', mask, [1, numSteps])
  let acousticTensor

  const feeds = {
    feats: featsTensor,
    pos_feats: posTensor,
    mask: maskTensor,
  }
  if (isV2 && acoustic) {
    acousticTensor = new ort.Tensor('float32', acoustic, [1, numSteps, ACOUSTIC_FEAT_DIM])
    feeds.acoustic_feats = acousticTensor
  }

  let frameTensor
  let boundaryTensor
  let offsetTensor
  let videoTensor

  try {
    const outputs = await session.run(feeds)
    frameTensor = outputs.frame_probs
    boundaryTensor = outputs.boundary_probs
    offsetTensor = outputs.offset_preds
    videoTensor = outputs.video_probs

    if (!frameTensor) {
      throw new Error('SponsorSkipperNet head returned no frame_probs output')
    }

    return {
      frameProbs: new Float32Array(frameTensor.data),
      boundaryProbs: boundaryTensor ? new Float32Array(boundaryTensor.data) : null,
      offsetPreds: offsetTensor ? new Float32Array(offsetTensor.data) : null,
      videoProbs: videoTensor ? new Float32Array(videoTensor.data) : null,
    }
  } finally {
    safeDisposeTensor(featsTensor)
    safeDisposeTensor(acousticTensor)
    safeDisposeTensor(posTensor)
    safeDisposeTensor(maskTensor)
    safeDisposeTensor(frameTensor)
    safeDisposeTensor(boundaryTensor)
    safeDisposeTensor(offsetTensor)
    safeDisposeTensor(videoTensor)
  }
}

/**
 * Run SponsorHead across arbitrarily long videos using a 1200s sliding window
 * (0.75 stride, linear edge feathering 0.05 -> 1.0, element-wise max `video_probs`).
 *
 * @param {any} session
 * @param {boolean} isV2
 * @param {Float32Array} feats
 * @param {Float32Array | null} acoustic
 * @param {number} numSteps
 * @param {number} offsetSec
 * @param {number} totalDuration
 * @param {number} stepSec
 * @param {AbortSignal} signal
 */
async function runSlidingWindowHead(
  session,
  isV2,
  feats,
  acoustic,
  numSteps,
  offsetSec,
  totalDuration,
  stepSec,
  signal
) {
  const maxWinSteps = Math.round(MAX_WINDOW_SEC / stepSec)
  if (numSteps <= maxWinSteps) {
    return runSingleHeadWindowPass(
      session,
      isV2,
      feats,
      acoustic,
      numSteps,
      offsetSec,
      totalDuration,
      stepSec
    )
  }

  const strideSteps = Math.max(1, Math.round(maxWinSteps * 0.75))
  const starts = []
  let cur = 0
  while (cur < numSteps) {
    if (cur + maxWinSteps >= numSteps) {
      starts.push(Math.max(0, numSteps - maxWinSteps))
      break
    }
    starts.push(cur)
    cur += strideSteps
  }

  const fpAcc = new Float32Array(numSteps * NUM_CLASSES)
  const bpAcc = new Float32Array(numSteps * NUM_CLASSES * 2)
  const offAcc = new Float32Array(numSteps * NUM_CLASSES * 2)
  const wAcc = new Float32Array(numSteps)
  const vpMax = new Float32Array(NUM_CLASSES)
  let sawBoundary = false
  let sawOffset = false
  let sawVideo = false

  const fade = Math.max(1, Math.floor((maxWinSteps - strideSteps) / 2))

  for (let wIdx = 0; wIdx < starts.length; wIdx++) {
    if (signal.aborted) break
    const s0 = starts[wIdx]
    const s1 = Math.min(numSteps, s0 + maxWinSteps)
    const wLen = s1 - s0

    const subFeats = feats.slice(s0 * SENSEVOICE_HIDDEN_DIM, s1 * SENSEVOICE_HIDDEN_DIM)
    const subAc =
      isV2 && acoustic
        ? acoustic.slice(s0 * ACOUSTIC_FEAT_DIM, s1 * ACOUSTIC_FEAT_DIM)
        : null

    const out = await runSingleHeadWindowPass(
      session,
      isV2,
      subFeats,
      subAc,
      wLen,
      offsetSec + s0 * stepSec,
      totalDuration,
      stepSec
    )

    if (out.boundaryProbs) sawBoundary = true
    if (out.offsetPreds) sawOffset = true
    if (out.videoProbs) {
      sawVideo = true
      for (let c = 0; c < NUM_CLASSES; c++) {
        if (out.videoProbs[c] > vpMax[c]) vpMax[c] = out.videoProbs[c]
      }
    }

    for (let i = 0; i < wLen; i++) {
      let w = 1.0
      if (wIdx > 0 && i < fade) {
        w = 0.05 + (0.95 * i) / Math.max(1, fade - 1)
      } else if (wIdx < starts.length - 1 && i >= wLen - fade) {
        const tailPos = wLen - 1 - i
        w = 0.05 + (0.95 * tailPos) / Math.max(1, fade - 1)
      }

      const gIdx = s0 + i
      wAcc[gIdx] += w
      const dstC = gIdx * NUM_CLASSES
      const srcC = i * NUM_CLASSES
      for (let c = 0; c < NUM_CLASSES; c++) {
        fpAcc[dstC + c] += out.frameProbs[srcC + c] * w
      }

      if (out.boundaryProbs) {
        const dstB = dstC * 2
        const srcB = srcC * 2
        for (let k = 0; k < NUM_CLASSES * 2; k++) {
          bpAcc[dstB + k] += out.boundaryProbs[srcB + k] * w
        }
      }
      if (out.offsetPreds) {
        const dstO = dstC * 2
        const srcO = srcC * 2
        for (let k = 0; k < NUM_CLASSES * 2; k++) {
          offAcc[dstO + k] += out.offsetPreds[srcO + k] * w
        }
      }
    }
  }

  for (let i = 0; i < numSteps; i++) {
    const invW = 1.0 / Math.max(wAcc[i], 1e-6)
    const baseC = i * NUM_CLASSES
    for (let c = 0; c < NUM_CLASSES; c++) {
      fpAcc[baseC + c] *= invW
    }
    if (sawBoundary) {
      const baseB = baseC * 2
      for (let k = 0; k < NUM_CLASSES * 2; k++) {
        bpAcc[baseB + k] *= invW
      }
    }
    if (sawOffset) {
      const baseO = baseC * 2
      for (let k = 0; k < NUM_CLASSES * 2; k++) {
        offAcc[baseO + k] *= invW
      }
    }
  }

  return {
    frameProbs: fpAcc,
    boundaryProbs: sawBoundary ? bpAcc : null,
    offsetPreds: sawOffset ? offAcc : null,
    videoProbs: sawVideo ? vpMax : null,
  }
}

/**
 * Run SponsorHead + decoder + streaming stabilizer on a contiguous scanned island.
 *
 * @param {any} job
 * @param {number} islandStartSec
 * @param {number} islandEndSec
 * @param {boolean} isFinalPass
 * @param {AbortSignal} signal
 */
async function predictOnIsland(job, islandStartSec, islandEndSec, isFinalPass, signal) {
  if (signal.aborted || islandEndSec <= islandStartSec) {
    return toNormalizedSponsorSegments(job.stabilizedSegments, {
      videoId: job.videoId,
      cid: job.cid,
      totalDuration: job.totalDuration,
    })
  }

  let b0 = Math.max(0, Math.floor(islandStartSec * SPONSOR_V2_HZ))
  let b1 = Math.min(job.capacityBins, Math.ceil(islandEndSec * SPONSOR_V2_HZ))
  while (b0 < b1 && job.filledMask4Hz[b0] === 0) b0++
  while (b1 > b0 && job.filledMask4Hz[b1 - 1] === 0) b1--

  const t4 = b1 - b0
  if (t4 <= 0) {
    return toNormalizedSponsorSegments(job.stabilizedSegments, {
      videoId: job.videoId,
      cid: job.cid,
      totalDuration: job.totalDuration,
    })
  }

  const sliceFeats4Hz = job.feats4Hz.slice(
    b0 * SENSEVOICE_HIDDEN_DIM,
    b1 * SENSEVOICE_HIDDEN_DIM
  )
  const sliceAcoustic4Hz = job.acoustic4Hz.slice(
    b0 * ACOUSTIC_FEAT_DIM,
    b1 * ACOUSTIC_FEAT_DIM
  )
  const maskFloat = new Float32Array(t4)
  let hasGap = false
  for (let i = 0; i < t4; i++) {
    const v = job.filledMask4Hz[b0 + i]
    maskFloat[i] = v
    if (v === 0) hasGap = true
  }
  if (hasGap) {
    const maskCopy = new Float32Array(maskFloat)
    forwardBackwardFillRows(sliceFeats4Hz, maskFloat, t4, SENSEVOICE_HIDDEN_DIM)
    forwardBackwardFillRows(sliceAcoustic4Hz, maskCopy, t4, ACOUSTIC_FEAT_DIM)
  }

  let session = await ensureHeadSession(job.backendPreference)
  const offsetSec = b0 * SPONSOR_V2_STEP_SEC
  const totalDuration = Math.max(job.totalDuration, b1 * SPONSOR_V2_STEP_SEC)

  const runPass = async (activeSession) => {
    if (headIsV2) {
      const out = await runSlidingWindowHead(
        activeSession,
        true,
        sliceFeats4Hz,
        sliceAcoustic4Hz,
        t4,
        offsetSec,
        totalDuration,
        SPONSOR_V2_STEP_SEC,
        signal
      )
      return decodeSegmentsFromProbs({
        frameProbs: out.frameProbs,
        numSeconds: t4,
        boundaryProbs: out.boundaryProbs,
        offsetPreds: out.offsetPreds,
        videoProbs: out.videoProbs,
        offsetSec,
        totalDuration,
        stepSec: SPONSOR_V2_STEP_SEC,
        sponsorThreshold: job.sponsorThreshold,
        otherThreshold: job.otherThreshold,
      })
    }

    const pooled1Hz = downsample4HzTo1Hz(sliceFeats4Hz, t4, SENSEVOICE_HIDDEN_DIM)
    const out = await runSlidingWindowHead(
      activeSession,
      false,
      pooled1Hz.feats1Hz,
      null,
      pooled1Hz.numSeconds,
      offsetSec,
      totalDuration,
      1.0,
      signal
    )
    return decodeSegmentsFromProbs({
      frameProbs: out.frameProbs,
      numSeconds: pooled1Hz.numSeconds,
      boundaryProbs: out.boundaryProbs,
      videoProbs: out.videoProbs,
      offsetSec,
      totalDuration,
      stepSec: 1.0,
      sponsorThreshold: job.sponsorThreshold,
      otherThreshold: job.otherThreshold,
    })
  }

  let rawSegments
  try {
    rawSegments = await runPass(session)
  } catch (err) {
    if (job.backendPreference === 'auto' && headBackend === 'webgpu' && !signal.aborted) {
      console.warn('[SponsorSkipperNet] WebGPU head execution failed, falling back to WASM:', err)
      webGpuRuntimeFailed = true
      session = await ensureHeadSession(job.backendPreference)
      rawSegments = await runPass(session)
    } else {
      throw err
    }
  }

  const stabilized = stabilizeStreamingSegments({
    existing: job.stabilizedSegments,
    incoming: rawSegments,
    islandStart: offsetSec,
    islandEnd: b1 * SPONSOR_V2_STEP_SEC,
    totalDuration,
    isFinalPass,
  })
  job.stabilizedSegments = stabilized

  return toNormalizedSponsorSegments(stabilized, {
    videoId: job.videoId,
    cid: job.cid,
    totalDuration,
  })
}

/**
 * Enqueue an async worker step sequentially so ONNX sessions are never run concurrently.
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
function enqueueTask(fn) {
  const next = inferenceQueue.then(fn, fn)
  inferenceQueue = next.catch(() => {})
  return next
}

/**
 * Handle one-time worker initialization with transferred model buffers.
 *
 * @param {any} msg
 */
async function handleInit(msg) {
  try {
    configuredOrtBaseUrl = normalizeOrtBaseUrl(msg.ortBaseUrl)
    await ensureOrtLoaded(configuredOrtBaseUrl)

    cachedEncoderBytes = new Uint8Array(msg.encoderBytes)
    cachedHeadBytes = new Uint8Array(msg.headBytes)
    cmvnStats = parseCmvnJson(msg.cmvnBytes)

    const pref = resolveBackendPreference(msg.backend || 'auto', msg.throttleMode || 'quiet')
    await ensureEncoderSession(pref)
    await ensureHeadSession(pref)

    self.postMessage({
      type: 'init-done',
      requestId: msg.requestId,
      ok: true,
      backend: activeBackend,
    })
  } catch (err) {
    self.postMessage({
      type: 'init-done',
      requestId: msg.requestId,
      ok: false,
      backend: activeBackend,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * Initialize feature state for a new video scan job.
 *
 * @param {any} msg
 */
function handleStartJob(msg) {
  const {
    jobId,
    videoId,
    cid = 0,
    durationSec = 0,
    backend = 'auto',
    throttleMode = 'quiet',
    sponsorThreshold = 0.85,
    otherThreshold = 0.65,
  } = msg

  cancelledJobs.delete(jobId)
  const ctrl = new AbortController()
  jobAbortControllers.set(jobId, ctrl)

  const initialBins = Math.max(
    SPONSOR_V2_HZ * 60,
    Math.ceil(Math.max(0, Number(durationSec) || 0) * SPONSOR_V2_HZ) + 16
  )

  jobStates.set(jobId, {
    jobId,
    videoId,
    cid,
    totalDuration: Math.max(0, Number(durationSec) || 0),
    backendPreference: resolveBackendPreference(backend, throttleMode),
    throttleMode,
    sponsorThreshold,
    otherThreshold,
    capacityBins: initialBins,
    feats4Hz: new Float32Array(initialBins * SENSEVOICE_HIDDEN_DIM),
    acoustic4Hz: new Float32Array(initialBins * ACOUSTIC_FEAT_DIM),
    filledMask4Hz: new Uint8Array(initialBins),
    scannedRanges: [],
    stabilizedSegments: [],
  })
}

/**
 * Encode one ~60s PCM 16 kHz slice, update the 4.0 Hz feature grid, and run streaming head prediction.
 *
 * @param {any} msg
 */
async function handleEncodeSlice(msg) {
  const {
    jobId,
    pcmBuffer,
    decodeStartSec = 0,
    keepStartSec = 0,
    keepEndSec = Infinity,
    totalDuration = 0,
    sliceIndex = 0,
    totalSlices = 1,
  } = msg

  const job = jobStates.get(jobId)
  const ctrl = jobAbortControllers.get(jobId)
  if (!job || !ctrl || cancelledJobs.has(jobId) || ctrl.signal.aborted) {
    self.postMessage({
      type: 'slice-done',
      jobId,
      sliceIndex,
      ok: false,
      cancelled: true,
      backend: activeBackend,
    })
    return
  }

  try {
    const mono16k = new Float32Array(pcmBuffer)
    const decodedDurSec = mono16k.length / FBANK_SAMPLE_RATE
    if (totalDuration > job.totalDuration) {
      job.totalDuration = totalDuration
    }

    if (mono16k.length < FBANK_FRAME_LENGTH_SAMPLES) {
      self.postMessage({
        type: 'slice-done',
        jobId,
        sliceIndex,
        ok: true,
        filledStartSec: keepStartSec,
        filledEndSec: keepStartSec,
        backend: activeBackend,
      })
      return
    }

    const safeDecodeStart = Math.max(0, decodeStartSec)
    const decodeEndSec = safeDecodeStart + decodedDurSec
    const effKeepStart = Math.max(safeDecodeStart, keepStartSec)
    const effKeepEnd =
      Number.isFinite(keepEndSec) ? Math.min(keepEndSec, decodeEndSec) : decodeEndSec

    if (effKeepEnd <= effKeepStart + 0.05) {
      self.postMessage({
        type: 'slice-done',
        jobId,
        sliceIndex,
        ok: true,
        filledStartSec: effKeepStart,
        filledEndSec: effKeepStart,
        backend: activeBackend,
      })
      return
    }

    const sessionRef = {
      current: await ensureEncoderSession(job.backendPreference),
    }

    const subChunks = buildOverlappingSubChunkPlan(
      mono16k.length,
      FBANK_SAMPLE_RATE,
      safeDecodeStart,
      effKeepStart,
      effKeepEnd
    )

    const keepStartBin = Math.max(0, Math.floor(effKeepStart * SPONSOR_V2_HZ))
    const keepEndBin = Math.max(keepStartBin + 1, Math.ceil(effKeepEnd * SPONSOR_V2_HZ))
    const localLen = keepEndBin - keepStartBin

    const localFeats = new Float32Array(localLen * SENSEVOICE_HIDDEN_DIM)
    const localFeatCounts = new Float32Array(localLen)
    const localAcoustic = new Float32Array(localLen * ACOUSTIC_FEAT_DIM)
    const localAcCounts = new Float32Array(localLen)

    for (let chunkIdx = 0; chunkIdx < subChunks.length; chunkIdx++) {
      if (cancelledJobs.has(jobId) || ctrl.signal.aborted) {
        self.postMessage({
          type: 'slice-done',
          jobId,
          sliceIndex,
          ok: false,
          cancelled: true,
          backend: activeBackend,
        })
        return
      }

      const chunk = subChunks[chunkIdx]
      const chunkT0 = performance.now()
      const subWav = mono16k.subarray(chunk.padStartSample, chunk.padEndSample)
      const fe = extractSenseVoiceFrontendWithFbank(subWav, cmvnStats)
      if (fe.numFrames <= 0) continue

      computeAcousticBoundaryFeaturesSlice(
        subWav,
        fe.fbankData,
        fe.numFbankFrames,
        chunk.padStartSec,
        chunk.keepStartSec,
        chunk.keepEndSec,
        localAcoustic,
        localAcCounts,
        localLen,
        SPONSOR_V2_STEP_SEC,
        keepStartBin
      )

      const { encCopy, outFrames, hiddenDim } = await runEncoderChunkWithFallback(
        sessionRef,
        job.backendPreference,
        fe,
        ctrl.signal
      )

      accumulateEncoderOutputToGrid(
        encCopy,
        outFrames,
        hiddenDim,
        chunk.padStartSec,
        chunk.keepStartSec,
        chunk.keepEndSec,
        localFeats,
        localFeatCounts,
        localLen,
        SPONSOR_V2_STEP_SEC,
        keepStartBin
      )

      if (chunkIdx < subChunks.length - 1) {
        const elapsedMs = performance.now() - chunkT0
        const chunkKeepSec = Math.max(0, chunk.keepEndSec - chunk.keepStartSec)
        const scannedSoFar = getTotalScannedSeconds(job.scannedRanges) + chunkKeepSec
        const cooldownMs = computeChunkCooldownMs(
          chunkKeepSec,
          elapsedMs,
          job.throttleMode,
          scannedSoFar
        )
        if (cooldownMs > 0) {
          await sleepCooldown(cooldownMs, ctrl.signal)
        }
      }
    }

    if (cancelledJobs.has(jobId) || ctrl.signal.aborted) {
      self.postMessage({
        type: 'slice-done',
        jobId,
        sliceIndex,
        ok: false,
        cancelled: true,
        backend: activeBackend,
      })
      return
    }

    for (let i = 0; i < localLen; i++) {
      const c = localFeatCounts[i]
      if (c > 0) {
        const inv = 1.0 / c
        const base = i * SENSEVOICE_HIDDEN_DIM
        for (let d = 0; d < SENSEVOICE_HIDDEN_DIM; d++) {
          localFeats[base + d] *= inv
        }
      }
    }
    forwardBackwardFillRows(localFeats, localFeatCounts, localLen, SENSEVOICE_HIDDEN_DIM)
    forwardBackwardFillRows(localAcoustic, localAcCounts, localLen, ACOUSTIC_FEAT_DIM)

    const filledStartSec = keepStartBin * SPONSOR_V2_STEP_SEC
    const filledEndSec = keepEndBin * SPONSOR_V2_STEP_SEC
    if (filledEndSec > job.totalDuration) {
      job.totalDuration = filledEndSec
    }

    const requiredBins = Math.max(
      keepEndBin,
      Math.ceil(job.totalDuration * SPONSOR_V2_HZ) + 8
    )
    ensureJobGridCapacity(job, requiredBins)
    job.feats4Hz.set(localFeats, keepStartBin * SENSEVOICE_HIDDEN_DIM)
    job.acoustic4Hz.set(localAcoustic, keepStartBin * ACOUSTIC_FEAT_DIM)
    job.filledMask4Hz.fill(1, keepStartBin, keepEndBin)

    job.scannedRanges = mergeTimeRanges(
      [...job.scannedRanges, { start: filledStartSec, end: filledEndSec }],
      job.totalDuration > 0 ? job.totalDuration : Infinity
    )

    const island = findContainingRange(
      0.5 * (filledStartSec + filledEndSec),
      job.scannedRanges,
      1.0
    )

    let segments = []
    if (island) {
      segments = await predictOnIsland(job, island.start, island.end, false, ctrl.signal)
    }

    if (cancelledJobs.has(jobId) || ctrl.signal.aborted) {
      self.postMessage({
        type: 'slice-done',
        jobId,
        sliceIndex,
        ok: false,
        cancelled: true,
        backend: activeBackend,
      })
      return
    }

    const scannedSec = getTotalScannedSeconds(job.scannedRanges)
    const totalSec = Math.max(job.totalDuration, scannedSec, 1)
    const percentBySlices = Math.round(((sliceIndex + 1) / Math.max(1, totalSlices)) * 95)
    const percentByTime = Math.round((scannedSec / totalSec) * 95)
    const percent = Math.max(1, Math.min(95, Math.max(percentBySlices, percentByTime)))

    self.postMessage({
      type: 'progress',
      jobId,
      percent,
      stage: 'inferring',
      backend: activeBackend,
      scannedSec: Math.round(scannedSec * 10) / 10,
      totalSec: Math.round(totalSec * 10) / 10,
    })

    self.postMessage({
      type: 'segments',
      jobId,
      segments,
      isFinal: false,
      backend: activeBackend,
    })

    self.postMessage({
      type: 'slice-done',
      jobId,
      sliceIndex,
      ok: true,
      filledStartSec,
      filledEndSec,
      backend: activeBackend,
    })
  } catch (err) {
    self.postMessage({
      type: 'slice-done',
      jobId,
      sliceIndex,
      ok: false,
      backend: activeBackend,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * Run the final full-island SponsorHead pass (`isFinalPass = true`) removing frontier holdbacks,
 * emit final segments + `job-done`, and free the job's feature buffers.
 *
 * @param {any} msg
 */
async function handleFinishJob(msg) {
  const { jobId, totalDuration = 0 } = msg
  const job = jobStates.get(jobId)
  const ctrl = jobAbortControllers.get(jobId)

  if (!job || !ctrl || cancelledJobs.has(jobId) || ctrl.signal.aborted) {
    cleanupJob(jobId)
    self.postMessage({
      type: 'job-done',
      jobId,
      ok: false,
      cancelled: true,
      segments: [],
      backend: activeBackend,
    })
    return
  }

  try {
    if (totalDuration > job.totalDuration) {
      job.totalDuration = totalDuration
    }

    let finalSegments = []
    if (job.scannedRanges.length > 0) {
      for (const island of job.scannedRanges) {
        if (cancelledJobs.has(jobId) || ctrl.signal.aborted) break
        finalSegments = await predictOnIsland(job, island.start, island.end, true, ctrl.signal)
      }
    }

    if (cancelledJobs.has(jobId) || ctrl.signal.aborted) {
      cleanupJob(jobId)
      self.postMessage({
        type: 'job-done',
        jobId,
        ok: false,
        cancelled: true,
        segments: [],
        backend: activeBackend,
      })
      return
    }

    const totalSec = Math.round(Math.max(job.totalDuration, getTotalScannedSeconds(job.scannedRanges)) * 10) / 10
    cleanupJob(jobId)

    self.postMessage({
      type: 'segments',
      jobId,
      segments: finalSegments,
      isFinal: true,
      backend: activeBackend,
    })

    self.postMessage({
      type: 'progress',
      jobId,
      percent: 100,
      stage: 'done',
      backend: activeBackend,
      scannedSec: totalSec,
      totalSec,
    })

    self.postMessage({
      type: 'job-done',
      jobId,
      ok: true,
      segments: finalSegments,
      backend: activeBackend,
    })
  } catch (err) {
    cleanupJob(jobId)
    self.postMessage({
      type: 'job-done',
      jobId,
      ok: false,
      segments: [],
      backend: activeBackend,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * @param {number | string} jobId
 */
function cleanupJob(jobId) {
  jobStates.delete(jobId)
  const ctrl = jobAbortControllers.get(jobId)
  if (ctrl) {
    ctrl.abort()
    jobAbortControllers.delete(jobId)
  }
}

/**
 * Release all cached ONNX sessions and buffers.
 */
async function handleDispose() {
  for (const jobId of jobStates.keys()) {
    cancelledJobs.add(jobId)
    cleanupJob(jobId)
  }
  await safeReleaseSession(encoderSession)
  await safeReleaseSession(headSession)
  encoderSession = null
  headSession = null
  encoderBackend = 'unknown'
  headBackend = 'unknown'
  encoderPreference = null
  headPreference = null
  activeBackend = 'unknown'
  cachedEncoderBytes = null
  cachedHeadBytes = null
  cmvnStats = null
}

self.addEventListener('message', (event) => {
  const msg = event.data
  if (!msg || typeof msg !== 'object') return

  switch (msg.type) {
    case 'init':
      enqueueTask(() => handleInit(msg))
      break
    case 'start-job':
      enqueueTask(async () => handleStartJob(msg))
      break
    case 'encode-slice':
      enqueueTask(() => handleEncodeSlice(msg))
      break
    case 'finish-job':
      enqueueTask(() => handleFinishJob(msg))
      break
    case 'cancel-job':
      cancelledJobs.add(msg.jobId)
      cleanupJob(msg.jobId)
      break
    case 'dispose':
      enqueueTask(() => handleDispose())
      break
    default:
      break
  }
})
