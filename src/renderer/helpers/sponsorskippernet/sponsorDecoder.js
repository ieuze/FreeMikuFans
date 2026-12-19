/**
 * SponsorSkipperNet v1.6.0 Post-Processor, 4 Hz Feature Pooling & Streaming Stabilizer
 *
 * 1:1 port of `extension/src/core/sponsor-decoder.ts`, `extension/src/core/scan-window.ts`,
 * and full-video safety guardrail from `extension/src/core/skip-engine.ts`.
 * Copyright (c) 2026 SponsorSkipperNet Contributors (MIT License).
 */

export const MODEL_CATEGORIES = ['sponsor', 'selfpromo', 'interaction', 'intro', 'outro']

export const SENSEVOICE_CHUNK_SEC = 30.0
export const SENSEVOICE_OVERLAP_SEC = 2.0
export const SENSEVOICE_MIN_TAIL_SEC = 6.0
export const SENSEVOICE_LFR_FRAME_SEC = 0.06
export const SENSEVOICE_HIDDEN_DIM = 512
export const POS_FEAT_DIM = 3
export const SPONSOR_V2_HZ = 4
export const SPONSOR_V2_STEP_SEC = 0.25

// Dual-gate moving-average plateau rescue + short-segment strictness guard (sponsor @ high-res)
export const SPONSOR_PLAT_VIDEO_GATE = 0.96
export const SPONSOR_PLAT_FRAME_RATIO = 0.82
export const SPONSOR_PLAT_MEAN_RATIO = 0.96
export const SPONSOR_PLAT_MIN_DUR_SEC = 20.0
export const SPONSOR_SHORT_STRICT_MAX_DUR_SEC = 15.0
export const SPONSOR_SHORT_STRICT_VIDEO_GATE = 0.97

// Full-video safety guardrail: demote auto-skip when segment spans >= 75% of video >= 30s
export const FULL_VIDEO_GUARD_MIN_DURATION_SEC = 30.0
export const FULL_VIDEO_GUARD_MAX_RATIO = 0.75

export const DEFAULT_MIN_DURATION_SEC = {
  sponsor: 6.0,
  selfpromo: 5.0,
  interaction: 3.0,
  intro: 3.0,
  outro: 3.0,
}

const DEFAULT_GAP_TOLERANCE_SEC = 1.0
const MIN_UNSCANNED_SLIVER_SEC = 3.0

/**
 * Plan overlapping 30s SenseVoice encoder sub-chunks (with 2s overlap and 6s min tail)
 * inside a decoded audio batch.
 *
 * @param {number} totalSamples
 * @param {number} sampleRate
 * @param {number} decodeStartSec
 * @param {number} keepStartSec
 * @param {number} keepEndSec
 * @param {number} [chunkSec]
 * @param {number} [overlapSec]
 * @param {number} [minTailSec]
 * @returns {Array<{ padStartSample: number, padEndSample: number, padStartSec: number, keepStartSec: number, keepEndSec: number }>}
 */
export function buildOverlappingSubChunkPlan(
  totalSamples,
  sampleRate,
  decodeStartSec,
  keepStartSec,
  keepEndSec,
  chunkSec = SENSEVOICE_CHUNK_SEC,
  overlapSec = SENSEVOICE_OVERLAP_SEC,
  minTailSec = SENSEVOICE_MIN_TAIL_SEC
) {
  const batchDurSec = totalSamples / sampleRate
  if (totalSamples < 400 || batchDurSec <= 0) {
    return []
  }

  const decodeEndSec = decodeStartSec + batchDurSec
  const effKeepStart = Math.max(decodeStartSec, keepStartSec)
  const effKeepEnd = Math.min(decodeEndSec, keepEndSec)
  if (effKeepEnd <= effKeepStart + 1e-4) {
    return []
  }

  const coreEdges = []
  let cur = effKeepStart
  while (cur < effKeepEnd - 1e-4) {
    let nxt = Math.min(effKeepEnd, cur + chunkSec)
    const rem = effKeepEnd - nxt
    if (rem > 1e-4 && rem < minTailSec) {
      nxt = effKeepEnd
    }
    coreEdges.push([cur, nxt])
    cur = nxt
  }

  const plan = []
  for (const [ks, ke] of coreEdges) {
    const padS = Math.max(decodeStartSec, ks - overlapSec)
    const padE = Math.min(decodeEndSec, ke + overlapSec)
    const s0 = Math.max(0, Math.round((padS - decodeStartSec) * sampleRate))
    const s1 = Math.min(totalSamples, Math.round((padE - decodeStartSec) * sampleRate))
    if (s1 - s0 < 400) continue
    plan.push({
      padStartSample: s0,
      padEndSample: s1,
      padStartSec: decodeStartSec + s0 / sampleRate,
      keepStartSec: ks,
      keepEndSec: ke,
    })
  }
  return plan
}

/**
 * Accumulate SenseVoice LFR encoder output (`0.06s` / frame) into a uniform time grid
 * (default `0.25s` = 4.0 Hz).
 *
 * @param {Float32Array} encoderOut
 * @param {number} numLfrFrames
 * @param {number} hiddenDim
 * @param {number} padStartSec
 * @param {number} keepStartSec
 * @param {number} keepEndSec
 * @param {Float32Array} outAccum
 * @param {Float32Array} outCounts
 * @param {number} totalBins
 * @param {number} [stepSec]
 * @param {number} [binOffset]
 */
