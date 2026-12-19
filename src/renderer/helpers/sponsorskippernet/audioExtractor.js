/**
 * ISO BMFF `sidx`-Guided HTTP Range fMP4 Audio Extractor + 16 kHz Mono OfflineAudioContext Decoder
 *
 * Always sends HTTP `Range` headers (Bilibili CDNs return HTTP 403/567 without Range),
 * guards against Akamai HTTP 200-OK Range bugs with automatic mirror failover,
 * strips `sidx` from `ftyp+moov` before decoding via `OfflineAudioContext.decodeAudioData()`,
 * and yields between ~60s slices according to `throttleMode` so UI & video playback stay smooth.
 *
 * ISO BMFF / sidx parsing adapted from SponsorSkipperNet v1.6.0 `wav.ts` & `prefetch-guesser.ts`.
 * Copyright (c) 2026 SponsorSkipperNet Contributors (MIT License).
 */

import { FBANK_SAMPLE_RATE } from './fbank.js'

const DEFAULT_PROBE_END_BYTE = 16383 // 16 KiB fallback probe when indexRange is absent
const MAX_SIDX_BOX_BYTES = 2 * 1024 * 1024
const DEFAULT_BATCH_DURATION_SEC = 60
const DEFAULT_OVERLAP_ENTRIES = 1
const DEFAULT_MAX_BATCH_BYTES = 8 * 1024 * 1024
const DEFAULT_REQUEST_TIMEOUT_MS = 15000
const FALLBACK_RANGE_CHUNK_BYTES = 512 * 1024

/**
 * Parse a DASH range specification like `'0-836'` or `{ start: 0, end: 836 }`.
 *
 * @param {string | { start?: number, end?: number } | null | undefined} range
 * @returns {{ start: number, end: number } | null}
 */
