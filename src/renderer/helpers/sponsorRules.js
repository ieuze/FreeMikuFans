import { getCategoryRecordKey } from './sponsorblock.js'

const SOURCE_PRIORITY = {
  bsb: 0,
  sponsorSkipper: 1,
  flashDrop: 2,
  uploaderIntro: 3
}

const ADJACENT_MERGE_GAP_SEC = 0.15
const END_OF_VIDEO_GUARD_SEC = 0.5
const SEEK_JUMP_FORWARD_THRESHOLD_SEC = 2.0
const SEEK_JUMP_BACKWARD_THRESHOLD_SEC = 0.25
const FULL_VIDEO_GUARDRAIL_RATIO = 0.75
const OVERLAP_DEDUPE_THRESHOLD = 0.4
const ENDPOINT_MATCH_TOLERANCE_SEC = 3.0
const POI_DEDUPE_TOLERANCE_SEC = 2.0

/**
 * @typedef {'bsb' | 'sponsorSkipper' | 'flashDrop' | 'uploaderIntro'} SegmentSource
 */

/**
 * @typedef {'skip' | 'mute' | 'poi' | 'full'} SegmentActionType
 */

/**
 * @typedef {'autoSkip' | 'promptToSkip' | 'fastForward' | 'mute' | 'showInSeekBar' | 'doNothing'} SegmentSkipMode
 */

/**
 * @typedef {{
 *   uuid: string,
 *   source: SegmentSource,
 *   category: string,
 *   categoryKey: string,
 *   actionType: SegmentActionType,
 *   skipMode: SegmentSkipMode,
 *   startTime: number,
 *   endTime: number,
 *   color?: string,
 *   label?: string,
 *   description?: string,
 *   confidence?: number,
 *   votes?: number,
 *   targetTime?: number,
 *   isFlashDrop?: boolean,
 *   oneShot?: boolean,
 *   demotedByFullVideoGuard?: boolean
 * }} NormalizedSegment
 */

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

/**
 * Check whether two interval segments overlap sufficiently to be considered duplicates.
 * Matches if IoU >= 0.4, overlap/minLength >= 0.4, or both start & end match within ±3s.
 * @param {{ startTime: number, endTime: number }} a
 * @param {{ startTime: number, endTime: number }} b
 * @returns {boolean}
 */
export function areIntervalsOverlappingDuplicates(a, b) {
  const overlap = Math.max(0, Math.min(a.endTime, b.endTime) - Math.max(a.startTime, b.startTime))
  const union = Math.max(a.endTime, b.endTime) - Math.min(a.startTime, b.startTime)
  const minLen = Math.min(a.endTime - a.startTime, b.endTime - b.startTime)

  const iou = union > 0 ? overlap / union : 0
  const overlapRatio = minLen > 0 ? overlap / minLen : 0
  const endpointsMatch =
    Math.abs(a.startTime - b.startTime) <= ENDPOINT_MATCH_TOLERANCE_SEC &&
    Math.abs(a.endTime - b.endTime) <= ENDPOINT_MATCH_TOLERANCE_SEC

  return iou >= OVERLAP_DEDUPE_THRESHOLD ||
    overlapRatio >= OVERLAP_DEDUPE_THRESHOLD ||
    endpointsMatch
}

/**
 * Normalize a raw segment from any bucket into a canonical `NormalizedSegment`.
 * @param {any} raw
 * @param {SegmentSource} bucketSource
 * @param {number} durationSec
 * @returns {NormalizedSegment | null}
 */
function normalizeBucketSegment(raw, bucketSource, durationSec) {
  if (!raw || typeof raw !== 'object') {
    return null
  }

  const source = /** @type {SegmentSource} */ (raw.source || bucketSource)
  const category = String(raw.category || '').trim()
  if (!category) {
    return null
  }

  const categoryKey = String(raw.categoryKey || getCategoryRecordKey(category))
  const actionType = /** @type {SegmentActionType} */ (
    raw.actionType === 'mute' || raw.actionType === 'poi' || raw.actionType === 'full'
      ? raw.actionType
      : 'skip'
  )

  let startTime = Number(raw.startTime)
  let endTime = Number(raw.endTime)

  if (actionType === 'full') {
    startTime = Number.isFinite(startTime) && startTime >= 0 ? startTime : 0
    endTime = Number.isFinite(endTime) && endTime > startTime
      ? endTime
      : (durationSec > 0 ? durationSec : 0)
  } else if (actionType === 'poi') {
    if (!Number.isFinite(startTime) || startTime < 0) {
      return null
    }
    endTime = Number.isFinite(endTime) && endTime >= startTime ? endTime : startTime
  } else {
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime < 0 || endTime <= startTime) {
      return null
    }
  }

  let skipMode = /** @type {SegmentSkipMode} */ (
    raw.skipMode || (actionType === 'mute' ? 'mute' : 'autoSkip')
  )

  let demotedByFullVideoGuard = Boolean(raw.demotedByFullVideoGuard)
  if (
    (source === 'sponsorSkipper' || source === 'flashDrop') &&
    (actionType === 'skip' || actionType === 'mute')
  ) {
    const spanRatio = durationSec > 0 ? (endTime - startTime) / durationSec : 0
    if (spanRatio >= FULL_VIDEO_GUARDRAIL_RATIO || raw.fullVideoGuard === true) {
      demotedByFullVideoGuard = true
      if (skipMode === 'autoSkip' || skipMode === 'fastForward') {
        skipMode = 'promptToSkip'
      }
    }
  }

  const uuid = String(
    raw.uuid ||
    raw.UUID ||
    `${source}:${category}:${startTime.toFixed(2)}-${endTime.toFixed(2)}`
  )

  const targetTime = actionType === 'poi'
    ? (Number.isFinite(Number(raw.targetTime)) ? Number(raw.targetTime) : endTime)
    : (Number.isFinite(Number(raw.targetTime)) ? Number(raw.targetTime) : undefined)

  return {
    ...raw,
    uuid,
    source,
    category,
    categoryKey,
    actionType,
    skipMode,
    startTime,
    endTime,
    targetTime,
    demotedByFullVideoGuard
  }
}