export function accumulateEncoderOutputToGrid(
  encoderOut,
  numLfrFrames,
  hiddenDim,
  padStartSec,
  keepStartSec,
  keepEndSec,
  outAccum,
  outCounts,
  totalBins,
  stepSec = SPONSOR_V2_STEP_SEC,
  binOffset = 0
) {
  if (numLfrFrames <= 0 || hiddenDim <= 0 || totalBins <= 0) return

  for (let f = 0; f < numLfrFrames; f++) {
    const frameTime = padStartSec + (f + 0.5) * SENSEVOICE_LFR_FRAME_SEC
    if (frameTime < keepStartSec - 1e-6 || frameTime >= keepEndSec + 1e-6) {
      continue
    }
    const localIdx = Math.floor(frameTime / stepSec) - binOffset
    if (localIdx < 0 || localIdx >= totalBins) continue

    const srcOffset = f * hiddenDim
    const dstOffset = localIdx * hiddenDim
    for (let d = 0; d < hiddenDim; d++) {
      outAccum[dstOffset + d] += encoderOut[srcOffset + d]
    }
    outCounts[localIdx] += 1.0
  }
}

/**
 * Downsample 4.0 Hz encoder features to 1.0 Hz (V1 head compatibility fallback).
 *
 * @param {Float32Array} feats4Hz
 * @param {number} numBins4Hz
 * @param {number} [hiddenDim]
 * @returns {{ feats1Hz: Float32Array, numSeconds: number }}
 */
export function downsample4HzTo1Hz(
  feats4Hz,
  numBins4Hz,
  hiddenDim = SENSEVOICE_HIDDEN_DIM
) {
  if (numBins4Hz <= 0 || hiddenDim <= 0) {
    return { feats1Hz: new Float32Array(0), numSeconds: 0 }
  }
  const numSeconds = Math.ceil(numBins4Hz / SPONSOR_V2_HZ)
  const out = new Float32Array(numSeconds * hiddenDim)

  for (let s = 0; s < numSeconds; s++) {
    const b0 = s * SPONSOR_V2_HZ
    const b1 = Math.min(numBins4Hz, b0 + SPONSOR_V2_HZ)
    const cnt = b1 - b0
    if (cnt <= 0) continue
    const inv = 1.0 / cnt
    const dstOff = s * hiddenDim
    for (let b = b0; b < b1; b++) {
      const srcOff = b * hiddenDim
      for (let d = 0; d < hiddenDim; d++) {
        out[dstOff + d] += feats4Hz[srcOff + d]
      }
    }
    for (let d = 0; d < hiddenDim; d++) {
      out[dstOff + d] *= inv
    }
  }
  return { feats1Hz: out, numSeconds }
}

/**
 * Forward-then-backward fill missing rows where `counts[r] === 0`.
 *
 * @param {Float32Array} data
 * @param {Float32Array} counts
 * @param {number} numRows
 * @param {number} rowDim
 */
export function forwardBackwardFillRows(data, counts, numRows, rowDim) {
  for (let r = 1; r < numRows; r++) {
    if (counts[r] === 0 && counts[r - 1] > 0) {
      const prevOff = (r - 1) * rowDim
      data.set(data.subarray(prevOff, prevOff + rowDim), r * rowDim)
      counts[r] = 1.0
    }
  }
  for (let r = numRows - 2; r >= 0; r--) {
    if (counts[r] === 0 && counts[r + 1] > 0) {
      const nextOff = (r + 1) * rowDim
      data.set(data.subarray(nextOff, nextOff + rowDim), r * rowDim)
      counts[r] = 1.0
    }
  }
}

/**
 * @param {number} v
 * @returns {number}
 */
function clamp01(v) {
  if (v <= 0.0) return 0.0
  if (v >= 1.0) return 1.0
  return v
}

/**
 * @param {number} v
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
function clampRange(v, lo, hi) {
  if (v < lo) return lo
  if (v > hi) return hi
  return v
}

/**
 * Build 3-dim position features `[t/dur, t/600, (dur-t)/600]` clamped to `[0, 1]`.
 *
 * @param {number} numSteps
 * @param {number} offsetSec
 * @param {number} totalDuration
 * @param {number} [stepSec]
 * @returns {Float32Array}
 */
export function buildPositionFeatures(
  numSteps,
  offsetSec,
  totalDuration,
  stepSec = 1.0
) {
  if (numSteps <= 0) {
    return new Float32Array(0)
  }

  const dur = Math.max(totalDuration, offsetSec + numSteps * stepSec, 1.0)
  const out = new Float32Array(numSteps * POS_FEAT_DIM)

  for (let i = 0; i < numSteps; i++) {
    const t = offsetSec + (i + 0.5) * stepSec
    const base = i * POS_FEAT_DIM
    out[base] = clamp01(t / dur)
    out[base + 1] = clamp01(t / 600.0)
    out[base + 2] = clamp01((dur - t) / 600.0)
  }

  return out
}

/**
 * @param {number[]} values
 * @param {number[]} weights
 * @returns {number}
 */