export function parseDashRange(range) {
  if (!range) return null
  if (typeof range === 'string') {
    const match = /^(\d+)-(\d+)$/.exec(range.trim())
    if (!match) return null
    const start = Number.parseInt(match[1], 10)
    const end = Number.parseInt(match[2], 10)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
    return { start, end }
  }
  if (typeof range === 'object') {
    const start = Number(range.start)
    const end = Number(range.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
    return { start, end }
  }
  return null
}

/**
 * Parse an HTTP `Content-Range` header (e.g. `bytes 0-2712/6270142` or `bytes 0-2712/*`).
 *
 * @param {string | null | undefined} header
 * @returns {{ start: number, end: number, total: number | null } | null}
 */
export function parseContentRangeHeader(header) {
  if (typeof header !== 'string') return null
  const match = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(header.trim())
  if (!match) return null
  const start = Number.parseInt(match[1], 10)
  const end = Number.parseInt(match[2], 10)
  const total = match[3] === '*' ? null : Number.parseInt(match[3], 10)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
  return {
    start,
    end,
    total: total !== null && Number.isFinite(total) ? total : null,
  }
}

/**
 * Read ISO BMFF top-level boxes inside `[start, end)`.
 *
 * @param {DataView} view
 * @param {number} start
 * @param {number} end
 * @returns {Array<{ type: string, offset: number, size: number, headerSize: number }>}
 */
export function readTopLevelBoxes(view, start, end) {
  const boxes = []
  let offset = start
  while (offset + 8 <= end) {
    let size = view.getUint32(offset, false)
    const type = String.fromCharCode(
      view.getUint8(offset + 4),
      view.getUint8(offset + 5),
      view.getUint8(offset + 6),
      view.getUint8(offset + 7)
    )
    let headerSize = 8
    if (size === 1) {
      if (offset + 16 > end) break
      const hi = view.getUint32(offset + 8, false)
      const lo = view.getUint32(offset + 12, false)
      size = hi * 2 ** 32 + lo
      headerSize = 16
    } else if (size === 0) {
      size = end - offset
    }
    if (size < headerSize || offset + size > end) break
    boxes.push({ type, offset, size, headerSize })
    offset += size
  }
  return boxes
}

/**
 * Read `tfdt` base media decode time from a `moof` box.
 *
 * @param {DataView} view
 * @param {{ offset: number, size: number, headerSize: number }} moof
 * @returns {number | null}
 */
export function readMoofBaseDecodeTime(view, moof) {
  const moofEnd = moof.offset + moof.size
  for (const traf of readTopLevelBoxes(view, moof.offset + moof.headerSize, moofEnd)) {
    if (traf.type !== 'traf') continue
    for (const child of readTopLevelBoxes(
      view,
      traf.offset + traf.headerSize,
      traf.offset + traf.size
    )) {
      if (child.type === 'tfdt') {
        const base = child.offset + child.headerSize
        const version = view.getUint8(base)
        if (version === 1 && base + 12 <= moofEnd) {
          const hi = view.getUint32(base + 4, false)
          const lo = view.getUint32(base + 8, false)
          return hi * 2 ** 32 + lo
        }
        if (version === 0 && base + 8 <= moofEnd) {
          return view.getUint32(base + 4, false)
        }
      }
    }
  }
  return null
}

/**
 * Inspect ISO BMFF top-level boxes in a probe buffer to extract a clean `ftyp+moov`
 * init segment (excluding `sidx` so `OfflineAudioContext` decodes cleanly) and detect
 * any truncated `sidx` box extending past the initial probe range.
 *
 * @param {ArrayBuffer | Uint8Array} input
 * @returns {{
 *   hasFtyp: boolean,
 *   hasMoov: boolean,
 *   hasAudio: boolean,
 *   hasVideo: boolean,
 *   hasSidx: boolean,
 *   timescale: number,
 *   initSegment: Uint8Array | null,
 *   sidxDeclaredEnd: number | null,
 * }}
 */
export function inspectIsoBmffTracks(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const topBoxes = readTopLevelBoxes(view, 0, bytes.byteLength)

  const ftyp = topBoxes.find((b) => b.type === 'ftyp')
  const moov = topBoxes.find((b) => b.type === 'moov')
  const sidx = topBoxes.find((b) => b.type === 'sidx')

  let hasAudio = false
  let hasVideo = false
  let audioTimescale = 0
  let fallbackTimescale = 48000

  if (moov) {
    const moovEnd = moov.offset + moov.size
    for (const trak of readTopLevelBoxes(view, moov.offset + moov.headerSize, moovEnd)) {
      if (trak.type !== 'trak') continue
      let trakHandler = ''
      let trakTimescale = 0

      for (const child of readTopLevelBoxes(
        view,
        trak.offset + trak.headerSize,
        trak.offset + trak.size
      )) {
        if (child.type !== 'mdia') continue
        const mdiaEnd = child.offset + child.size
        for (const mdiaChild of readTopLevelBoxes(view, child.offset + child.headerSize, mdiaEnd)) {
          if (mdiaChild.type === 'hdlr') {
            const hPos = mdiaChild.offset + mdiaChild.headerSize + 8
            if (hPos + 4 <= mdiaEnd) {
              trakHandler = String.fromCharCode(
                view.getUint8(hPos),
                view.getUint8(hPos + 1),
                view.getUint8(hPos + 2),
                view.getUint8(hPos + 3)
              )
            }
          } else if (mdiaChild.type === 'mdhd') {
            const base = mdiaChild.offset + mdiaChild.headerSize
            const version = view.getUint8(base)
            if (version === 1 && base + 24 <= mdiaEnd) {
              trakTimescale = view.getUint32(base + 20, false) || 0
            } else if (version === 0 && base + 16 <= mdiaEnd) {
              trakTimescale = view.getUint32(base + 12, false) || 0
            }
          }
        }
      }

      if (trakHandler === 'soun') {
        hasAudio = true
        if (trakTimescale > 0 && audioTimescale === 0) {
          audioTimescale = trakTimescale
        }
      } else if (trakHandler === 'vide') {
        hasVideo = true
      }
      if (trakTimescale > 0 && fallbackTimescale === 48000) {
        fallbackTimescale = trakTimescale
      }
    }
  }

  let initSegment = null
  if (moov) {
    const ftypLen = ftyp ? ftyp.size : 0
    const merged = new Uint8Array(ftypLen + moov.size)
    if (ftyp) {
      merged.set(bytes.subarray(ftyp.offset, ftyp.offset + ftyp.size), 0)
    }
    merged.set(bytes.subarray(moov.offset, moov.offset + moov.size), ftypLen)
    initSegment = merged
  }

  let sidxDeclaredEnd = sidx ? sidx.offset + sidx.size : null
  if (sidxDeclaredEnd === null) {
    const nextOffset =
      topBoxes.length > 0
        ? topBoxes[topBoxes.length - 1].offset + topBoxes[topBoxes.length - 1].size
        : 0
    if (nextOffset + 8 <= bytes.byteLength) {
      let boxSize = view.getUint32(nextOffset, false)
      const boxType = String.fromCharCode(
        view.getUint8(nextOffset + 4),
        view.getUint8(nextOffset + 5),
        view.getUint8(nextOffset + 6),
        view.getUint8(nextOffset + 7)
      )
      if (boxType === 'sidx') {
        if (boxSize === 1 && nextOffset + 16 <= bytes.byteLength) {
          const hi = view.getUint32(nextOffset + 8, false)
          const lo = view.getUint32(nextOffset + 12, false)
          boxSize = hi * 2 ** 32 + lo
        }
        if (boxSize >= 16 && boxSize <= MAX_SIDX_BOX_BYTES) {
          sidxDeclaredEnd = nextOffset + boxSize
        }
      }
    }
  }

  return {
    hasFtyp: Boolean(ftyp),
    hasMoov: Boolean(moov),
    hasAudio,
    hasVideo,
    hasSidx: Boolean(sidx),
    timescale: audioTimescale || fallbackTimescale,
    initSegment,
    sidxDeclaredEnd,
  }
}

/**
 * Parse an ISO/IEC 14496-12 `sidx` (Segment Index) box (v0 and v1).
 *
 * @param {ArrayBuffer | Uint8Array} input
 * @param {number} [bufferBaseByteOffset]
 * @returns {{
 *   version: number,
 *   referenceId: number,
 *   timescale: number,
 *   earliestPresentationTimeSec: number,
 *   firstOffsetBytes: number,
 *   sidxBoxEndOffset: number,
 *   entries: Array<{
 *     index: number,
 *     referenceType: number,
 *     referencedSize: number,
 *     subsegmentDurationSec: number,
 *     startSec: number,
 *     endSec: number,
 *     byteStart: number,
 *     byteEnd: number,
 *   }>,
 * } | null}
 */
export function parseSidxBox(input, bufferBaseByteOffset = 0) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const boxes = readTopLevelBoxes(view, 0, bytes.byteLength)
  const sidx = boxes.find((b) => b.type === 'sidx')
  if (!sidx) return null

  const boxEnd = sidx.offset + sidx.size
  let pos = sidx.offset + sidx.headerSize
  if (pos + 12 > boxEnd) return null

  const version = view.getUint8(pos)
  pos += 4 // version(1) + flags(3)

  const referenceId = view.getUint32(pos, false)
  pos += 4
  const timescale = view.getUint32(pos, false) || 1
  pos += 4

  let earliestPresentationTime
  let firstOffset
  if (version === 0) {
    if (pos + 8 > boxEnd) return null
    earliestPresentationTime = view.getUint32(pos, false)
    pos += 4
    firstOffset = view.getUint32(pos, false)
    pos += 4
  } else if (version === 1) {
    if (pos + 16 > boxEnd) return null
    const eptHi = view.getUint32(pos, false)
    const eptLo = view.getUint32(pos + 4, false)
    earliestPresentationTime = eptHi * 2 ** 32 + eptLo
    pos += 8
    const offHi = view.getUint32(pos, false)
    const offLo = view.getUint32(pos + 4, false)
    firstOffset = offHi * 2 ** 32 + offLo
    pos += 8
  } else {
    return null
  }

  if (pos + 4 > boxEnd) return null
  pos += 2 // reserved
  const referenceCount = view.getUint16(pos, false)
  pos += 2

  const sidxBoxEndOffset = bufferBaseByteOffset + boxEnd
  let byteCursor = sidxBoxEndOffset + firstOffset
  let timeCursor = earliestPresentationTime
  const entries = []

  for (let i = 0; i < referenceCount; i++) {
    if (pos + 12 > boxEnd) break
    const word0 = view.getUint32(pos, false)
    const referenceType = (word0 >>> 31) & 1
    const referencedSize = word0 & 0x7fffffff
    const subsegmentDuration = view.getUint32(pos + 4, false)
    pos += 12 // skip SAP word

    const startSec = timeCursor / timescale
    const durSec = subsegmentDuration / timescale
    const endSec = startSec + durSec
    const byteStart = byteCursor
    const byteEnd = byteCursor + Math.max(1, referencedSize) - 1

    entries.push({
      index: i,
      referenceType,
      referencedSize,
      subsegmentDurationSec: durSec,
      startSec,
      endSec,
      byteStart,
      byteEnd,
    })

    byteCursor += referencedSize
    timeCursor += subsegmentDuration
  }

  return {
    version,
    referenceId,
    timescale,
    earliestPresentationTimeSec: earliestPresentationTime / timescale,
    firstOffsetBytes: firstOffset,
    sidxBoxEndOffset,
    entries,
  }
}