/**
 * Merge segment buckets strictly by priority `bsb > sponsorSkipper > flashDrop > uploaderIntro`.
 * - Deduplicates overlapping interval segments across buckets (IoU >= 0.4, overlapRatio >= 0.4, or ±3s endpoints).
 * - Keeps `poi` highlight points intact (deduped only against nearby `poi` points within ±2s).
 * - Enforces >= 75% full-video guardrail on AI (`sponsorSkipper`) and `flashDrop` segments so an entire video is never auto-skipped.
 * @param {{
 *   bsb?: any[],
 *   sponsorSkipper?: any[],
 *   flashDrop?: any[],
 *   uploaderIntro?: any[] | any | null
 * }} [buckets]
 * @param {{ durationSec?: number }} [options]
 * @returns {NormalizedSegment[]}
 */
export function mergeSegmentBuckets(
  { bsb = [], sponsorSkipper = [], flashDrop = [], uploaderIntro = [] } = {},
  { durationSec = 0 } = {}
) {
  const safeDuration = Number.isFinite(Number(durationSec)) && Number(durationSec) > 0
    ? Number(durationSec)
    : 0

  const normalizedUploaderIntro = Array.isArray(uploaderIntro)
    ? uploaderIntro
    : (uploaderIntro ? [uploaderIntro] : [])

  /** @type {Array<[SegmentSource, any[]]>} */
  const orderedBuckets = [
    ['bsb', Array.isArray(bsb) ? bsb : []],
    ['sponsorSkipper', Array.isArray(sponsorSkipper) ? sponsorSkipper : []],
    ['flashDrop', Array.isArray(flashDrop) ? flashDrop : []],
    ['uploaderIntro', normalizedUploaderIntro]
  ]

  /** @type {NormalizedSegment[]} */
  const acceptedIntervals = []
  /** @type {NormalizedSegment[]} */
  const acceptedPois = []
  /** @type {NormalizedSegment[]} */
  const acceptedFulls = []
  const seenUuids = new Set()
  const seenFullCategories = new Set()

  for (const [bucketSource, rawList] of orderedBuckets) {
    for (const raw of rawList) {
      const seg = normalizeBucketSegment(raw, bucketSource, safeDuration)
      if (!seg || seenUuids.has(seg.uuid)) {
        continue
      }

      if (seg.actionType === 'full') {
        if (seenFullCategories.has(seg.categoryKey)) {
          continue
        }
        seenFullCategories.add(seg.categoryKey)
        seenUuids.add(seg.uuid)
        acceptedFulls.push(seg)
        continue
      }

      if (seg.actionType === 'poi') {
        const target = seg.targetTime ?? seg.endTime ?? seg.startTime
        const duplicatePoi = acceptedPois.some((existing) => {
          const existingTarget = existing.targetTime ?? existing.endTime ?? existing.startTime
          return Math.abs(existingTarget - target) <= POI_DEDUPE_TOLERANCE_SEC
        })
        if (duplicatePoi) {
          continue
        }
        seenUuids.add(seg.uuid)
        acceptedPois.push(seg)
        continue
      }

      // Interval segment (`skip` or `mute`)
      if (bucketSource !== 'bsb') {
        const hasOverlap = acceptedIntervals.some(existing => areIntervalsOverlappingDuplicates(existing, seg))
        if (hasOverlap) {
          continue
        }
      }

      seenUuids.add(seg.uuid)
      acceptedIntervals.push(seg)
    }
  }

  const merged = [...acceptedIntervals, ...acceptedPois, ...acceptedFulls]
  merged.sort((a, b) => {
    if (a.startTime !== b.startTime) {
      return a.startTime - b.startTime
    }
    if (a.endTime !== b.endTime) {
      return a.endTime - b.endTime
    }
    return (SOURCE_PRIORITY[a.source] ?? 99) - (SOURCE_PRIORITY[b.source] ?? 99)
  })
  return merged
}