function weightedMedian(values, weights) {
  const n = values.length
  if (n === 0) return 0.0
  if (n === 1) return values[0]
  const indices = new Array(n)
  for (let i = 0; i < n; i++) indices[i] = i
  indices.sort((a, b) => values[a] - values[b])

  let totalW = 0.0
  for (let i = 0; i < n; i++) {
    totalW += Math.max(weights[i], 1e-6)
  }
  const half = 0.5 * totalW
  let acc = 0.0
  for (let i = 0; i < n; i++) {
    const idx = indices[i]
    acc += Math.max(weights[idx], 1e-6)
    if (acc >= half) {
      return values[idx]
    }
  }
  return values[indices[n - 1]]
}

/**
 * @param {Float32Array} bCol
 * @param {number} peakIdx
 * @param {number} stepSec
 * @param {number} offsetSec
 * @param {number} [floor]
 * @returns {number}
 */
function centroidPeakTime(bCol, peakIdx, stepSec, offsetSec, floor = 0.12) {
  const tLen = bCol.length
  const radius = Math.max(1, Math.round(0.5 / stepSec))
  const lo = Math.max(0, peakIdx - radius)
  const hi = Math.min(tLen, peakIdx + radius + 1)

  let wSum = 0.0
  let weightedIdx = 0.0
  for (let k = lo; k < hi; k++) {
    const w = Math.max(0.0, bCol[k] - floor)
    wSum += w
    weightedIdx += k * w
  }
  if (wSum <= 1e-6) {
    return offsetSec + (peakIdx + 0.5) * stepSec
  }
  const centerIdx = weightedIdx / wSum
  return offsetSec + (centerIdx + 0.5) * stepSec
}

/**
 * Exact SponsorSkipperNet v1.6.0 post-processing decoder:
 * video-level gate, 3-tap smoothing, asymmetric dual-gate hysteresis,
 * sustained-plateau rescue, double-boundary splitting, boundary-aware gap merging,
 * centroid peak snapping + ActionFormer offset weighted median consensus,
 * short-segment strictness guard, and blended confidence scoring.
 *
 * @param {{
 *   frameProbs: Float32Array,
 *   numSeconds: number,
 *   boundaryProbs?: Float32Array | null,
 *   offsetPreds?: Float32Array | null,
 *   videoProbs?: Float32Array | null,
 *   offsetSec?: number,
 *   totalDuration?: number,
 *   stepSec?: number,
 *   sponsorThreshold?: number,
 *   otherThreshold?: number,
 *   thresholds?: Record<string, number>,
 *   minDurationSec?: Record<string, number>,
 *   gapMergeSec?: number,
 *   videoGate?: number,
 * }} options
 * @returns {Array<{ id: string, category: string, start: number, end: number, confidence: number, reason: string, source: string, fullVideoGuard: boolean }>}
 */