/**
 * Group `sidx` media subsegments into ~60s contiguous byte-range slices with optional
 * 1-subsegment overlap on each side for seamless AAC priming & encoder context.
 *
 * @param {NonNullable<ReturnType<typeof parseSidxBox>>} sidx
 * @param {number} [fromSec]
 * @param {number} [targetBatchSec]
 * @param {number} [maxBatches]
 * @param {number} [overlapEntries]
 * @param {number} [maxBatchBytes]
 */
export function planSidxPrefetchBatches(
  sidx,
  fromSec = 0,
  targetBatchSec = DEFAULT_BATCH_DURATION_SEC,
  maxBatches = Infinity,
  overlapEntries = DEFAULT_OVERLAP_ENTRIES,
  maxBatchBytes = DEFAULT_MAX_BATCH_BYTES
) {
  const mediaEntries = sidx.entries.filter((e) => e.referenceType === 0 && e.endSec > fromSec)
  if (mediaEntries.length === 0) return []

  const pad = Math.max(0, Math.floor(overlapEntries))
  const byteCap = Number.isFinite(maxBatchBytes) && maxBatchBytes > 0 ? maxBatchBytes : Infinity
  const batches = []
  let i = 0

  while (i < mediaEntries.length && batches.length < maxBatches) {
    const first = mediaEntries[i]
    let last = first
    let j = i
    while (j + 1 < mediaEntries.length) {
      const next = mediaEntries[j + 1]
      if (next.byteStart !== last.byteEnd + 1) break
      if (next.startSec - first.startSec >= targetBatchSec) break
      if (next.byteEnd - first.byteStart + 1 > byteCap) break
      last = next
      j++
    }

    let padStartIdx = i
    for (let k = 0; k < pad && padStartIdx > 0; k++) {
      const prev = mediaEntries[padStartIdx - 1]
      const cur = mediaEntries[padStartIdx]
      if (prev.byteEnd + 1 !== cur.byteStart) break
      padStartIdx--
    }

    let padEndIdx = j
    for (let k = 0; k < pad && padEndIdx + 1 < mediaEntries.length; k++) {
      const cur = mediaEntries[padEndIdx]
      const next = mediaEntries[padEndIdx + 1]
      if (cur.byteEnd + 1 !== next.byteStart) break
      padEndIdx++
    }

    const fetchFirst = mediaEntries[padStartIdx]
    const fetchLast = mediaEntries[padEndIdx]
    const hasNextCore = j + 1 < mediaEntries.length
    const coreEndSec = hasNextCore ? mediaEntries[j + 1].startSec : last.endSec

    batches.push({
      byteStart: fetchFirst.byteStart,
      byteEnd: fetchLast.byteEnd,
      rangeHeader: `bytes=${fetchFirst.byteStart}-${fetchLast.byteEnd}`,
      estimatedStartSec: fetchFirst.startSec,
      estimatedEndSec: fetchLast.endSec,
      coreStartSec: first.startSec,
      coreEndSec,
      isLast: !hasNextCore,
    })
    i = j + 1
  }
  return batches
}

