/**
 * SponsorSkipperNet v1.6.0 Renderer Orchestrator & 7-Day IndexedDB Segment Cache
 *
 * Coordinates:
 *   1. Instant 0ms lookup in 7-day IndexedDB cache (`fmf-ssn-cache-v1`).
 *   2. Graceful model availability check via `window.ftElectron.ssnModelStatus()`.
 *   3. Singleton dedicated module Web Worker (`./worker.js`) with one-time zero-copy
 *      model buffer transfer (`ssnModelReadFile`) and cross-video ONNX session caching.
 *   4. Streaming ~60s 16 kHz mono PCM extraction (`audioExtractor.js`) with strict
 *      HTTP Range requests, mirror failover, Akamai 200-OK guard, backpressure,
 *      `AbortSignal` cancellation, and progressive `onProgress` / `onSegments` emission.
 */

import { extractAudioSlices16k } from './audioExtractor.js'
import { applyFullVideoGuardrail } from './sponsorDecoder.js'

const DEFAULT_MODEL_VERSION = 'v1.6.0'
const CACHE_DB_NAME = 'fmf-ssn-cache-v1'
const CACHE_DB_VERSION = 1
const CACHE_STORE_NAME = 'segments'
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

const MODEL_FILE_ENCODER = 'sensevoice_encoder.onnx'
const MODEL_FILE_HEAD = 'sponsor_head.onnx'
const MODEL_FILE_CMVN = 'sensevoice_cmvn.json'

let cacheDbPromise = null
let cacheGeneration = 0

let singletonWorker = null
let workerInitPromise = null
let workerActiveBackend = 'unknown'
let loadedWorkerModelVersion = null
let nextRequestId = 1
let nextJobId = 1

const pendingInitRequests = new Map()
const activeJobs = new Map()

/**
 * Normalize a model version tag for deterministic IndexedDB cache keying.
 * @param {string | null | undefined} version
 * @returns {string}
 */
function normalizeModelVersion(version) {
  const cleaned = typeof version === 'string' ? version.trim() : ''
  return cleaned || DEFAULT_MODEL_VERSION
}

/**
 * Build deterministic IndexedDB cache key for a video/cid/modelVersion/threshold tuple.
 * Keying by the live installed model version automatically invalidates old cached scans
 * after an OTA model update.
 *
 * @param {string} videoId
 * @param {number | string | null | undefined} cid
 * @param {string} modelVersion
 * @param {number} sponsorThreshold
 * @param {number} otherThreshold
 * @returns {string}
 */
function buildCacheKey(videoId, cid, modelVersion, sponsorThreshold, otherThreshold) {
  const version = normalizeModelVersion(modelVersion)
  return `${videoId}:${cid || 0}:${version}:${sponsorThreshold}:${otherThreshold}`
}

/**
 * Open or reuse the `fmf-ssn-cache-v1` IndexedDB database.
 *
 * @returns {Promise<IDBDatabase | null>}
 */
function openCacheDb() {
  if (typeof globalThis.indexedDB === 'undefined') {
    return Promise.resolve(null)
  }
  if (cacheDbPromise) return cacheDbPromise

  cacheDbPromise = new Promise((resolve) => {
    try {
      const req = globalThis.indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(CACHE_STORE_NAME)) {
          const store = db.createObjectStore(CACHE_STORE_NAME, { keyPath: 'cacheKey' })
          store.createIndex('updatedAt', 'updatedAt', { unique: false })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          cacheDbPromise = null
        }
        resolve(db)
      }
      req.onerror = () => {
        cacheDbPromise = null
        resolve(null)
      }
    } catch {
      cacheDbPromise = null
      resolve(null)
    }
  })

  return cacheDbPromise
}

/**
 * Read a non-expired cached scan record from `fmf-ssn-cache-v1`.
 *
 * @param {string} cacheKey
 * @returns {Promise<{ segments: any[], backend: string, updatedAt: number } | null>}
 */