export function decodeSegmentsFromProbs(options) {
  const {
    frameProbs,
    numSeconds: tLen,
    boundaryProbs = null,
    offsetPreds = null,
    videoProbs = null,
    offsetSec = 0.0,
    totalDuration = 0.0,
    stepSec = 1.0,
    sponsorThreshold = 0.85,
    otherThreshold = 0.65,
    thresholds,
    minDurationSec,
    gapMergeSec = 2.5,
    videoGate = 0.25,
  } = options

  const numClasses = MODEL_CATEGORIES.length
  if (tLen <= 0 || frameProbs.length < tLen * numClasses) {
    return []
  }

  const isHighRes = stepSec <= 0.5 + 1e-6
  const hasBoundary =
    boundaryProbs !== null && boundaryProbs.length >= tLen * numClasses * 2
  const hasOffsets =
    offsetPreds !== null && offsetPreds.length >= tLen * numClasses * 2
  const loRatioStart = isHighRes || hasOffsets ? 0.8 : 0.65
  const loRatioEnd = isHighRes || hasOffsets ? 0.68 : 0.65

  const winStartSec = offsetSec
  const winEndSec = offsetSec + tLen * stepSec

  const probsCol = new Float32Array(tLen)
  const smooth = new Float32Array(tLen)
  const bStartCol = hasBoundary ? new Float32Array(tLen) : null
  const bEndCol = hasBoundary ? new Float32Array(tLen) : null

  const results = []
  const gapSteps = Math.round(gapMergeSec / stepSec)

  for (let cIdx = 0; cIdx < numClasses; cIdx++) {
    const cat = MODEL_CATEGORIES[cIdx]
    const baseTh = cat === 'sponsor' ? sponsorThreshold : otherThreshold
    const hiTh = thresholds?.[cat] ?? baseTh
    const loThStart = hiTh * loRatioStart
    const loThEnd = hiTh * loRatioEnd
    const loTh = loThEnd
    const minDur = minDurationSec?.[cat] ?? DEFAULT_MIN_DURATION_SEC[cat]

    const vidProb =
      videoProbs && videoProbs.length > cIdx ? videoProbs[cIdx] : null
    if (vidProb !== null && vidProb < Math.min(videoGate, hiTh * 0.5)) {
      continue
    }

    for (let t = 0; t < tLen; t++) {
      probsCol[t] = frameProbs[t * numClasses + cIdx]
      if (hasBoundary && boundaryProbs && bStartCol && bEndCol) {
        const bOff = (t * numClasses + cIdx) * 2
        bStartCol[t] = boundaryProbs[bOff]
        bEndCol[t] = boundaryProbs[bOff + 1]
      }
    }

    if (tLen >= 3) {
      const wSide = isHighRes ? 0.2 : 0.25
      const wMid = isHighRes ? 0.6 : 0.5
      smooth[0] = wMid * probsCol[0] + wSide * probsCol[1]
      for (let t = 1; t < tLen - 1; t++) {
        smooth[t] =
          wSide * probsCol[t - 1] + wMid * probsCol[t] + wSide * probsCol[t + 1]
      }
      smooth[tLen - 1] = wSide * probsCol[tLen - 2] + wMid * probsCol[tLen - 1]
    } else {
      smooth.set(probsCol)
    }

    let rawSpans = []
    let i = 0
    while (i < tLen) {
      if (smooth[i] >= hiTh) {
        let s = i
        while (s > 0 && smooth[s - 1] >= loThStart) {
          s--
        }
        let e = i
        while (e + 1 < tLen && smooth[e + 1] >= loThEnd) {
          e++
        }
        if (rawSpans.length > 0 && s <= rawSpans[rawSpans.length - 1][1] + 1) {
          rawSpans[rawSpans.length - 1][1] = Math.max(
            rawSpans[rawSpans.length - 1][1],
            e
          )
        } else {
          rawSpans.push([s, e])
        }
        i = e + 1
      } else {
        i++
      }
    }

    // Secondary O(T) moving-average relative sustained-plateau rescue gate (sponsor @ high-res)
    const platEnabled =
      cat === 'sponsor' &&
      isHighRes &&
      (vidProb === null || vidProb >= SPONSOR_PLAT_VIDEO_GATE)
    if (platEnabled) {
      const effPlatFrame = hiTh * SPONSOR_PLAT_FRAME_RATIO
      const effPlatMean = hiTh * SPONSOR_PLAT_MEAN_RATIO
      if (effPlatMean < hiTh) {
        const w = Math.max(1, Math.round(SPONSOR_PLAT_MIN_DUR_SEC / stepSec))
        const platSpans = []
        if (tLen >= w) {
          const cs = new Float64Array(tLen + 1)
          const bad = effPlatFrame > 0.0 ? new Int32Array(tLen + 1) : null
          for (let t = 0; t < tLen; t++) {
            const v = smooth[t]
            cs[t + 1] = cs[t] + v
            if (bad !== null) {
              bad[t + 1] = bad[t] + (v < effPlatFrame ? 1 : 0)
            }
          }
          const winSpans = []
          for (let rsI = 0; rsI <= tLen - w; rsI++) {
            const winMean = (cs[rsI + w] - cs[rsI]) / w
            if (
              winMean >= effPlatMean &&
              (bad === null || bad[rsI + w] - bad[rsI] === 0)
            ) {
              const reI = rsI + w - 1
              if (
                winSpans.length > 0 &&
                rsI <= winSpans[winSpans.length - 1][1] + 1
              ) {
                winSpans[winSpans.length - 1][1] = reI
              } else {
                winSpans.push([rsI, reI])
              }
            }
          }
          if (winSpans.length > 0) {
            const refTh = effPlatFrame > 0.0 ? effPlatFrame : effPlatMean
            for (const [rsI, reI] of winSpans) {
              let spanMax = smooth[rsI]
              for (let k = rsI + 1; k <= reI; k++) {
                if (smooth[k] > spanMax) spanMax = smooth[k]
              }
              const isRescuedOnly = spanMax < hiTh
              const expLoS = isRescuedOnly
                ? refTh * loRatioStart
                : Math.min(loThStart, refTh)
              const expLoE = isRescuedOnly
                ? refTh * loRatioEnd
                : Math.min(loThEnd, refTh)
              let s = rsI
              while (s > 0 && smooth[s - 1] >= expLoS) {
                s--
              }
              let e = reI
              while (e + 1 < tLen && smooth[e + 1] >= expLoE) {
                e++
              }
              platSpans.push([s, e])
            }
          }
        }
        if (platSpans.length > 0) {
          const combined = [...rawSpans, ...platSpans]
          combined.sort((a, b) => a[0] - b[0] || a[1] - b[1])
          const mergedRaw = []
          for (const [s, e] of combined) {
            if (
              mergedRaw.length > 0 &&
              s <= mergedRaw[mergedRaw.length - 1][1] + 1
            ) {
              mergedRaw[mergedRaw.length - 1][1] = Math.max(
                mergedRaw[mergedRaw.length - 1][1],
                e
              )
            } else {
              mergedRaw.push([s, e])
            }
          }
          rawSpans = mergedRaw
        }
      }
    }

    if (rawSpans.length === 0) {
      continue
    }

    const splitSpans = []
    const minSteps = Math.max(2, Math.round(minDur / stepSec))
    const pairGapSteps = Math.max(1, Math.round(3.0 / stepSec))

    for (const [s, e] of rawSpans) {
      if (bStartCol && bEndCol && e - s + 1 >= minSteps * 2 + 2) {
        let curS = s
        let scan = s + minSteps
        while (scan <= e - minSteps) {
          if (bEndCol[scan] >= 0.45) {
            const nb0 = Math.max(curS + 1, scan - 2)
            const nb1 = Math.min(e, scan + 3)
            let nbMax = bEndCol[nb0]
            for (let k = nb0 + 1; k < nb1; k++) {
              if (bEndCol[k] > nbMax) nbMax = bEndCol[k]
            }
            if (bEndCol[scan] >= nbMax - 1e-6) {
              const ks0 = scan + 1
              const ks1 = Math.min(e - minSteps + 1, scan + pairGapSteps + 1)
              if (ks1 > ks0) {
                let kStart = ks0
                let bestStartVal = bStartCol[ks0]
                for (let k = ks0 + 1; k < ks1; k++) {
                  if (bStartCol[k] > bestStartVal) {
                    bestStartVal = bStartCol[k]
                    kStart = k
                  }
                }
                if (bestStartVal >= 0.45) {
                  let valley = smooth[scan]
                  for (let k = scan + 1; k <= kStart; k++) {
                    if (smooth[k] < valley) valley = smooth[k]
                  }
                  const strongPair = bEndCol[scan] >= 0.65 && bestStartVal >= 0.65
                  if (valley < hiTh * 0.95 || strongPair) {
                    splitSpans.push([curS, scan])
                    curS = kStart
                    scan = curS + minSteps
                    continue
                  }
                }
              }
            }
          }
          scan++
        }
        splitSpans.push([curS, e])
      } else {
        splitSpans.push([s, e])
      }
    }

    const mergedSpans = []
    for (const [s, e] of splitSpans) {
      if (
        mergedSpans.length > 0 &&
        s - mergedSpans[mergedSpans.length - 1][1] - 1 <= gapSteps
      ) {
        const prevE = mergedSpans[mergedSpans.length - 1][1]
        let blocked = false
        if (bStartCol && bEndCol) {
          let maxEnd = 0.0
          const e0 = Math.max(0, prevE - 1)
          const e1 = Math.min(tLen, s + 1)
          for (let k = e0; k < e1; k++) {
            if (bEndCol[k] > maxEnd) maxEnd = bEndCol[k]
          }
          let maxStart = 0.0
          const s0 = Math.max(0, prevE)
          const s1 = Math.min(tLen, s + 2)
          for (let k = s0; k < s1; k++) {
            if (bStartCol[k] > maxStart) maxStart = bStartCol[k]
          }
          blocked = maxEnd >= 0.5 && maxStart >= 0.5
        }
        if (!blocked) {
          mergedSpans[mergedSpans.length - 1][1] = e
          continue
        }
      }
      mergedSpans.push([s, e])
    }

    let prevCatResult = null
    for (let spanIdx = 0; spanIdx < mergedSpans.length; spanIdx++) {
      const [s, e] = mergedSpans[spanIdx]
      const prevSpanEnd = spanIdx > 0 ? mergedSpans[spanIdx - 1][1] : -1
      const nextSpanStart =
        spanIdx + 1 < mergedSpans.length ? mergedSpans[spanIdx + 1][0] : tLen
      const rawStart = offsetSec + s * stepSec
      const rawEnd = offsetSec + (e + 1) * stepSec

      let tBStart = null
      let peakSVal = 0.0
      let tBEnd = null
      let peakEVal = 0.0

      if (bStartCol && bEndCol) {
        const sBack = Math.round(4.0 / stepSec)
        const sFwd = Math.round((isHighRes ? 10.0 : 6.0) / stepSec)
        const minGuard = Math.max(1, Math.round(2.0 / stepSec))
        const wS0 = Math.max(prevSpanEnd + 1, Math.max(0, s - sBack))
        const wS1 = Math.min(tLen, Math.min(e - minGuard + 1, s + sFwd + 1))
        if (wS1 > wS0) {
          let peakS = wS0
          peakSVal = bStartCol[wS0]
          for (let t = wS0 + 1; t < wS1; t++) {
            if (bStartCol[t] > peakSVal) {
              peakSVal = bStartCol[t]
              peakS = t
            }
          }
          if (peakSVal >= 0.25) {
            tBStart = centroidPeakTime(bStartCol, peakS, stepSec, offsetSec)
          }
        }

        const eBack = Math.round((isHighRes ? 8.0 : 5.0) / stepSec)
        const eFwd = Math.round(5.0 / stepSec)
        const wE0 = Math.max(0, Math.max(s + minGuard, e - eBack))
        const wE1 = Math.min(nextSpanStart, Math.min(tLen, e + eFwd + 1))
        if (wE1 > wE0) {
          let peakE = wE0
          peakEVal = bEndCol[wE0]
          for (let t = wE0 + 1; t < wE1; t++) {
            if (bEndCol[t] > peakEVal) {
              peakEVal = bEndCol[t]
              peakE = t
            }
          }
          if (peakEVal >= 0.25) {
            tBEnd = centroidPeakTime(bEndCol, peakE, stepSec, offsetSec)
          }
        }
      }

      let tOffStart = null
      let tOffEnd = null
      if (hasOffsets && offsetPreds) {
        const confTh = Math.max(loTh, hiTh * 0.85)
        const vStarts = []
        const vEnds = []
        const vWeights = []

        for (let t = s; t <= e; t++) {
          if (probsCol[t] >= confTh) {
            const center = offsetSec + (t + 0.5) * stepSec
            const oBase = (t * numClasses + cIdx) * 2
            vStarts.push(center - offsetPreds[oBase])
            vEnds.push(center + offsetPreds[oBase + 1])
            vWeights.push(probsCol[t])
          }
        }
        if (vStarts.length === 0) {
          for (let t = s; t <= e; t++) {
            const center = offsetSec + (t + 0.5) * stepSec
            const oBase = (t * numClasses + cIdx) * 2
            vStarts.push(center - offsetPreds[oBase])
            vEnds.push(center + offsetPreds[oBase + 1])
            vWeights.push(probsCol[t])
          }
        }
        if (vStarts.length > 0) {
          tOffStart = weightedMedian(vStarts, vWeights)
          tOffEnd = weightedMedian(vEnds, vWeights)
        }
      }

      let startSec
      if (tBStart !== null) {
        if (peakSVal >= 0.45) {
          startSec =
            tOffStart !== null && Math.abs(tBStart - tOffStart) <= 6.0
              ? 0.7 * tBStart + 0.3 * tOffStart
              : tBStart
        } else {
          startSec =
            tOffStart !== null && Math.abs(tBStart - tOffStart) <= 10.0
              ? 0.55 * tBStart + 0.45 * tOffStart
              : tBStart
        }
      } else if (tOffStart !== null) {
        const clampedOff = clampRange(tOffStart, rawStart - 5.0, rawEnd - minDur)
        startSec = 0.65 * clampedOff + 0.35 * rawStart
      } else {
        startSec = rawStart
      }

      let endSec
      if (tBEnd !== null) {
        if (peakEVal >= 0.45) {
          endSec =
            tOffEnd !== null && Math.abs(tBEnd - tOffEnd) <= 6.0
              ? 0.7 * tBEnd + 0.3 * tOffEnd
              : tBEnd
        } else {
          endSec =
            tOffEnd !== null && Math.abs(tBEnd - tOffEnd) <= 10.0
              ? 0.55 * tBEnd + 0.45 * tOffEnd
              : tBEnd
        }
      } else if (tOffEnd !== null) {
        const clampedOff = clampRange(tOffEnd, startSec + minDur, rawEnd + 5.0)
        endSec = 0.65 * clampedOff + 0.35 * rawEnd
      } else {
        endSec = rawEnd
      }

      startSec = clampRange(startSec, winStartSec, winEndSec)
      if (prevCatResult !== null && startSec < prevCatResult.end) {
        startSec = prevCatResult.end
      }
      endSec = clampRange(endSec, startSec, winEndSec)
      if (totalDuration > 0 && endSec > totalDuration) {
        endSec = totalDuration
      }

      const segDur = endSec - startSec
      if (segDur < minDur) {
        continue
      }
      if (
        cat === 'sponsor' &&
        isHighRes &&
        segDur < SPONSOR_SHORT_STRICT_MAX_DUR_SEC &&
        vidProb !== null &&
        vidProb < SPONSOR_SHORT_STRICT_VIDEO_GATE
      ) {
        continue
      }

      const sliceS = Math.max(0, Math.floor((startSec - offsetSec) / stepSec))
      const sliceE = Math.min(
        tLen,
        Math.max(sliceS + 1, Math.ceil((endSec - offsetSec) / stepSec))
      )
      let sumProb = 0.0
      for (let t = sliceS; t < sliceE; t++) {
        sumProb += probsCol[t]
      }
      let conf = sumProb / Math.max(1, sliceE - sliceS)
      if (vidProb !== null) {
        conf = 0.75 * conf + 0.25 * vidProb
      }

      const roundedStart = Math.round(startSec * 100) / 100
      const roundedEnd = Math.round(endSec * 100) / 100
      const roundedConf = Math.round(conf * 10000) / 10000
      const fullVideoGuard = isFullVideoSegment(roundedStart, roundedEnd, totalDuration)

      const emitted = {
        id: `${cat}-${Math.round(roundedStart * 10)}-${Math.round(roundedEnd * 10)}`,
        category: cat,
        start: roundedStart,
        end: roundedEnd,
        confidence: roundedConf,
        reason: `Local AI confidence ${Math.round(roundedConf * 100)}%`,
        source: 'local-onnx',
        fullVideoGuard,
      }
      results.push(emitted)
      prevCatResult = emitted
    }
  }

  results.sort((a, b) => a.start - b.start || a.end - b.end)
  return results
}