/**
 * Read the decode timestamp (seconds) from the first `moof` box in `bytes`.
 *
 * @param {Uint8Array} bytes
 * @param {number} timescale
 * @param {number} [startByteOffset]
 * @returns {number | null}
 */
export function readFirstMoofTimestampSec(bytes, timescale, startByteOffset = 0) {
  if (startByteOffset < 0 || startByteOffset + 8 > bytes.byteLength) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const boxes = readTopLevelBoxes(view, startByteOffset, bytes.byteLength)
  const moof = boxes.find((b) => b.type === 'moof')
  if (!moof) return null
  const tfdt = readMoofBaseDecodeTime(view, moof)
  if (tfdt === null) return null
  return tfdt / Math.max(1, timescale)
}

/**
 * Downmix multi-channel Float32 PCM arrays to mono.
 *
 * @param {Float32Array[]} channels
 * @returns {Float32Array}
 */
export function downmixToMono(channels) {
  if (channels.length === 0) return new Float32Array(0)
  if (channels.length === 1) {
    // Copy into standalone buffer so caller can safely transfer `mono.buffer`
    const copy = new Float32Array(channels[0].length)
    copy.set(channels[0])
    return copy
  }
  const length = channels[0].length
  const mono = new Float32Array(length)
  const scale = 1 / channels.length
  for (let i = 0; i < length; i++) {
    let sum = 0
    for (let c = 0; c < channels.length; c++) {
      sum += channels[c][i]
    }
    mono[i] = sum * scale
  }
  return mono
}