/**
 * Determine effective playback behavior for an interval segment.
 * @param {NormalizedSegment} seg
 * @returns {'autoSkip' | 'promptToSkip' | 'fastForward' | 'mute' | 'showInSeekBar' | 'doNothing'}
 */
function resolveEffectiveMode(seg) {
  if (!seg || seg.actionType === 'full' || seg.actionType === 'poi') {
    return 'doNothing'
  }
  if (seg.skipMode === 'doNothing' || seg.skipMode === 'showInSeekBar') {
    return seg.skipMode
  }
  if (seg.actionType === 'mute') {
    if (seg.skipMode === 'promptToSkip') {
      return 'promptToSkip'
    }
    return 'mute'
  }
  if (
    seg.skipMode === 'autoSkip' ||
    seg.skipMode === 'promptToSkip' ||
    seg.skipMode === 'fastForward' ||
    seg.skipMode === 'mute'
  ) {
    return seg.skipMode
  }
  return 'showInSeekBar'
}

/**
 * Create a pure JS SponsorBlock / BiliFlashDrop / SponsorSkipperNet playback rules controller.
 * Completely decoupled from DOM/Vue/Shaka so it is deterministically unit-testable in Node.
 * @param {{
 *   onSeek?: (targetTime: number, meta: { reason: string, segment?: NormalizedSegment, segments?: NormalizedSegment[] }) => void,
 *   onSetPlaybackRate?: (rate: number, meta: { active: boolean, segment: NormalizedSegment | null }) => void,
 *   onSetMuted?: (muted: boolean, meta: { active: boolean, segment: NormalizedSegment | null }) => void,
 *   onStateChange?: (uiState: any) => void,
 *   onAutoSkipped?: (event: { segments: NormalizedSegment[], fromTime: number, toTime: number }) => void,
 *   getDuration?: () => number,
 *   getPlaybackRate?: () => number,
 *   getMuted?: () => boolean
 * }} [callbacks]
 */