/**
 * Full-video safety guardrail: true when a segment spans >= 75% of a video >= 30s.
 * Guarded segments must be demoted from auto-skip to manual prompt / seekbar highlight.
 *
 * @param {number} startSec
 * @param {number} endSec
 * @param {number} totalDuration
 * @returns {boolean}
 */
export function isFullVideoSegment(startSec, endSec, totalDuration) {
  if (!Number.isFinite(totalDuration) || totalDuration < FULL_VIDEO_GUARD_MIN_DURATION_SEC) {
    return false
  }
  const span = Math.max(0, endSec - startSec)
  return span / totalDuration >= FULL_VIDEO_GUARD_MAX_RATIO
}

/**
 * Annotate segments with the >= 75% full-video guardrail flag (`fullVideoGuard` &
 * `demotedByFullVideoGuard`) without dropping them from seekbar visibility.
 *
 * @param {Array<Record<string, any>>} segments
 * @param {number} totalDuration
 * @returns {Array<Record<string, any>>}
 */
export function applyFullVideoGuardrail(segments, totalDuration) {
  if (!Array.isArray(segments) || segments.length === 0) return []
  return segments.map((seg) => {
    const startSec = Number.isFinite(seg.startTime) ? seg.startTime : seg.start
    const endSec = Number.isFinite(seg.endTime) ? seg.endTime : seg.end
    const guarded = isFullVideoSegment(startSec, endSec, totalDuration)
    return {
      ...seg,
      fullVideoGuard: guarded,
      demotedByFullVideoGuard: guarded,
    }
  })
}