/**
 * Linear resampler for mono Float32 PCM.
 *
 * @param {Float32Array} input
 * @param {number} fromRate
 * @param {number} toRate
 * @returns {Float32Array}
 */
export function resampleLinear(input, fromRate, toRate) {
  if (input.length === 0 || fromRate === toRate) return input
  const ratio = fromRate / toRate
  const outLength = Math.max(1, Math.round(input.length / ratio))
  const out = new Float32Array(outLength)
  const maxIdx = input.length - 1

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio
    const idx0 = Math.floor(srcPos)
    const idx1 = idx0 < maxIdx ? idx0 + 1 : maxIdx
    const frac = srcPos - idx0
    out[i] = input[idx0] * (1.0 - frac) + input[idx1] * frac
  }
  return out
}

/**
 * Decode an assembled fMP4 slice (`ftyp+moov` without `sidx` + `moof+mdat` bytes)
 * to 16 kHz mono `Float32Array` on the renderer Window thread via `OfflineAudioContext`.
 *
 * @param {Uint8Array} initSegment
 * @param {Uint8Array} mediaBytes
 * @returns {Promise<Float32Array>}
 */
export async function decodeFmp4SliceToMono16k(initSegment, mediaBytes) {
  const OfflineCtx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext
  if (typeof OfflineCtx !== 'function') {
    throw new Error('OfflineAudioContext is unavailable in this execution context')
  }

  const combined = new Uint8Array(initSegment.byteLength + mediaBytes.byteLength)
  combined.set(initSegment, 0)
  combined.set(mediaBytes, initSegment.byteLength)

  const audioCtx = new OfflineCtx(1, 1, FBANK_SAMPLE_RATE)
  const audioBuffer = await audioCtx.decodeAudioData(combined.buffer)

  const channels = []
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    channels.push(audioBuffer.getChannelData(c))
  }
  let mono = downmixToMono(channels)
  if (audioBuffer.sampleRate !== FBANK_SAMPLE_RATE) {
    mono = resampleLinear(mono, audioBuffer.sampleRate, FBANK_SAMPLE_RATE)
  }
  return mono
}

/**
 * Collect deduplicated valid HTTP(S) mirror URLs from `audioScanStream`.
 *
 * @param {{ urls?: string[], baseUrl?: string, backupUrl?: string[] } | null | undefined} audioScanStream
 * @returns {string[]}
 */