export function createSponsorRulesController(callbacks = {}) {
  /** @type {NormalizedSegment[]} */
  let segments = []

  const config = {
    skipOnSeek: false,
    fastForwardSpeed: 4,
    durationSec: 0,
    enabled: true
  }

  /** @type {Set<string>} */
  const unskippedUuids = new Set()
  /** @type {Set<string>} */
  const dismissedUuids = new Set()
  /** @type {Set<string>} */
  const triggeredOneShotUuids = new Set()
  /** @type {Set<string>} */
  const seekEnteredUuids = new Set()
  /** @type {Set<string>} */
  const guardedSkipUuids = new Set()
  // A seek can trigger the download of another six-minute danmaku page.
  // Its first segment may continue the same jump on a later timeupdate.
  /** @type {{ startTime: number, endTime: number, needsGuard: boolean } | null} */
  let autoSkipChain = null
  /** @type {Set<string>} */
  const reviewProtectedUntilExitUuids = new Set()
  /** @type {Map<string, { uuid: string, startTime: number, endTime: number }>} */
  const activeReviews = new Map()

  /** @type {{ segment: NormalizedSegment, targetRate: number, originalRate: number } | null} */
  let activeFastForward = null
  /** @type {{ segment: NormalizedSegment, originalMuted: boolean } | null} */
  let activeMute = null
  /** @type {NormalizedSegment | null} */
  let activePrompt = null
  /** @type {NormalizedSegment | null} */
  let activePoi = null
  /** @type {{ segments: NormalizedSegment[], fromTime: number, toTime: number, timestamp: number } | null} */
  let lastSkipped = null
  /** @type {Array<{ segments: NormalizedSegment[], fromTime: number, toTime: number, timestamp: number }>} */
  let skippedHistory = []

  /** @type {number | null} */
  let lastTime = null
  /** @type {number | null} */
  let pendingUserSeekTarget = null
  /** @type {number | null} */
  let internalSeekTarget = null
  let internalRateGuard = false
  let internalMuteGuard = false

  function getState() {
    return {
      activePrompt,
      activeFastForward: activeFastForward
        ? {
            segment: activeFastForward.segment,
            targetRate: activeFastForward.targetRate,
            originalRate: activeFastForward.originalRate
          }
        : null,
      activeMute: activeMute
        ? {
            segment: activeMute.segment,
            originalMuted: activeMute.originalMuted
          }
        : null,
      activePoi,
      lastSkipped,
      skippedHistory: skippedHistory.slice(),
      inReviewUuids: Array.from(activeReviews.keys())
    }
  }

  function emitStateChange() {
    const state = getState()
    callbacks.onStateChange?.(state)
    return state
  }

  function applyPlaybackRate(rate, active, segment) {
    internalRateGuard = true
    try {
      callbacks.onSetPlaybackRate?.(rate, { active, segment })
    } finally {
      internalRateGuard = false
    }
  }

  function applyMuted(muted, active, segment) {
    internalMuteGuard = true
    try {
      callbacks.onSetMuted?.(muted, { active, segment })
    } finally {
      internalMuteGuard = false
    }
  }

  function restoreFastForward(shouldApply = true) {
    if (!activeFastForward) {
      return
    }
    const prev = activeFastForward
    activeFastForward = null
    if (shouldApply) {
      applyPlaybackRate(prev.originalRate, false, null)
    }
  }

  function restoreMute(shouldApply = true) {
    if (!activeMute) {
      return
    }
    const prev = activeMute
    activeMute = null
    if (shouldApply) {
      applyMuted(prev.originalMuted, false, null)
    }
  }

  function performInternalSeek(targetTime, meta) {
    if (meta.reason !== 'autoSkip') { autoSkipChain = null }
    internalSeekTarget = targetTime
    pendingUserSeekTarget = null
    callbacks.onSeek?.(targetTime, meta)
  }

  function isProtectedByActiveReview(seg) {
    if (reviewProtectedUntilExitUuids.has(seg.uuid)) {
      return true
    }
    for (const review of activeReviews.values()) {
      if (seg.startTime < review.endTime && review.startTime < seg.endTime) {
        reviewProtectedUntilExitUuids.add(seg.uuid)
        return true
      }
    }
    return false
  }

  function pruneExitedStates(currentTime) {
    // Prune seek-entered markers once playhead leaves those segments
    for (const uuid of Array.from(seekEnteredUuids)) {
      const seg = segments.find(item => item.uuid === uuid)
      if (!seg || currentTime < seg.startTime || currentTime >= seg.endTime) {
        seekEnteredUuids.delete(uuid)
      }
    }

    // Prune active review windows once playhead leaves the reviewed interval
    for (const [uuid, review] of activeReviews.entries()) {
      if (currentTime >= review.endTime || currentTime < review.startTime - 1.0) {
        activeReviews.delete(uuid)
      }
    }

    // Prune overlap-protected segments once playhead exits them AND no active review overlaps them
    for (const uuid of Array.from(reviewProtectedUntilExitUuids)) {
      const seg = segments.find(item => item.uuid === uuid)
      if (!seg || currentTime < seg.startTime || currentTime >= seg.endTime) {
        reviewProtectedUntilExitUuids.delete(uuid)
      }
    }
  }

  /**
   * @param {NormalizedSegment[]} nextSegments
   */
  function setSegments(nextSegments) {
    segments = Array.isArray(nextSegments) ? nextSegments.slice() : []
    // The player stops sending time updates once the last segment disappears.
    // Reconcile active effects here, including when settings change the action.
    const retained = previous => segments.some(seg =>
      seg.uuid === previous.uuid &&
      seg.actionType === previous.actionType &&
      seg.skipMode === previous.skipMode &&
      seg.startTime === previous.startTime &&
      seg.endTime === previous.endTime)
    if (activeFastForward && !retained(activeFastForward.segment)) {
      restoreFastForward()
    }
    if (activeMute && !retained(activeMute.segment)) {
      restoreMute()
    }
    if (activePrompt && !retained(activePrompt)) {
      activePrompt = null
    }
    if (activePoi && !retained(activePoi)) {
      activePoi = null
    }
    return emitStateChange()
  }

  /**
   * @param {{
   *   skipOnSeek?: boolean,
   *   fastForwardSpeed?: number,
   *   durationSec?: number,
   *   enabled?: boolean
   * }} [nextConfig]
   */
  function setConfig(nextConfig = {}) {
    if (typeof nextConfig.skipOnSeek === 'boolean') {
      config.skipOnSeek = nextConfig.skipOnSeek
    }
    if (Number.isFinite(Number(nextConfig.fastForwardSpeed))) {
      config.fastForwardSpeed = clamp(Number(nextConfig.fastForwardSpeed), 1.5, 16)
    }
    if (Number.isFinite(Number(nextConfig.durationSec)) && Number(nextConfig.durationSec) >= 0) {
      config.durationSec = Number(nextConfig.durationSec)
    }
    if (typeof nextConfig.enabled === 'boolean') {
      config.enabled = nextConfig.enabled
      if (!config.enabled) {
        restoreFastForward(true)
        restoreMute(true)
        activePrompt = null
        activePoi = null
      }
    }
    return emitStateChange()
  }

  /**
   * Reset all per-video state (call when switching videos or unmounting).
   * @param {{ restorePlayback?: boolean }} [options]
   */
  function reset(options = {}) {
    const shouldRestore = options.restorePlayback !== false
    restoreFastForward(shouldRestore)
    restoreMute(shouldRestore)
    unskippedUuids.clear()
    dismissedUuids.clear()
    triggeredOneShotUuids.clear()
    seekEnteredUuids.clear()
    guardedSkipUuids.clear()
    autoSkipChain = null
    reviewProtectedUntilExitUuids.clear()
    activeReviews.clear()
    activePrompt = null
    activePoi = null
    lastSkipped = null
    skippedHistory = []
    lastTime = null
    pendingUserSeekTarget = null
    internalSeekTarget = null
    return emitStateChange()
  }

  /**
   * Notify controller that the user manually initiated a seek to `targetTime`.
   * @param {number} targetTime
   */
  function onSeeking(targetTime) {
    if (!Number.isFinite(Number(targetTime))) {
      return
    }
    const target = Number(targetTime)
    // Ignore seeking events triggered by our own programmatic seek
    if (internalSeekTarget !== null && Math.abs(target - internalSeekTarget) <= 0.75) {
      return
    }
    autoSkipChain = null
    pendingUserSeekTarget = target
    if (!config.skipOnSeek) {
      for (const seg of segments) {
        if (
          (seg.actionType === 'skip' || seg.actionType === 'mute') &&
          seg.startTime <= target &&
          target < seg.endTime
        ) {
          seekEnteredUuids.add(seg.uuid)
        }
      }
    }
  }

  /**
   * Notify controller when the video playback rate changes externally (user action).
   * @param {number} newRate
   */
  function onUserRateChange(newRate) {
    if (internalRateGuard || !activeFastForward) {
      return
    }
    if (Math.abs(Number(newRate) - activeFastForward.targetRate) > 0.05) {
      reviewProtectedUntilExitUuids.add(activeFastForward.segment.uuid)
      restoreFastForward(false)
      emitStateChange()
    }
  }

  /**
   * Notify controller when the video mute state changes externally (user action).
   * @param {boolean} isMuted
   */
  function onUserMuteChange(isMuted) {
    if (internalMuteGuard || !activeMute) {
      return
    }
    if (Boolean(isMuted) !== true) {
      reviewProtectedUntilExitUuids.add(activeMute.segment.uuid)
      restoreMute(false)
      emitStateChange()
    }
  }

  /**
   * Main playback tick called on `<video @timeupdate>`.
   * @param {number} currentTime
   * @param {{
   *   duration?: number,
   *   playbackRate?: number,
   *   muted?: boolean,
   *   ended?: boolean,
   *   isSeeking?: boolean
   * }} [opts]
   */
  function onTimeUpdate(currentTime, opts = {}) {
    if (!Number.isFinite(Number(currentTime))) {
      return getState()
    }
    const nowTime = Math.max(0, Number(currentTime))
    const duration = Number.isFinite(Number(opts.duration)) && Number(opts.duration) > 0
      ? Number(opts.duration)
      : (Number(callbacks.getDuration?.()) || config.durationSec || 0)

    if (!config.enabled || opts.ended) {
      autoSkipChain = null
      restoreFastForward(true)
      restoreMute(true)
      activePrompt = null
      activePoi = null
      lastTime = nowTime
      return emitStateChange()
    }

    // Check whether this tick landed from our own internal seek vs a manual user seek
    let isInternalLanding = false
    if (internalSeekTarget !== null && Math.abs(nowTime - internalSeekTarget) <= 1.25) {
      isInternalLanding = true
      internalSeekTarget = null
    }

    const jumpedByUser = !isInternalLanding && (
      Boolean(opts.isSeeking) ||
      pendingUserSeekTarget !== null ||
      (lastTime !== null && (
        nowTime < lastTime - SEEK_JUMP_BACKWARD_THRESHOLD_SEC ||
        nowTime > lastTime + SEEK_JUMP_FORWARD_THRESHOLD_SEC
      ))
    )
    pendingUserSeekTarget = null

    if (autoSkipChain && (jumpedByUser ||
      nowTime > autoSkipChain.endTime + SEEK_JUMP_FORWARD_THRESHOLD_SEC ||
      nowTime < autoSkipChain.endTime - SEEK_JUMP_BACKWARD_THRESHOLD_SEC)) {
      autoSkipChain = null
    }

    if (jumpedByUser && !config.skipOnSeek) {
      for (const seg of segments) {
        if (
          (seg.actionType === 'skip' || seg.actionType === 'mute') &&
          seg.startTime <= nowTime &&
          nowTime < seg.endTime
        ) {
          seekEnteredUuids.add(seg.uuid)
        }
      }
    }

    pruneExitedStates(nowTime)

    // 1. Update upcoming POI highlight
    const upcomingPoi = segments.find((seg) => {
      if (seg.actionType !== 'poi' || seg.skipMode === 'doNothing') {
        return false
      }
      if (dismissedUuids.has(seg.uuid) || unskippedUuids.has(seg.uuid)) {
        return false
      }
      const target = seg.targetTime ?? seg.endTime ?? seg.startTime
      return target > nowTime + 1.0
    }) || null

    if (
      upcomingPoi &&
      upcomingPoi.skipMode === 'autoSkip' &&
      !triggeredOneShotUuids.has(upcomingPoi.uuid) &&
      !jumpedByUser
    ) {
      const target = upcomingPoi.targetTime ?? upcomingPoi.endTime ?? upcomingPoi.startTime
      triggeredOneShotUuids.add(upcomingPoi.uuid)
      const record = {
        segments: [upcomingPoi],
        fromTime: nowTime,
        toTime: target,
        timestamp: Date.now()
      }
      lastSkipped = record
      skippedHistory.push(record)
      activePoi = null
      lastTime = target
      performInternalSeek(target, { reason: 'poi', segment: upcomingPoi, segments: [upcomingPoi] })
      callbacks.onAutoSkipped?.({ segments: [upcomingPoi], fromTime: nowTime, toTime: target })
      return emitStateChange()
    }
    activePoi = upcomingPoi

    // 2. Evaluate auto-skip segments (chaining adjacent/overlapping intervals within 150ms)
    const eligibleAutoSkip = segments.filter((seg) => {
      if (resolveEffectiveMode(seg) !== 'autoSkip' || guardedSkipUuids.has(seg.uuid)) {
        return false
      }
      if (unskippedUuids.has(seg.uuid) || dismissedUuids.has(seg.uuid)) {
        return false
      }
      if (seg.oneShot && triggeredOneShotUuids.has(seg.uuid)) {
        return false
      }
      if (!config.skipOnSeek && seekEnteredUuids.has(seg.uuid)) {
        return false
      }
      if (isProtectedByActiveReview(seg)) {
        return false
      }
      return true
    })

    let mergedEnd = 0
    /** @type {NormalizedSegment[]} */
    const autoSkipBatch = []
    for (const seg of eligibleAutoSkip) {
      if (nowTime >= seg.endTime) {
        continue
      }
      if (
        seg.startTime <= nowTime ||
        (mergedEnd > 0 && seg.startTime <= mergedEnd + ADJACENT_MERGE_GAP_SEC && seg.endTime > mergedEnd)
      ) {
        mergedEnd = Math.max(mergedEnd, seg.endTime)
        autoSkipBatch.push(seg)
      }
    }

    if (autoSkipBatch.length > 0 && mergedEnd > nowTime) {
      const nearVideoEnd = duration > 0 && Math.abs(duration - nowTime) < END_OF_VIDEO_GUARD_SEC
      const targetTime = duration > 0 && mergedEnd > duration - END_OF_VIDEO_GUARD_SEC ? duration : mergedEnd

      // Include a newly loaded continuation at the previous landing point.
      const batchStart = autoSkipBatch[0].startTime
      const previous = autoSkipChain && batchStart <= autoSkipChain.endTime + ADJACENT_MERGE_GAP_SEC
        ? autoSkipChain
        : null
      const startTime = Math.min(previous?.startTime ?? batchStart, batchStart)
      const needsGuard = previous?.needsGuard ||
        autoSkipBatch.some(seg => seg.source === 'flashDrop' || seg.source === 'sponsorSkipper')

      // All links stay manual even after the first prompt is accepted or dismissed.
      const guardBatch = needsGuard && duration > 0 && targetTime - startTime >= duration * FULL_VIDEO_GUARDRAIL_RATIO
      if (guardBatch) {
        for (const seg of autoSkipBatch) {
          guardedSkipUuids.add(seg.uuid)
        }
      } else if (!nearVideoEnd) {
        autoSkipChain = { startTime, endTime: targetTime, needsGuard }
        for (const seg of autoSkipBatch) {
          if (seg.oneShot) {
            triggeredOneShotUuids.add(seg.uuid)
          }
        }

        restoreFastForward(true)
        restoreMute(true)
        activePrompt = null

        const record = {
          segments: autoSkipBatch,
          fromTime: nowTime,
          toTime: targetTime,
          timestamp: Date.now()
        }
        lastSkipped = record
        skippedHistory.push(record)
        lastTime = targetTime

        performInternalSeek(targetTime, { reason: 'autoSkip', segments: autoSkipBatch, segment: autoSkipBatch[0] })
        callbacks.onAutoSkipped?.({ segments: autoSkipBatch, fromTime: nowTime, toTime: targetTime })
        return emitStateChange()
      }
    }

    // 3. Evaluate fast-forward segments
    const activeFastForwardSeg = segments.find((seg) => {
      if (resolveEffectiveMode(seg) !== 'fastForward') {
        return false
      }
      if (seg.startTime > nowTime || nowTime >= seg.endTime) {
        return false
      }
      if (unskippedUuids.has(seg.uuid) || dismissedUuids.has(seg.uuid)) {
        return false
      }
      if (!config.skipOnSeek && seekEnteredUuids.has(seg.uuid)) {
        return false
      }
      if (isProtectedByActiveReview(seg)) {
        return false
      }
      return (seg.endTime - seg.startTime) >= 0.5
    }) || null

    if (activeFastForwardSeg) {
      if (!activeFastForward) {
        const currentRate = Number(opts.playbackRate ?? callbacks.getPlaybackRate?.() ?? 1) || 1
        const configured = clamp(config.fastForwardSpeed, 1.5, 16)
        const targetRate = Math.min(
          16,
          Math.abs(configured - currentRate) <= 0.05
            ? currentRate + configured
            : Math.max(configured, currentRate)
        )
        activeFastForward = {
          segment: activeFastForwardSeg,
          targetRate,
          originalRate: currentRate
        }
        applyPlaybackRate(targetRate, true, activeFastForwardSeg)
      } else if (activeFastForward.segment.uuid !== activeFastForwardSeg.uuid) {
        activeFastForward.segment = activeFastForwardSeg
      }
    } else if (activeFastForward) {
      restoreFastForward(true)
    }

    // 4. Evaluate mute segments
    const activeMuteSeg = segments.find((seg) => {
      if (resolveEffectiveMode(seg) !== 'mute') {
        return false
      }
      if (seg.startTime > nowTime || nowTime >= seg.endTime) {
        return false
      }
      if (unskippedUuids.has(seg.uuid) || dismissedUuids.has(seg.uuid)) {
        return false
      }
      if (isProtectedByActiveReview(seg)) {
        return false
      }
      return true
    }) || null

    if (activeMuteSeg) {
      if (!activeMute) {
        const currentMuted = Boolean(opts.muted ?? callbacks.getMuted?.() ?? false)
        activeMute = {
          segment: activeMuteSeg,
          originalMuted: currentMuted
        }
        if (!currentMuted) {
          applyMuted(true, true, activeMuteSeg)
        }
      } else if (activeMute.segment.uuid !== activeMuteSeg.uuid) {
        activeMute.segment = activeMuteSeg
      }
    } else if (activeMute) {
      restoreMute(true)
    }

    // 5. Evaluate manual prompt segment (promptToSkip OR seek-downgraded autoSkip/fastForward)
    activePrompt = segments.find((seg) => {
      if (seg.startTime > nowTime || nowTime >= seg.endTime) {
        return false
      }
      if (dismissedUuids.has(seg.uuid) || unskippedUuids.has(seg.uuid)) {
        return false
      }
      if (seg.oneShot && triggeredOneShotUuids.has(seg.uuid)) {
        return false
      }
      const mode = resolveEffectiveMode(seg)
      if (mode === 'promptToSkip' || (mode === 'autoSkip' && guardedSkipUuids.has(seg.uuid))) {
        return true
      }
      if (!config.skipOnSeek && seekEnteredUuids.has(seg.uuid) && (mode === 'autoSkip' || mode === 'fastForward')) {
        return true
      }
      return false
    }) || null

    lastTime = nowTime
    return emitStateChange()
  }

  /**
   * Accept the currently active skip prompt (or a specific segment by UUID).
   * @param {string} [uuid]
   * @returns {boolean}
   */
  function acceptPrompt(uuid) {
    const targetSeg = uuid
      ? (activePrompt?.uuid === uuid ? activePrompt : segments.find(seg => seg.uuid === uuid))
      : activePrompt

    if (!targetSeg) {
      return false
    }

    const duration = Number(callbacks.getDuration?.()) || config.durationSec || 0
    let targetTime = targetSeg.targetTime ?? targetSeg.endTime
    if (duration > 0 && targetTime > duration) {
      targetTime = duration
    }

    const fromTime = lastTime ?? targetSeg.startTime
    if (targetSeg.oneShot) {
      triggeredOneShotUuids.add(targetSeg.uuid)
    }

    activePrompt = null
    const record = {
      segments: [targetSeg],
      fromTime,
      toTime: targetTime,
      timestamp: Date.now()
    }
    lastSkipped = record
    skippedHistory.push(record)
    lastTime = targetTime

    performInternalSeek(targetTime, { reason: 'promptSkip', segment: targetSeg, segments: [targetSeg] })
    emitStateChange()
    return true
  }

  /**
   * Dismiss the active prompt / pause fast-forward or mute for this visit.
   * @param {string} [uuid]
   * @returns {boolean}
   */
  function dismissPrompt(uuid) {
    const targetUuid = uuid || activePrompt?.uuid || activeFastForward?.segment.uuid || activeMute?.segment.uuid
    if (!targetUuid) {
      return false
    }

    dismissedUuids.add(targetUuid)
    if (activePrompt?.uuid === targetUuid) {
      activePrompt = null
    }
    if (activeFastForward?.segment.uuid === targetUuid) {
      restoreFastForward(true)
    }
    if (activeMute?.segment.uuid === targetUuid) {
      restoreMute(true)
    }
    emitStateChange()
    return true
  }

  /**
   * Undo the most recent skip (or active fast-forward/mute, or a specific segment UUID)
   * and register an active review interval so overlapping auto-skip segments won't re-trigger!
   * @param {string} [uuid]
   * @returns {boolean}
   */
  function undo(uuid) {
    if (activeFastForward && (!uuid || activeFastForward.segment.uuid === uuid)) {
      const seg = activeFastForward.segment
      unskippedUuids.add(seg.uuid)
      activeReviews.set(seg.uuid, { uuid: seg.uuid, startTime: seg.startTime, endTime: seg.endTime })
      restoreFastForward(true)
      emitStateChange()
      return true
    }

    if (activeMute && (!uuid || activeMute.segment.uuid === uuid)) {
      const seg = activeMute.segment
      unskippedUuids.add(seg.uuid)
      activeReviews.set(seg.uuid, { uuid: seg.uuid, startTime: seg.startTime, endTime: seg.endTime })
      restoreMute(true)
      emitStateChange()
      return true
    }

    let record = lastSkipped
    if (uuid && (!record || !record.segments.some(seg => seg.uuid === uuid))) {
      for (let i = skippedHistory.length - 1; i >= 0; i--) {
        if (skippedHistory[i].segments.some(seg => seg.uuid === uuid)) {
          record = skippedHistory[i]
          break
        }
      }
    }

    if (!record || record.segments.length === 0) {
      return false
    }

    let minStart = Infinity
    let maxEnd = 0
    for (const seg of record.segments) {
      unskippedUuids.add(seg.uuid)
      if (seg.startTime < minStart) minStart = seg.startTime
      if (seg.endTime > maxEnd) maxEnd = seg.endTime
      activeReviews.set(seg.uuid, {
        uuid: seg.uuid,
        startTime: seg.startTime,
        endTime: seg.endTime
      })
    }

    const seekBackTime = Number.isFinite(minStart)
      ? Math.min(minStart, record.fromTime >= minStart ? minStart : record.fromTime)
      : record.fromTime

    if (lastSkipped === record) {
      lastSkipped = null
    }
    lastTime = seekBackTime

    performInternalSeek(seekBackTime, { reason: 'undo', segments: record.segments, segment: record.segments[0] })
    emitStateChange()
    return true
  }

  /**
   * Jump to the active/next POI highlight (`Ctrl+Enter`).
   * @param {number} [currentTime]
   * @returns {NormalizedSegment | null}
   */
  function jumpToPoi(currentTime) {
    const nowTime = Number.isFinite(Number(currentTime)) ? Number(currentTime) : (lastTime ?? 0)
    const poi = activePoi || segments.find((seg) => {
      if (seg.actionType !== 'poi' || seg.skipMode === 'doNothing') {
        return false
      }
      const target = seg.targetTime ?? seg.endTime ?? seg.startTime
      return target > nowTime + 0.5
    }) || segments.find(seg => seg.actionType === 'poi' && seg.skipMode !== 'doNothing') || null

    if (!poi) {
      return null
    }

    const target = poi.targetTime ?? poi.endTime ?? poi.startTime
    triggeredOneShotUuids.add(poi.uuid)
    lastTime = target
    performInternalSeek(target, { reason: 'poi', segment: poi, segments: [poi] })
    emitStateChange()
    return poi
  }

  /**
   * Jump to the next visible non-`full` segment (`Alt+]`).
   * @param {number} currentTime
   * @returns {NormalizedSegment | null}
   */
  function jumpToNextSegment(currentTime) {
    const nowTime = Number.isFinite(Number(currentTime)) ? Number(currentTime) : (lastTime ?? 0)
    const nextSeg = segments.find((seg) => {
      if (seg.actionType === 'full' || seg.skipMode === 'doNothing') {
        return false
      }
      return seg.startTime > nowTime + 0.5
    }) || null

    if (!nextSeg) {
      return null
    }

    if (!config.skipOnSeek) {
      seekEnteredUuids.add(nextSeg.uuid)
    }
    lastTime = nextSeg.startTime
    performInternalSeek(nextSeg.startTime, { reason: 'nextSegment', segment: nextSeg, segments: [nextSeg] })
    emitStateChange()
    return nextSeg
  }

  /**
   * Jump to the previous visible non-`full` segment (`Alt+[`).
   * @param {number} currentTime
   * @returns {NormalizedSegment | null}
   */
  function jumpToPrevSegment(currentTime) {
    const nowTime = Number.isFinite(Number(currentTime)) ? Number(currentTime) : (lastTime ?? 0)
    /** @type {NormalizedSegment | null} */
    let prevSeg = null
    for (const seg of segments) {
      if (seg.actionType === 'full' || seg.skipMode === 'doNothing') {
        continue
      }
      if (seg.startTime < nowTime - 1.5) {
        prevSeg = seg
      } else {
        break
      }
    }

    if (!prevSeg) {
      return null
    }

    if (!config.skipOnSeek) {
      seekEnteredUuids.add(prevSeg.uuid)
    }
    lastTime = prevSeg.startTime
    performInternalSeek(prevSeg.startTime, { reason: 'prevSegment', segment: prevSeg, segments: [prevSeg] })
    emitStateChange()
    return prevSeg
  }

  return {
    setSegments,
    setConfig,
    reset,
    onTimeUpdate,
    onSeeking,
    onUserRateChange,
    onUserMuteChange,
    acceptPrompt,
    dismissPrompt,
    undo,
    jumpToPoi,
    jumpToNextSegment,
    jumpToPrevSegment,
    getState
  }
}