/**
 * Normalize, clamp to [0, duration], sort, and merge overlapping or adjacent time ranges.
 *
 * @param {Array<{ start: number, end: number }>} ranges
 * @param {number} [duration]
 * @param {number} [gapToleranceSec]
 * @returns {Array<{ start: number, end: number }>}
 */
export function mergeTimeRanges(
  ranges,
  duration = Infinity,
  gapToleranceSec = DEFAULT_GAP_TOLERANCE_SEC
) {
  const valid = []
  for (const r of ranges) {
    if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) continue
    const start = Math.max(0, Math.min(r.start, duration))
    const end = Math.max(start, Math.min(r.end, duration))
    if (end - start <= 0.05) continue
    valid.push({ start: Number(start.toFixed(2)), end: Number(end.toFixed(2)) })
  }

  if (valid.length <= 1) return valid
  valid.sort((a, b) => a.start - b.start || a.end - b.end)

  const merged = [{ ...valid[0] }]
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1]
    const cur = valid[i]
    if (cur.start <= prev.end + gapToleranceSec) {
      prev.end = Math.max(prev.end, cur.end)
    } else {
      merged.push({ ...cur })
    }
  }
  return merged
}

/**
 * Subtract already-covered intervals from a target interval, returning only unscanned parts.
 *
 * @param {{ start: number, end: number }} target
 * @param {Array<{ start: number, end: number }>} covered
 * @param {number} [minSliverSec]
 * @returns {Array<{ start: number, end: number }>}
 */