function normalizeStreamUrls(audioScanStream) {
  if (!audioScanStream || typeof audioScanStream !== 'object') return []
  const raw = []
  if (Array.isArray(audioScanStream.urls)) {
    raw.push(...audioScanStream.urls)
  }
  if (typeof audioScanStream.baseUrl === 'string') {
    raw.push(audioScanStream.baseUrl)
  }
  if (Array.isArray(audioScanStream.backupUrl)) {
    raw.push(...audioScanStream.backupUrl)
  }
  const seen = new Set()
  const result = []
  for (const url of raw) {
    if (typeof url !== 'string') continue
    const trimmed = url.trim()
    if (!trimmed || seen.has(trimmed)) continue
    if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

/**
 * Create an AbortError consistent with Fetch/DOM cancellation semantics.
 *
 * @returns {Error}
 */
function createAbortError() {
  const err = new Error('SponsorSkipperNet audio extraction aborted')
  err.name = 'AbortError'
  return err
}

/**
 * Sleep for `ms` milliseconds while respecting `AbortSignal`.
 *
 * @param {number} ms
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<void>}
 */
function yieldWithSignal(ms, signal) {
  if (signal?.aborted) return Promise.reject(createAbortError())
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      globalThis.clearTimeout(timer)
      reject(createAbortError())
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(0, ms))
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Resolve inter-slice UI yield duration (ms) for `throttleMode`.
 *
 * @param {string} throttleMode
 * @returns {number}
 */
function resolveSliceYieldMs(throttleMode) {
  switch (throttleMode) {
    case 'fast':
    case 'full':
      return 0
    case 'balanced':
      return 30
    case 'eco':
      return 100
    case 'quiet':
    default:
      return 80
  }
}

/**
 * Fetch an exact inclusive byte range `bytes=byteStart-byteEnd` with automatic mirror failover
 * and an explicit guard against Akamai's `HTTP 200 OK` on Range requests (immediately cancelling
 * the response body and switching mirrors so we never download the whole file un-ranged).
 *
 * @param {string[]} urls
 * @param {{ urlIndex: number }} mirrorState
 * @param {number} byteStart
 * @param {number} byteEnd
 * @param {{ signal?: AbortSignal, timeoutMs?: number }} [options]
 * @returns {Promise<{ bytes: Uint8Array, totalBytes: number | null }>}
 */
export async function fetchByteRangeWithFailover(
  urls,
  mirrorState,
  byteStart,
  byteEnd,
  options = {}
) {
  const { signal, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = options
  if (signal?.aborted) throw createAbortError()
  if (!Array.isArray(urls) || urls.length === 0) {
    throw new Error('No Bilibili DASH audio mirror URLs available')
  }

  const safeStart = Math.max(0, Math.floor(byteStart))
  const safeEnd = Math.max(safeStart, Math.floor(byteEnd))
  const expectedLen = safeEnd - safeStart + 1
  const rangeHeader = `bytes=${safeStart}-${safeEnd}`

  let lastError = null
  const startIdx = mirrorState.urlIndex % urls.length

  for (let attempt = 0; attempt < urls.length; attempt++) {
    if (signal?.aborted) throw createAbortError()
    const idx = (startIdx + attempt) % urls.length
    const url = urls[idx]

    const reqCtrl = new AbortController()
    const onOuterAbort = () => reqCtrl.abort()
    signal?.addEventListener('abort', onOuterAbort, { once: true })
    const timer = globalThis.setTimeout(() => reqCtrl.abort(), timeoutMs)

    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Range: rangeHeader,
        },
        credentials: 'omit',
        signal: reqCtrl.signal,
      })

      if (res.status === 206) {
        const contentRange = parseContentRangeHeader(res.headers.get('content-range'))
        const buf = await res.arrayBuffer()
        const bytes = new Uint8Array(buf)
        if (bytes.byteLength === 0) {
          throw new Error(`Empty 206 range response from mirror #${idx}`)
        }
        mirrorState.urlIndex = idx
        return {
          bytes,
          totalBytes: contentRange?.total ?? null,
        }
      }

      if (res.status === 200) {
        // Akamai Range-200-OK guard: never read an entire multi-MB audio file when a Range was requested.
        const rawLen = res.headers.get('content-length')
        const contentLength = rawLen ? Number.parseInt(rawLen, 10) : NaN
        const isTinyWholeFile =
          safeStart === 0 &&
          Number.isFinite(contentLength) &&
          contentLength > 0 &&
          contentLength <= expectedLen * 1.5

        if (isTinyWholeFile) {
          const buf = await res.arrayBuffer()
          const full = new Uint8Array(buf)
          const slice = full.subarray(0, Math.min(full.byteLength, expectedLen))
          const copy = new Uint8Array(slice.byteLength)
          copy.set(slice)
          mirrorState.urlIndex = idx
          return {
            bytes: copy,
            totalBytes: full.byteLength,
          }
        }

        // Immediately abort & cancel body to prevent downloading the entire stream
        try {
          await res.body?.cancel()
        } catch {
          // Best-effort cancellation
        }
        reqCtrl.abort()
        lastError = new Error(`Mirror #${idx} returned HTTP 200 OK for ${rangeHeader} (Akamai range guard)`)
        continue
      }

      try {
        await res.body?.cancel()
      } catch {
        // Best-effort cancellation
      }
      lastError = new Error(`Mirror #${idx} returned HTTP ${res.status} for ${rangeHeader}`)
    } catch (err) {
      if (signal?.aborted) {
        throw createAbortError()
      }
      lastError = err instanceof Error ? err : new Error(String(err))
    } finally {
      globalThis.clearTimeout(timer)
      signal?.removeEventListener('abort', onOuterAbort)
    }
  }

  throw lastError || new Error(`All ${urls.length} Bilibili audio mirrors failed for ${rangeHeader}`)
}