async function readCachedSegments(cacheKey) {
  const db = await openCacheDb()
  if (!db) return null

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CACHE_STORE_NAME, 'readwrite')
      const store = tx.objectStore(CACHE_STORE_NAME)
      const req = store.get(cacheKey)
      req.onsuccess = () => {
        const record = req.result
        if (!record || !Array.isArray(record.segments)) {
          resolve(null)
          return
        }
        const ageMs = Date.now() - (Number(record.updatedAt) || 0)
        if (ageMs >= CACHE_TTL_MS || ageMs < 0) {
          try {
            store.delete(cacheKey)
          } catch {
            // Best-effort expiry cleanup
          }
          resolve(null)
          return
        }
        resolve({
          segments: record.segments,
          backend: record.backend || 'unknown',
          updatedAt: record.updatedAt,
        })
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

/**
 * Persist completed scan results in `fmf-ssn-cache-v1`.
 *
 * @param {{ cacheKey: string, videoId: string, cid: number | string, modelVersion?: string, backend: string, segments: any[] }} entry
 * @param {number} generation
 * @returns {Promise<void>}
 */
async function writeCachedSegments(entry, generation) {
  const db = await openCacheDb()
  if (!db || generation !== cacheGeneration) return

  await new Promise((resolve) => {
    try {
      const tx = db.transaction(CACHE_STORE_NAME, 'readwrite')
      const store = tx.objectStore(CACHE_STORE_NAME)
      store.put({
        cacheKey: entry.cacheKey,
        videoId: entry.videoId,
        cid: entry.cid || 0,
        version: normalizeModelVersion(entry.modelVersion),
        backend: entry.backend || 'unknown',
        segments: entry.segments,
        updatedAt: Date.now(),
      })
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

/**
 * Clear all cached scans or every part and version of one video.
 *
 * @param {string} [videoId]
 * @returns {Promise<void>}
 */
export async function clearSponsorSkipperCache(videoId) {
  // Don't let a scan already in progress repopulate a cleared cache.
  cacheGeneration++
  const db = await openCacheDb()
  if (!db) return

  await new Promise((resolve) => {
    try {
      const tx = db.transaction(CACHE_STORE_NAME, 'readwrite')
      const store = tx.objectStore(CACHE_STORE_NAME)
      if (videoId) {
        // Cache keys start with "<videoId>:". The next delimiter in key order is ";".
        store.delete(IDBKeyRange.bound(`${videoId}:`, `${videoId};`, false, true))
      } else {
        store.clear()
      }
      tx.oncomplete = () => resolve()
      tx.onabort = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** Remove expired results even for videos the user hasn't revisited. */
export async function pruneSponsorSkipperCache() {
  const db = await openCacheDb()
  if (!db) { return }
  const tx = db.transaction(CACHE_STORE_NAME, 'readwrite')
  const index = tx.objectStore(CACHE_STORE_NAME).index('updatedAt')
  const now = Date.now()
  for (const range of [IDBKeyRange.upperBound(now - CACHE_TTL_MS), IDBKeyRange.lowerBound(now, true)]) {
    const request = index.openCursor(range)
    request.onsuccess = () => {
      const cursor = request.result
      if (cursor) {
        cursor.delete()
        cursor.continue()
      }
    }
  }
  await new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

/**
 * Normalize a Uint8Array / ArrayBuffer returned over Electron IPC into a tightly sized
 * standalone ArrayBuffer suitable for zero-copy `postMessage` transfer.
 *
 * @param {ArrayBuffer | ArrayBufferView | null | undefined} raw
 * @returns {ArrayBuffer | null}
 */
function toTransferableArrayBuffer(raw) {
  if (!raw) return null
  if (raw instanceof ArrayBuffer) {
    return raw.byteLength > 0 ? raw : null
  }
  if (ArrayBuffer.isView(raw)) {
    if (raw.byteLength <= 0) return null
    if (raw.byteOffset === 0 && raw.byteLength === raw.buffer.byteLength) {
      return raw.buffer
    }
    return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
  }
  return null
}

/**
 * Terminate and reset the singleton worker (e.g., after model update, deletion, or crash)
 * so new model weights load cleanly on the next scan with no app restart required.
 */
export function disposeSponsorSkipperWorker() {
  if (singletonWorker) {
    try {
      singletonWorker.postMessage({ type: 'dispose' })
    } catch {
      // Ignore postMessage failures during teardown
    }
    try {
      singletonWorker.terminate()
    } catch {
      // Best-effort cleanup
    }
  }
  singletonWorker = null
  workerInitPromise = null
  workerActiveBackend = 'unknown'
  loadedWorkerModelVersion = null

  for (const pending of pendingInitRequests.values()) {
    pending.reject(new Error('SponsorSkipperNet worker disposed'))
  }
  pendingInitRequests.clear()

  for (const job of activeJobs.values()) {
    job.onWorkerCrash?.(new Error('SponsorSkipperNet worker disposed'))
  }
  activeJobs.clear()
}

/**
 * Reset (terminate) the cached SponsorSkipperNet Web Worker after model updates or deletion
 * so updated ONNX weights are picked up immediately without restarting the application.
 */
export function resetSponsorSkipperWorker() {
  disposeSponsorSkipperWorker()
}

/**
 * Handle inbound messages from the singleton SponsorSkipperNet inference worker.
 *
 * @param {MessageEvent} event
 */
function handleWorkerMessage(event) {
  const msg = event.data
  if (!msg || typeof msg !== 'object') return

  if (msg.backend && msg.backend !== 'unknown') {
    workerActiveBackend = msg.backend
  }

  if (msg.type === 'init-done') {
    const pending = pendingInitRequests.get(msg.requestId)
    if (!pending) return
    pendingInitRequests.delete(msg.requestId)
    if (msg.ok) {
      pending.resolve(msg.backend || 'unknown')
    } else {
      pending.reject(new Error(msg.error || 'SponsorSkipperNet worker initialization failed'))
    }
    return
  }

  const job = activeJobs.get(msg.jobId)
  if (!job || job.cancelled) {
    return
  }

  switch (msg.type) {
    case 'progress':
      job.lastPercent = msg.percent ?? job.lastPercent
      job.backend = msg.backend || job.backend
      job.onProgress?.({
        percent: msg.percent,
        stage: msg.stage || 'inferring',
        backend: msg.backend || job.backend || workerActiveBackend,
        scannedSec: msg.scannedSec,
        totalSec: msg.totalSec,
      })
      break

    case 'segments':
      if (Array.isArray(msg.segments)) {
        job.latestSegments = msg.segments
        job.onSegments?.(msg.segments)
      }
      break

    case 'slice-done': {
      const waiter = job.sliceWaiters.get(msg.sliceIndex)
      if (waiter) {
        job.sliceWaiters.delete(msg.sliceIndex)
        waiter.resolve(msg)
      }
      break
    }

    case 'job-done':
      if (job.finishWaiter) {
        const waiter = job.finishWaiter
        job.finishWaiter = null
        waiter.resolve(msg)
      }
      break

    default:
      break
  }
}

/**
 * Spawn and initialize the singleton Web Worker once, transferring the 3 ONNX/CMVN model
 * buffers read from Electron main process (`window.ftElectron.ssnModelReadFile`).
 *
 * @param {string} backend
 * @param {string} throttleMode
 * @returns {Promise<Worker | null>}
 */
async function ensureWorkerInitialized(backend, throttleMode, modelVersion) {
  const targetVersion = normalizeModelVersion(modelVersion)
  if (singletonWorker && loadedWorkerModelVersion && loadedWorkerModelVersion !== targetVersion) {
    resetSponsorSkipperWorker()
  }
  if (singletonWorker && workerInitPromise) {
    await workerInitPromise
    return singletonWorker
  }

  const ftElectron = globalThis.window?.ftElectron
  if (!ftElectron || typeof ftElectron.ssnModelReadFile !== 'function') {
    return null
  }
  if (typeof globalThis.Worker !== 'function') {
    return null
  }

  workerInitPromise = (async () => {
    const [rawEncoder, rawHead, rawCmvn] = await Promise.all([
      ftElectron.ssnModelReadFile(MODEL_FILE_ENCODER),
      ftElectron.ssnModelReadFile(MODEL_FILE_HEAD),
      ftElectron.ssnModelReadFile(MODEL_FILE_CMVN),
    ])

    const encoderBytes = toTransferableArrayBuffer(rawEncoder)
    const headBytes = toTransferableArrayBuffer(rawHead)
    const cmvnBytes = toTransferableArrayBuffer(rawCmvn)

    if (!encoderBytes || !headBytes || !cmvnBytes) {
      throw new Error('One or more SponsorSkipperNet model files could not be read')
    }

    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    worker.addEventListener('message', handleWorkerMessage)
    worker.addEventListener('error', (errEvent) => {
      console.warn('[SponsorSkipperNet] Worker error:', errEvent?.message || errEvent)
      disposeSponsorSkipperWorker()
    })
    singletonWorker = worker

    const requestId = nextRequestId++
    const ortBaseUrl =
      typeof globalThis.window?.location?.href === 'string'
        ? new URL('./static/ort/', globalThis.window.location.href).href
        : './static/ort/'

    await new Promise((resolve, reject) => {
      pendingInitRequests.set(requestId, { resolve, reject })
      worker.postMessage(
        {
          type: 'init',
          requestId,
          ortBaseUrl,
          encoderBytes,
          headBytes,
          cmvnBytes,
          backend,
          throttleMode,
        },
        [encoderBytes, headBytes, cmvnBytes]
      )
    })

    loadedWorkerModelVersion = targetVersion
    return worker
  })()

  try {
    await workerInitPromise
    return singletonWorker
  } catch (err) {
    disposeSponsorSkipperWorker()
    throw err
  }
}

/**
 * Scan a Bilibili video locally using SponsorSkipperNet v1.6.0 (100% offline audio AI).
 *
 * - Checks 7-day IndexedDB cache (`fmf-ssn-cache-v1`) first for instant 0ms hits on re-watch.
 * - Checks `window.ftElectron.ssnModelStatus()` — if models are not installed, returns `[]` cleanly.
 * - Streams ~60s 16 kHz mono PCM slices from `audioScanStream` into the cached singleton Web Worker,
 *   emitting progressive `onProgress` and `onSegments` callbacks, and caches final results.
 * - Cleanly cancels and ignores stale job updates when `signal` aborts.
 *
 * @param {{
 *   videoId: string,
 *   cid?: number | string | null,
 *   durationSec?: number,
 *   audioScanStream: {
 *     urls: string[],
 *     initRange?: string | { start: number, end: number } | null,
 *     indexRange?: string | { start: number, end: number } | null,
 *     bandwidth?: number,
 *     mimeType?: string,
 *     codecs?: string,
 *     id?: number,
 *   } | null,
 *   backend?: 'auto' | 'webgpu' | 'wasm',
 *   throttleMode?: 'quiet' | 'balanced' | 'fast' | 'full' | 'eco',
 *   cacheEnabled?: boolean,
 *   sponsorThreshold?: number,
 *   otherThreshold?: number,
 *   signal?: AbortSignal,
 *   onProgress?: (progress: {
 *     percent: number,
 *     stage: 'cache' | 'init' | 'fetching' | 'decoding' | 'inferring' | 'done' | 'skipped' | 'cancelled' | 'error',
 *     backend: 'webgpu' | 'wasm' | 'unknown',
 *     scannedSec?: number,
 *     totalSec?: number,
 *   }) => void,
 *   onSegments?: (segments: Array<{
 *     uuid: string,
 *     source: 'sponsorSkipper',
 *     category: string,
 *     actionType: 'skip',
 *     startTime: number,
 *     endTime: number,
 *     confidence: number,
 *     fullVideoGuard: boolean,
 *     demotedByFullVideoGuard: boolean,
 *     label: string,
 *   }>) => void,
 * }} options
 * @returns {Promise<Array<{
 *   uuid: string,
 *   source: 'sponsorSkipper',
 *   category: string,
 *   actionType: 'skip',
 *   startTime: number,
 *   endTime: number,
 *   confidence: number,
 *   fullVideoGuard: boolean,
 *   demotedByFullVideoGuard: boolean,
 *   label: string,
 * }>>}
 */
export async function scanVideoWithSponsorSkipperNet({
  videoId,
  cid = 0,
  durationSec = 0,
  audioScanStream,
  backend = 'auto',
  throttleMode = 'quiet',
  cacheEnabled = true,
  sponsorThreshold = 0.85,
  otherThreshold = 0.65,
  signal,
  onProgress,
  onSegments,
} = {}) {
  if (!videoId || signal?.aborted) {
    return []
  }

  const generation = cacheGeneration
  const safeSponsorTh = Number.isFinite(Number(sponsorThreshold)) ? Number(sponsorThreshold) : 0.85
  const safeOtherTh = Number.isFinite(Number(otherThreshold)) ? Number(otherThreshold) : 0.65
  const safeDuration = Number.isFinite(Number(durationSec)) && Number(durationSec) > 0
    ? Number(durationSec)
    : 0

  // 1. Check live model installation & version first (fast local IPC) so cache keys
  //    track the installed `status.version` and updated models invalidate old cached scans.
  const ftElectron = globalThis.window?.ftElectron
  if (!ftElectron || typeof ftElectron.ssnModelStatus !== 'function') {
    onProgress?.({ percent: 0, stage: 'skipped', backend: 'unknown' })
    return []
  }

  let status
  try {
    status = await ftElectron.ssnModelStatus()
  } catch (err) {
    console.warn('[SponsorSkipperNet] Failed to query model status:', err)
    onProgress?.({ percent: 0, stage: 'skipped', backend: 'unknown' })
    return []
  }
  if (signal?.aborted) return []

  if (!status?.installed) {
    if (singletonWorker) {
      resetSponsorSkipperWorker()
    }
    onProgress?.({ percent: 0, stage: 'skipped', backend: 'unknown' })
    return []
  }

  const activeModelVersion = normalizeModelVersion(status.version)
  if (singletonWorker && loadedWorkerModelVersion && loadedWorkerModelVersion !== activeModelVersion) {
    resetSponsorSkipperWorker()
  }

  const cacheKey = buildCacheKey(videoId, cid, activeModelVersion, safeSponsorTh, safeOtherTh)

  // 2. Instant 0ms IndexedDB cache lookup (7-day TTL, version-scoped)
  const cached = cacheEnabled ? await readCachedSegments(cacheKey) : null
  if (signal?.aborted) return []
  if (cached && generation === cacheGeneration) {
    const guarded = applyFullVideoGuardrail(cached.segments, safeDuration)
    onProgress?.({
      percent: 100,
      stage: 'cache',
      backend: cached.backend || workerActiveBackend,
      scannedSec: safeDuration,
      totalSec: safeDuration,
    })
    onSegments?.(guarded)
    return guarded
  }

  if (!audioScanStream || !Array.isArray(audioScanStream.urls) || audioScanStream.urls.length === 0) {
    onProgress?.({ percent: 0, stage: 'skipped', backend: workerActiveBackend })
    return []
  }

  // 3. Lazily spawn & initialize singleton Web Worker (0 model reload overhead on subsequent videos)
  onProgress?.({
    percent: 0,
    stage: 'init',
    backend: workerActiveBackend,
    scannedSec: 0,
    totalSec: safeDuration,
  })

  let worker
  try {
    worker = await ensureWorkerInitialized(backend, throttleMode, activeModelVersion)
  } catch (err) {
    console.warn('[SponsorSkipperNet] Worker initialization failed:', err)
    onProgress?.({ percent: 0, stage: 'error', backend: workerActiveBackend })
    return []
  }
  if (!worker || signal?.aborted) return []

  // 4. Register job & cancellation hook
  const jobId = nextJobId++
  const jobState = {
    jobId,
    cancelled: false,
    finished: false,
    lastPercent: 0,
    backend: workerActiveBackend,
    latestSegments: [],
    onProgress,
    onSegments,
    sliceWaiters: new Map(),
    finishWaiter: null,
    onWorkerCrash: null,
  }
  activeJobs.set(jobId, jobState)

  const cancelJob = () => {
    if (jobState.cancelled || jobState.finished) return
    jobState.cancelled = true
    activeJobs.delete(jobId)
    try {
      worker.postMessage({ type: 'cancel-job', jobId })
    } catch {
      // Ignore if worker already terminated
    }
    for (const waiter of jobState.sliceWaiters.values()) {
      waiter.resolve({ ok: false, cancelled: true })
    }
    jobState.sliceWaiters.clear()
    if (jobState.finishWaiter) {
      const fw = jobState.finishWaiter
      jobState.finishWaiter = null
      fw.resolve({ ok: false, cancelled: true, segments: [] })
    }
  }

  jobState.onWorkerCrash = (err) => {
    jobState.cancelled = true
    for (const waiter of jobState.sliceWaiters.values()) {
      waiter.reject(err)
    }
    jobState.sliceWaiters.clear()
    if (jobState.finishWaiter) {
      const fw = jobState.finishWaiter
      jobState.finishWaiter = null
      fw.reject(err)
    }
  }

  signal?.addEventListener('abort', cancelJob, { once: true })

  let effectiveDuration = safeDuration

  try {
    worker.postMessage({
      type: 'start-job',
      jobId,
      videoId,
      cid,
      durationSec: safeDuration,
      backend,
      throttleMode,
      sponsorThreshold: safeSponsorTh,
      otherThreshold: safeOtherTh,
    })

    // 5. Stream ~60s decoded 16 kHz PCM slices with backpressure
    const slices = extractAudioSlices16k(audioScanStream, {
      durationSec: safeDuration,
      throttleMode,
      signal,
      onStage: (stage) => {
        if (jobState.cancelled || signal?.aborted) return
        if (stage === 'fetching' && jobState.lastPercent === 0) {
          onProgress?.({
            percent: 2,
            stage: 'fetching',
            backend: jobState.backend || workerActiveBackend,
            scannedSec: 0,
            totalSec: effectiveDuration,
          })
        } else if (stage === 'decoding' && jobState.lastPercent <= 2) {
          onProgress?.({
            percent: 4,
            stage: 'decoding',
            backend: jobState.backend || workerActiveBackend,
            scannedSec: 0,
            totalSec: effectiveDuration,
          })
        }
      },
    })

    let sliceCount = 0
    for await (const slice of slices) {
      if (jobState.cancelled || signal?.aborted) {
        break
      }

      if (slice.totalDurationSec > effectiveDuration) {
        effectiveDuration = slice.totalDurationSec
      }

      const pcmBuffer = toTransferableArrayBuffer(slice.pcm16k)
      if (!pcmBuffer) continue

      const sliceDone = new Promise((resolve, reject) => {
        jobState.sliceWaiters.set(slice.sliceIndex, { resolve, reject })
      })

      worker.postMessage(
        {
          type: 'encode-slice',
          jobId,
          pcmBuffer,
          decodeStartSec: slice.decodeStartSec,
          keepStartSec: slice.keepStartSec,
          keepEndSec: slice.keepEndSec,
          totalDuration: effectiveDuration,
          sliceIndex: slice.sliceIndex,
          totalSlices: slice.totalSlices,
          isFinalSlice: slice.isLast,
        },
        [pcmBuffer]
      )

      const sliceRes = await sliceDone
      if (jobState.cancelled || signal?.aborted || sliceRes?.cancelled) {
        break
      }
      if (!sliceRes?.ok) {
        throw new Error(sliceRes?.error || `Worker failed on audio slice #${slice.sliceIndex}`)
      }
      sliceCount++
    }

    if (jobState.cancelled || signal?.aborted) {
      onProgress?.({
        percent: jobState.lastPercent,
        stage: 'cancelled',
        backend: jobState.backend || workerActiveBackend,
      })
      return []
    }

    if (sliceCount === 0) {
      onProgress?.({
        percent: 100,
        stage: 'done',
        backend: jobState.backend || workerActiveBackend,
        scannedSec: 0,
        totalSec: effectiveDuration,
      })
      return []
    }

    // 6. Finalize full-island prediction (removes streaming frontier guard)
    const finishDone = new Promise((resolve, reject) => {
      jobState.finishWaiter = { resolve, reject }
    })
    worker.postMessage({
      type: 'finish-job',
      jobId,
      totalDuration: effectiveDuration,
    })

    const finishRes = await finishDone
    jobState.finished = true
    if (jobState.cancelled || signal?.aborted || finishRes?.cancelled) {
      onProgress?.({
        percent: jobState.lastPercent,
        stage: 'cancelled',
        backend: jobState.backend || workerActiveBackend,
      })
      return []
    }
    if (!finishRes?.ok) {
      throw new Error(finishRes?.error || 'SponsorSkipperNet finalization failed')
    }

    const finalSegments = applyFullVideoGuardrail(
      Array.isArray(finishRes.segments) ? finishRes.segments : jobState.latestSegments,
      effectiveDuration
    )

    // 7. Write final segments to 7-day IndexedDB cache (scoped by activeModelVersion)
    if (cacheEnabled && generation === cacheGeneration) {
      await writeCachedSegments({
        cacheKey,
        videoId,
        cid,
        modelVersion: activeModelVersion,
        backend: finishRes.backend || jobState.backend || workerActiveBackend,
        segments: finalSegments,
      }, generation)
    }

    return finalSegments
  } catch (err) {
    if (err?.name === 'AbortError' || jobState.cancelled || signal?.aborted) {
      onProgress?.({
        percent: jobState.lastPercent,
        stage: 'cancelled',
        backend: jobState.backend || workerActiveBackend,
      })
      return []
    }

    console.warn('[SponsorSkipperNet] Local audio scan failed:', err)
    onProgress?.({
      percent: jobState.lastPercent,
      stage: 'error',
      backend: jobState.backend || workerActiveBackend,
    })
    return jobState.latestSegments
  } finally {
    signal?.removeEventListener('abort', cancelJob)
    // Extraction errors and empty audio streams never reach finish-job.
    cancelJob()
    activeJobs.delete(jobId)
  }
}