export function subtractCoveredRanges(
  target,
  covered,
  minSliverSec = MIN_UNSCANNED_SLIVER_SEC
) {
  if (target.end <= target.start) return []
  const mergedCovered = mergeTimeRanges(covered)
  const result = []
  let cursor = target.start

  for (const cov of mergedCovered) {
    if (cov.end <= cursor) continue
    if (cov.start >= target.end) break

    if (cov.start > cursor) {
      const segEnd = Math.min(cov.start, target.end)
      if (segEnd - cursor >= minSliverSec) {
        result.push({
          start: Number(cursor.toFixed(2)),
          end: Number(segEnd.toFixed(2)),
        })
      }
    }
    cursor = Math.max(cursor, cov.end)
    if (cursor >= target.end) break
  }

  if (target.end - cursor >= minSliverSec) {
    result.push({
      start: Number(cursor.toFixed(2)),
      end: Number(target.end.toFixed(2)),
    })
  }

  return result
}

/**
 * @param {number} time
 * @param {Array<{ start: number, end: number }>} ranges
 * @param {number} [toleranceSec]
 * @returns {{ start: number, end: number } | null}
 */
export function findContainingRange(time, ranges, toleranceSec = 0.5) {
  for (const r of ranges) {
    if (time >= r.start - toleranceSec && time <= r.end + toleranceSec) {
      return r
    }
  }
  return null
}

/**
 * @param {Array<{ start: number, end: number }>} ranges
 * @returns {number}
 */
export function getTotalScannedSeconds(ranges) {
  return mergeTimeRanges(ranges).reduce((acc, r) => acc + Math.max(0, r.end - r.start), 0)
}

/**
 * Merge newly discovered window segments into existing segments without creating duplicates.
 *
 * @param {Array<Record<string, any>>} existing
 * @param {Array<Record<string, any>>} incoming
 * @returns {Array<Record<string, any>>}
 */
export function mergeDiscoveredSegments(existing, incoming) {
  const all = [...existing, ...incoming].sort((a, b) => a.start - b.start || a.end - b.end)
  if (all.length === 0) return []
  const merged = []
  const lastByCategory = new Map()

  for (const seg of all) {
    const prev = lastByCategory.get(seg.category)
    if (prev && seg.start <= prev.end + 2.5) {
      prev.end = Math.max(prev.end, seg.end)
      prev.confidence = Math.max(prev.confidence, seg.confidence)
      if (seg.reason && (!prev.reason || !prev.reason.includes(seg.reason))) {
        prev.reason = prev.reason ? `${prev.reason}; ${seg.reason}`.slice(0, 90) : seg.reason
      }
      prev.id = `${prev.category}-${Math.round(prev.start * 10)}-${Math.round(prev.end * 10)}`
    } else {
      const copy = { ...seg }
      merged.push(copy)
      lastByCategory.set(copy.category, copy)
    }
  }

  return merged
}

/**
 * @param {{ start: number, end: number }} a
 * @param {{ start: number, end: number }} b
 * @returns {number}
 */
function segmentOverlapSec(a, b) {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))
}

/**
 * @param {{ start: number, end: number }} a
 * @param {{ start: number, end: number }} b
 * @returns {number}
 */
function segmentIou(a, b) {
  const inter = segmentOverlapSec(a, b)
  if (inter <= 0) return 0
  const union = Math.max(a.end, b.end) - Math.min(a.start, b.start)
  return union > 0 ? inter / union : 0
}

/**
 * Stabilize predicted segments inside an expanding streaming scan island so segments never
 * flicker, jitter by 0.2s every batch, or emit half-cut ads right against an unfinished frontier.
 *
 * @param {{
 *   existing: Array<Record<string, any>>,
 *   incoming: Array<Record<string, any>>,
 *   islandStart: number,
 *   islandEnd: number,
 *   totalDuration: number,
 *   isFinalPass: boolean,
 *   frontierGuardSec?: number,
 *   settledMarginSec?: number,
 *   antiJitterThresholdSec?: number,
 *   minUnfinishedIslandSec?: number,
 * }} options
 * @returns {Array<Record<string, any>>}
 */