/**
 * Stream ~60s decoded 16 kHz mono Float32 PCM slices from a Bilibili DASH `audioScanStream`.
 *
 * Uses HTTP `Range` headers exclusively, parses the `sidx` box from `indexRange` to plan
 * overlapping ~60s batches, strips `sidx` from `ftyp+moov`, decodes each slice on the
 * Window thread via `OfflineAudioContext`, and paces slices via `throttleMode`.
 *
 * @param {{
 *   urls: string[],
 *   initRange?: string | { start: number, end: number } | null,
 *   indexRange?: string | { start: number, end: number } | null,
 *   bandwidth?: number,
 *   mimeType?: string,
 *   codecs?: string,
 *   id?: number,
 * }} audioScanStream
 * @param {{
 *   durationSec?: number,
 *   targetBatchSec?: number,
 *   overlapEntries?: number,
 *   throttleMode?: 'quiet' | 'balanced' | 'fast' | 'full' | 'eco',
 *   signal?: AbortSignal,
 *   onStage?: (stage: string) => void,
 * }} [options]
 * @returns {AsyncGenerator<{
 *   pcm16k: Float32Array,
 *   decodeStartSec: number,
 *   keepStartSec: number,
 *   keepEndSec: number,
 *   coreStartSec: number,
 *   coreEndSec: number,
 *   sliceIndex: number,
 *   totalSlices: number,
 *   totalDurationSec: number,
 *   isLast: boolean,
 * }>}
 */