export function stabilizeStreamingSegments(options) {
  const {
    existing,
    incoming,
    islandStart,
    islandEnd,
    totalDuration,
    isFinalPass,
    frontierGuardSec = 10.0,
    settledMarginSec = 90.0,
    antiJitterThresholdSec = 4.0,
    minUnfinishedIslandSec = 120.0,
  } = options

  const outside = []
  const insideOld = []
  for (const seg of existing) {
    const mid = (seg.start + seg.end) / 2
    if (mid < islandStart - 0.5 || mid > islandEnd + 0.5) {
      outside.push(seg)
    } else {
      insideOld.push(seg)
    }
  }

  if (isFinalPass) {
    return mergeDiscoveredSegments(outside, incoming)
  }

  const hasUnfinishedRightFrontier = totalDuration > 0 && islandEnd < totalDuration - 5.0
  const hasUnfinishedLeftFrontier = islandStart > 5.0
  const islandSpan = Math.max(0, islandEnd - islandStart)

  // Guard against short-window OOD hallucinations (e.g. [0, 60s] prefix lacking main context)
  if (
    (hasUnfinishedRightFrontier || hasUnfinishedLeftFrontier) &&
    islandSpan < minUnfinishedIslandSec
  ) {
    return mergeDiscoveredSegments(outside, [])
  }

  const filteredIncoming = incoming.filter((seg) => {
    if (hasUnfinishedRightFrontier && seg.end >= islandEnd - frontierGuardSec) {
      return false
    }
    if (hasUnfinishedLeftFrontier && seg.start <= islandStart + frontierGuardSec) {
      return false
    }
    return true
  })

  const usedIncoming = new Set()
  const stabilizedInside = []

  for (const oldSeg of insideOld) {
    const isSettledRight =
      !hasUnfinishedRightFrontier || oldSeg.end <= islandEnd - settledMarginSec
    const isSettledLeft =
      !hasUnfinishedLeftFrontier || oldSeg.start >= islandStart + settledMarginSec
    const isSettled = isSettledRight && isSettledLeft

    let bestIdx = -1
    let bestIou = 0
    for (let i = 0; i < filteredIncoming.length; i++) {
      if (usedIncoming.has(i)) continue
      const cand = filteredIncoming[i]
      if (cand.category !== oldSeg.category) continue
      const iou = segmentIou(oldSeg, cand)
      const ov = segmentOverlapSec(oldSeg, cand)
      const minLen = Math.max(0.5, Math.min(oldSeg.end - oldSeg.start, cand.end - cand.start))
      if ((iou >= 0.4 || ov / minLen >= 0.5) && iou >= bestIou) {
        bestIou = iou
        bestIdx = i
      }
    }

    if (bestIdx >= 0) {
      usedIncoming.add(bestIdx)
      const cand = filteredIncoming[bestIdx]
      const deltaStart = Math.abs(cand.start - oldSeg.start)
      const deltaEnd = Math.abs(cand.end - oldSeg.end)
      if (
        isSettled &&
        deltaStart <= antiJitterThresholdSec &&
        deltaEnd <= antiJitterThresholdSec
      ) {
        stabilizedInside.push({
          ...oldSeg,
          confidence: Math.max(oldSeg.confidence, cand.confidence),
        })
      } else {
        stabilizedInside.push(cand)
      }
    } else if (isSettled && oldSeg.confidence >= 0.88) {
      stabilizedInside.push(oldSeg)
    }
  }

  for (let i = 0; i < filteredIncoming.length; i++) {
    if (!usedIncoming.has(i)) {
      stabilizedInside.push(filteredIncoming[i])
    }
  }

  return mergeDiscoveredSegments(outside, stabilizedInside)
}

/**
 * Convert raw decoded SponsorSkipperNet segments to canonical FreeMikuFans NormalizedSegment[]
 * with deterministic UUIDs, source `'sponsorSkipper'`, and >= 75% full-video guardrail flags.
 *
 * @param {Array<{ category: string, start: number, end: number, confidence: number }>} rawSegments
 * @param {{ videoId?: string, cid?: number | string | null, totalDuration?: number }} [meta]
 * @returns {Array<{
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
 * }>}
 */
export function toNormalizedSponsorSegments(rawSegments, meta = {}) {
  if (!Array.isArray(rawSegments) || rawSegments.length === 0) return []
  const videoId = meta.videoId || 'unknown'
  const cid = meta.cid || 0
  const totalDuration = Number(meta.totalDuration) || 0

  return rawSegments
    .filter((seg) => Number.isFinite(seg.start) && Number.isFinite(seg.end) && seg.end > seg.start)
    .map((seg) => {
      const startTime = Math.round(seg.start * 100) / 100
      const endTime = Math.round(seg.end * 100) / 100
      const confidence = Math.round((Number(seg.confidence) || 0) * 10000) / 10000
      const guarded = isFullVideoSegment(startTime, endTime, totalDuration)
      return {
        uuid: `ssn:${videoId}:${cid}:${seg.category}:${Math.round(startTime * 10)}-${Math.round(endTime * 10)}`,
        source: 'sponsorSkipper',
        category: seg.category,
        actionType: 'skip',
        startTime,
        endTime,
        confidence,
        fullVideoGuard: guarded,
        demotedByFullVideoGuard: guarded,
        label: `AI ${Math.round(confidence * 100)}%`,
      }
    })
    .sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime)
}