export async function * extractAudioSlices16k(audioScanStream, options = {}) {
  const {
    durationSec = 0,
    targetBatchSec = DEFAULT_BATCH_DURATION_SEC,
    overlapEntries = DEFAULT_OVERLAP_ENTRIES,
    throttleMode = 'quiet',
    signal,
    onStage,
  } = options

  const urls = normalizeStreamUrls(audioScanStream)
  if (urls.length === 0) {
    throw new Error('audioScanStream contains no valid mirror URLs')
  }
  if (signal?.aborted) throw createAbortError()

  const mirrorState = { urlIndex: 0 }
  const initRange = parseDashRange(audioScanStream.initRange)
  const indexRange = parseDashRange(audioScanStream.indexRange)

  let probeEnd = DEFAULT_PROBE_END_BYTE
  if (initRange && indexRange) {
    probeEnd = Math.max(initRange.end, indexRange.end)
  } else if (indexRange) {
    probeEnd = indexRange.end
  } else if (initRange) {
    probeEnd = Math.max(initRange.end + 4096, DEFAULT_PROBE_END_BYTE)
  }

  onStage?.('fetching')
  const probeResp = await fetchByteRangeWithFailover(urls, mirrorState, 0, probeEnd, { signal })
  let headerBytes = probeResp.bytes
  let totalFileBytes = probeResp.totalBytes

  let inspection = inspectIsoBmffTracks(headerBytes)
  if (!inspection.initSegment) {
    throw new Error('Failed to parse ftyp+moov init segment from Bilibili DASH audio')
  }

  // If sidx declared size extends beyond initial probe, fetch the rest of the sidx box via Range
  if (
    !inspection.hasSidx &&
    inspection.sidxDeclaredEnd !== null &&
    inspection.sidxDeclaredEnd > headerBytes.byteLength &&
    inspection.sidxDeclaredEnd <= MAX_SIDX_BOX_BYTES
  ) {
    const extStart = headerBytes.byteLength
    const extEnd = inspection.sidxDeclaredEnd - 1
    const extResp = await fetchByteRangeWithFailover(urls, mirrorState, extStart, extEnd, { signal })
    if (extResp.totalBytes !== null) totalFileBytes = extResp.totalBytes
    const merged = new Uint8Array(headerBytes.byteLength + extResp.bytes.byteLength)
    merged.set(headerBytes, 0)
    merged.set(extResp.bytes, headerBytes.byteLength)
    headerBytes = merged
    inspection = inspectIsoBmffTracks(headerBytes)
  }

  const initSegment = inspection.initSegment
  const timescale = inspection.timescale || 48000
  const sidx = parseSidxBox(headerBytes, 0)
  const yieldMs = resolveSliceYieldMs(throttleMode)

  if (sidx && sidx.entries.length > 0) {
    const batches = planSidxPrefetchBatches(
      sidx,
      0,
      targetBatchSec,
      Infinity,
      overlapEntries,
      DEFAULT_MAX_BATCH_BYTES
    )
    const mediaEntries = sidx.entries.filter((e) => e.referenceType === 0)
    const sidxDurationSec =
      mediaEntries.length > 0 ? mediaEntries[mediaEntries.length - 1].endSec : 0
    const totalDurationSec =
      Number.isFinite(durationSec) && durationSec > 0 ? durationSec : sidxDurationSec

    for (let idx = 0; idx < batches.length; idx++) {
      if (signal?.aborted) throw createAbortError()
      const batch = batches[idx]

      onStage?.('fetching')
      const resp = await fetchByteRangeWithFailover(
        urls,
        mirrorState,
        batch.byteStart,
        batch.byteEnd,
        { signal }
      )
      if (signal?.aborted) throw createAbortError()

      onStage?.('decoding')
      const moofStartSec = readFirstMoofTimestampSec(resp.bytes, timescale, 0)
      const decodeStartSec =
        moofStartSec !== null && Number.isFinite(moofStartSec)
          ? moofStartSec
          : batch.estimatedStartSec
      const pcm16k = await decodeFmp4SliceToMono16k(initSegment, resp.bytes)
      if (signal?.aborted) throw createAbortError()

      yield {
        pcm16k,
        decodeStartSec,
        keepStartSec: batch.coreStartSec,
        keepEndSec: batch.isLast ? Infinity : batch.coreEndSec,
        coreStartSec: batch.coreStartSec,
        coreEndSec: batch.coreEndSec,
        sliceIndex: idx,
        totalSlices: batches.length,
        totalDurationSec,
        isLast: batch.isLast,
      }

      if (idx + 1 < batches.length) {
        await yieldWithSignal(yieldMs, signal)
      }
    }
    return
  }

  // Fallback path when `sidx` is absent: range-fetch 512 KiB chunks and extract complete moof+mdat pairs
  const mediaStartByte =
    inspection.sidxDeclaredEnd !== null
      ? inspection.sidxDeclaredEnd
      : initSegment.byteLength
  const totalBytes = totalFileBytes || (mediaStartByte + FALLBACK_RANGE_CHUNK_BYTES * 8)
  const totalSlices = Math.max(1, Math.ceil((totalBytes - mediaStartByte) / FALLBACK_RANGE_CHUNK_BYTES))
  const totalDurationSec = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0

  let cursor = mediaStartByte
  let carry = new Uint8Array(0)
  let sliceIndex = 0

  while (cursor < totalBytes) {
    if (signal?.aborted) throw createAbortError()
    const chunkEnd = Math.min(totalBytes - 1, cursor + FALLBACK_RANGE_CHUNK_BYTES - 1)
    const isFinalChunk = chunkEnd >= totalBytes - 1

    onStage?.('fetching')
    const resp = await fetchByteRangeWithFailover(urls, mirrorState, cursor, chunkEnd, { signal })
    if (signal?.aborted) throw createAbortError()
    cursor = chunkEnd + 1

    const combined = new Uint8Array(carry.byteLength + resp.bytes.byteLength)
    combined.set(carry, 0)
    combined.set(resp.bytes, carry.byteLength)

    const view = new DataView(combined.buffer, combined.byteOffset, combined.byteLength)
    const boxes = readTopLevelBoxes(view, 0, combined.byteLength)

    let completeEnd = 0
    for (let i = 0; i < boxes.length - 1; i++) {
      if (boxes[i].type === 'moof' && boxes[i + 1].type === 'mdat') {
        completeEnd = boxes[i + 1].offset + boxes[i + 1].size
      }
    }

    if (completeEnd > 0) {
      const mediaSlice = combined.subarray(0, completeEnd)
      carry = combined.slice(completeEnd)

      onStage?.('decoding')
      const moofStartSec = readFirstMoofTimestampSec(mediaSlice, timescale, 0) ?? 0
      const pcm16k = await decodeFmp4SliceToMono16k(initSegment, mediaSlice)
      if (signal?.aborted) throw createAbortError()

      const sliceDurSec = pcm16k.length / FBANK_SAMPLE_RATE
      yield {
        pcm16k,
        decodeStartSec: moofStartSec,
        keepStartSec: moofStartSec,
        keepEndSec: isFinalChunk ? Infinity : moofStartSec + sliceDurSec,
        coreStartSec: moofStartSec,
        coreEndSec: moofStartSec + sliceDurSec,
        sliceIndex,
        totalSlices,
        totalDurationSec: totalDurationSec || (moofStartSec + sliceDurSec),
        isLast: isFinalChunk,
      }
      sliceIndex++

      if (!isFinalChunk) {
        await yieldWithSignal(yieldMs, signal)
      }
    } else {
      carry = combined
    }
  }
}
