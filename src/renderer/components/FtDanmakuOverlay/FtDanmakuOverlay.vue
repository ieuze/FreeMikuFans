<template>
  <div
    ref="overlay"
    class="ftDanmakuOverlay"
    aria-hidden="true"
    :data-danmaku-enabled="String(enabled)"
    :data-danmaku-total="items.length"
    :data-danmaku-active="activeCount"
    :data-danmaku-rendered="renderedCount"
  >
    <canvas
      ref="canvas"
      class="ftDanmakuCanvas"
    />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import store from '../../store/index'

const SEGMENT_DURATION_SECONDS = 360
const SEGMENT_PREFETCH_MARGIN_SECONDS = 30
const FIXED_LIFETIME_SECONDS = 4
const BASE_SCROLL_DURATION_SECONDS = 8
const LANE_HORIZONTAL_GAP_PX = 20
const MAX_ACTIVE_ITEMS = 180
const MAX_SPAWN_LAG_SECONDS = 1.5
const FONT_FAMILY = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Hiragino Sans GB", sans-serif'

const props = defineProps({
  videoElement: {
    type: Object,
    default: null
  },
  items: {
    type: Array,
    default: () => ([])
  },
  enabled: {
    type: Boolean,
    default: true
  },
  totalSegments: {
    type: Number,
    default: 1
  },
  loadedSegments: {
    type: [Set, Array],
    default: () => new Set([1])
  }
})

const emit = defineEmits(['request-segment'])

const overlay = useTemplateRef('overlay')
const canvas = useTemplateRef('canvas')

const activeCount = ref(0)
const renderedCount = ref(0)

// #region Vuex Danmaku Settings (Contract C)

const danmakuOpacity = computed(() => {
  const val = Number(store.getters.getDanmakuOpacity)
  if (!Number.isFinite(val)) { return 0.85 }
  return Math.max(0.1, Math.min(1, val))
})

const danmakuFontSize = computed(() => {
  const val = Number(store.getters.getDanmakuFontSize)
  if (!Number.isFinite(val)) { return 24 }
  return Math.max(14, Math.min(40, val))
})

const danmakuSpeed = computed(() => {
  const val = Number(store.getters.getDanmakuSpeed)
  if (!Number.isFinite(val)) { return 1 }
  return Math.max(0.5, Math.min(2, val))
})

const danmakuArea = computed(() => {
  const val = Number(store.getters.getDanmakuArea)
  if (!Number.isFinite(val)) { return 0.75 }
  return Math.max(0.25, Math.min(1, val))
})

const danmakuHideScroll = computed(() => Boolean(store.getters.getDanmakuHideScroll))
const danmakuHideTop = computed(() => Boolean(store.getters.getDanmakuHideTop))
const danmakuHideBottom = computed(() => Boolean(store.getters.getDanmakuHideBottom))
const needsSegments = computed(() => props.enabled || store.getters.getUseDanmakuFlashDrop)

/** @type {import('vue').ComputedRef<Array<{ type: 'regex', regex: RegExp } | { type: 'text', value: string }>>} */
const blockKeywordMatchers = computed(() => {
  const raw = store.getters.getDanmakuBlockKeywords
  if (!raw) { return [] }

  let list = []
  if (Array.isArray(raw)) {
    list = raw
  } else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        list = parsed
      }
    } catch {
      list = raw.split('\n')
    }
  }

  const matchers = []
  for (const entry of list) {
    const keyword = (typeof entry === 'string' ? entry : entry?.name ?? entry?.value ?? '').trim()
    if (!keyword) { continue }

    if (keyword.length > 2 && keyword.startsWith('/') && keyword.lastIndexOf('/') > 0) {
      const lastSlash = keyword.lastIndexOf('/')
      const pattern = keyword.slice(1, lastSlash)
      const flags = keyword.slice(lastSlash + 1)
      try {
        matchers.push({ type: 'regex', regex: new RegExp(pattern, flags || 'i') })
        continue
      } catch {
        // Fall through to literal substring match
      }
    }

    matchers.push({ type: 'text', value: keyword.toLowerCase() })
  }

  return matchers
})

// #endregion Vuex Danmaku Settings

/**
 * Normalize and sort danmaku items by timestamp (seconds) ascending.
 * @type {import('vue').ComputedRef<Array<{
 *   id: string,
 *   timeSec: number,
 *   mode: number,
 *   fontsize: number,
 *   colorHex: string,
 *   content: string,
 *   pool: number
 * }>>}
 */
const normalizedItems = computed(() => {
  const result = []
  let isSorted = true
  let prevTimeSec = -Infinity

  for (let i = 0; i < props.items.length; i++) {
    const item = props.items[i]
    if (!item) { continue }

    const content = typeof item.content === 'string'
      ? item.content
      : (typeof item.text === 'string' ? item.text : '')

    if (!content) { continue }

    const mode = Number(item.mode ?? 1)
    const pool = Number(item.pool ?? 0)
    // Skip code danmaku (mode 8) and special/voting pools (pool 2/3)
    if (mode === 8 || pool === 2 || pool === 3) { continue }

    const timeSec = typeof item.timeSec === 'number'
      ? item.timeSec
      : (Number(item.progress ?? 0) / 1000)

    if (timeSec < prevTimeSec) {
      isSorted = false
    }
    prevTimeSec = timeSec

    const colorHex = item.colorHex ||
      `#${(Number(item.color ?? 0xffffff) & 0xffffff).toString(16).padStart(6, '0')}`

    result.push({
      id: String(item.id || item.idStr || `${timeSec}_${i}`),
      timeSec,
      mode,
      fontsize: Number(item.fontsize ?? 25),
      colorHex,
      content,
      pool
    })
  }

  if (!isSorted) {
    result.sort((a, b) => a.timeSec - b.timeSec)
  }
  return result
})

/** @type {CanvasRenderingContext2D | null} */
let ctx = null
/** @type {ResizeObserver | null} */
let resizeObserver = null
/** @type {number | null} */
let rafId = null
let cssWidth = 0
let cssHeight = 0
let lastFrameMs = 0
let lastVideoTime = 0
let nextIndex = 0

/**
 * @typedef {{
 *   id: string,
 *   text: string,
 *   mode: number,
 *   kind: 'rtl' | 'ltr' | 'top' | 'bottom',
 *   color: string,
 *   font: string,
 *   fontSize: number,
 *   width: number,
 *   x: number,
 *   y: number,
 *   lane: number,
 *   speed: number,
 *   remaining: number
 * }} ActiveDanmaku
 */

/** @type {ActiveDanmaku[]} */
let activeItems = []
const spawnedIds = new Set()
const requestedSegments = new Set()

/**
 * @param {number} segmentIndex
 * @returns {boolean}
 */
function isSegmentLoaded(segmentIndex) {
  if (props.loadedSegments instanceof Set) {
    return props.loadedSegments.has(segmentIndex)
  }
  if (Array.isArray(props.loadedSegments)) {
    return props.loadedSegments.includes(segmentIndex)
  }
  return false
}

/**
 * @param {number} timeSec
 */
function checkSegmentNeeded(timeSec) {
  if (!needsSegments.value || !Number.isFinite(timeSec) || props.totalSegments < 1) { return }

  const safeTime = Math.max(0, timeSec)
  const currentSeg = Math.floor(safeTime / SEGMENT_DURATION_SECONDS) + 1

  if (currentSeg <= props.totalSegments && !isSegmentLoaded(currentSeg) && !requestedSegments.has(currentSeg)) {
    requestedSegments.add(currentSeg)
    emit('request-segment', currentSeg)
  }

  const nextSeg = currentSeg + 1
  if (
    nextSeg <= props.totalSegments &&
    safeTime >= currentSeg * SEGMENT_DURATION_SECONDS - SEGMENT_PREFETCH_MARGIN_SECONDS &&
    !isSegmentLoaded(nextSeg) &&
    !requestedSegments.has(nextSeg)
  ) {
    requestedSegments.add(nextSeg)
    emit('request-segment', nextSeg)
  }
}

/**
 * @param {number} targetTimeSec
 * @returns {number}
 */
function binarySearchIndex(targetTimeSec) {
  const list = normalizedItems.value
  let low = 0
  let high = list.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (list[mid].timeSec < targetTimeSec) {
      low = mid + 1
    } else {
      high = mid
    }
  }
  return low
}

/**
 * @param {number} mode
 * @returns {'rtl' | 'ltr' | 'top' | 'bottom'}
 */
function classifyMode(mode) {
  if (mode === 4) { return 'bottom' }
  if (mode === 5) { return 'top' }
  if (mode === 6) { return 'ltr' }
  return 'rtl'
}

/**
 * @param {{ mode: number, content: string }} item
 * @returns {boolean}
 */
function isItemAllowed(item) {
  const kind = classifyMode(item.mode)
  if ((kind === 'rtl' || kind === 'ltr') && danmakuHideScroll.value) { return false }
  if (kind === 'top' && danmakuHideTop.value) { return false }
  if (kind === 'bottom' && danmakuHideBottom.value) { return false }

  const matchers = blockKeywordMatchers.value
  if (matchers.length > 0) {
    const lowerText = item.content.toLowerCase()
    for (const matcher of matchers) {
      if (matcher.type === 'regex') {
        if (matcher.regex.test(item.content)) { return false }
      } else if (lowerText.includes(matcher.value)) {
        return false
      }
    }
  }

  return true
}

function syncCanvasSize() {
  const overlayEl = overlay.value
  const canvasEl = canvas.value
  if (!overlayEl || !canvasEl) { return }

  const rect = overlayEl.getBoundingClientRect()
  const width = Math.floor(rect.width)
  const height = Math.floor(rect.height)
  if (width <= 0 || height <= 0) { return }

  const dpr = window.devicePixelRatio || 1
  const targetWidth = Math.round(width * dpr)
  const targetHeight = Math.round(height * dpr)

  cssWidth = width
  cssHeight = height

  if (canvasEl.width !== targetWidth || canvasEl.height !== targetHeight) {
    canvasEl.width = targetWidth
    canvasEl.height = targetHeight
  }

  ctx = canvasEl.getContext('2d')
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (props.enabled && activeItems.length > 0) {
      drawFrame()
    }
  }
}

function clearCanvas() {
  if (ctx && cssWidth > 0 && cssHeight > 0) {
    ctx.clearRect(0, 0, cssWidth, cssHeight)
  }
}

function clearActive() {
  activeItems = []
  spawnedIds.clear()
  if (activeCount.value !== 0) {
    activeCount.value = 0
  }
  clearCanvas()
}

/**
 * @param {number} timeSec
 */
function syncIndexToTime(timeSec) {
  const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0
  nextIndex = binarySearchIndex(Math.max(0, safeTime - 0.1))
  lastVideoTime = safeTime
}

/**
 * Allocate a collision-free lane for the given danmaku.
 * @param {'rtl' | 'ltr' | 'top' | 'bottom'} kind
 * @param {number} textWidth
 * @param {number} speed
 * @param {number} laneHeight
 * @returns {number}
 */
function allocateLane(kind, textWidth, speed, laneHeight) {
  const usableHeight = Math.max(laneHeight, Math.floor(cssHeight * danmakuArea.value))
  const numLanes = Math.max(1, Math.floor(usableHeight / laneHeight))

  if (kind === 'top' || kind === 'bottom') {
    const occupied = new Uint8Array(numLanes)
    for (const active of activeItems) {
      if (active.kind === kind && active.lane >= 0 && active.lane < numLanes) {
        occupied[active.lane] = 1
      }
    }
    for (let lane = 0; lane < numLanes; lane++) {
      if (!occupied[lane]) { return lane }
    }
    return -1
  }

  // Track the most recently spawned item in each lane for scrolling collision checks
  /** @type {(ActiveDanmaku | null)[]} */
  const rightmostPerLane = new Array(numLanes).fill(null)
  for (const active of activeItems) {
    if (active.kind !== kind || active.lane < 0 || active.lane >= numLanes) { continue }
    const existing = rightmostPerLane[active.lane]
    if (!existing) {
      rightmostPerLane[active.lane] = active
    } else if (kind === 'rtl' && active.x + active.width > existing.x + existing.width) {
      rightmostPerLane[active.lane] = active
    } else if (kind === 'ltr' && active.x < existing.x) {
      rightmostPerLane[active.lane] = active
    }
  }

  let bestFallbackLane = -1
  let bestClearance = -Infinity

  for (let lane = 0; lane < numLanes; lane++) {
    const prev = rightmostPerLane[lane]
    if (!prev) { return lane }

    if (kind === 'rtl') {
      const clearance = cssWidth - (prev.x + prev.width)
      if (clearance > bestClearance) {
        bestClearance = clearance
        bestFallbackLane = lane
      }
      if (clearance < LANE_HORIZONTAL_GAP_PX) { continue }

      const prevTimeToExit = (prev.x + prev.width) / prev.speed
      const newTimeToLeftEdge = cssWidth / speed
      if (newTimeToLeftEdge >= prevTimeToExit) {
        return lane
      }
    } else {
      const clearance = prev.x
      if (clearance > bestClearance) {
        bestClearance = clearance
        bestFallbackLane = lane
      }
      if (clearance < LANE_HORIZONTAL_GAP_PX) { continue }

      const prevTimeToExit = (cssWidth - prev.x) / prev.speed
      const newTimeToRightEdge = cssWidth / speed
      if (newTimeToRightEdge >= prevTimeToExit) {
        return lane
      }
    }
  }

  // If all lanes are busy, allow overflow only when density is moderate and lane has positive clearance
  if (activeItems.length < MAX_ACTIVE_ITEMS / 2 && bestClearance > 0) {
    return bestFallbackLane
  }

  return -1
}

/**
 * @param {{
 *   id: string,
 *   timeSec: number,
 *   mode: number,
 *   fontsize: number,
 *   colorHex: string,
 *   content: string
 * }} item
 */
function spawnItem(item) {
  if (!ctx || cssWidth <= 0 || cssHeight <= 0) { return }
  if (activeItems.length >= MAX_ACTIVE_ITEMS) { return }

  const kind = classifyMode(item.mode)
  const basePx = danmakuFontSize.value
  const scale = item.fontsize > 0 ? Math.min(1.4, Math.max(0.75, item.fontsize / 25)) : 1
  const fontSize = Math.round(basePx * scale)
  const font = `bold ${fontSize}px ${FONT_FAMILY}`

  ctx.font = font
  const textWidth = ctx.measureText(item.content).width
  if (textWidth <= 0) { return }

  const laneHeight = Math.ceil(basePx * 1.32)
  const scrollDuration = BASE_SCROLL_DURATION_SECONDS / danmakuSpeed.value
  const speed = (kind === 'rtl' || kind === 'ltr')
    ? (cssWidth + textWidth) / scrollDuration
    : 0

  const lane = allocateLane(kind, textWidth, speed, laneHeight)
  if (lane < 0) { return }

  let x
  let y
  const topPadding = 8
  const bottomPadding = 8

  if (kind === 'rtl') {
    x = cssWidth
    y = topPadding + lane * laneHeight
  } else if (kind === 'ltr') {
    x = -textWidth
    y = topPadding + lane * laneHeight
  } else if (kind === 'top') {
    x = Math.max(8, (cssWidth - textWidth) / 2)
    y = topPadding + lane * laneHeight
  } else {
    x = Math.max(8, (cssWidth - textWidth) / 2)
    y = cssHeight - bottomPadding - (lane + 1) * laneHeight
    if (y < topPadding) { return }
  }

  activeItems.push({
    id: item.id,
    text: item.content,
    mode: item.mode,
    kind,
    color: item.colorHex,
    font,
    fontSize,
    width: textWidth,
    x,
    y,
    lane,
    speed,
    remaining: FIXED_LIFETIME_SECONDS
  })

  renderedCount.value++
}

function drawFrame() {
  if (!ctx || cssWidth <= 0 || cssHeight <= 0) { return }

  ctx.clearRect(0, 0, cssWidth, cssHeight)
  if (activeItems.length === 0) { return }

  ctx.save()
  ctx.globalAlpha = danmakuOpacity.value
  ctx.textBaseline = 'top'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'

  let lastFont = ''
  for (let i = 0; i < activeItems.length; i++) {
    const item = activeItems[i]
    if (item.font !== lastFont) {
      ctx.font = item.font
      ctx.lineWidth = Math.max(2, Math.round(item.fontSize / 10))
      lastFont = item.font
    }
    ctx.strokeText(item.text, item.x, item.y)
    ctx.fillStyle = item.color
    ctx.fillText(item.text, item.x, item.y)
  }

  ctx.restore()
}

/**
 * @param {number} nowMs
 */
function tick(nowMs) {
  rafId = null

  const videoEl = props.videoElement
  if (!props.enabled || !videoEl || videoEl.paused || videoEl.ended) {
    return
  }

  if (cssWidth <= 0 || cssHeight <= 0) {
    syncCanvasSize()
  }

  const currentTime = videoEl.currentTime
  const playbackRate = Number.isFinite(videoEl.playbackRate) && videoEl.playbackRate > 0
    ? videoEl.playbackRate
    : 1

  // Detect unannounced jumps (e.g. SponsorBlock auto-skip or programmatic seek)
  if (Math.abs(currentTime - lastVideoTime) > 2.0) {
    clearActive()
    syncIndexToTime(currentTime)
  }

  const rawDtSec = lastFrameMs > 0 ? Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) / 1000)) : (1 / 60)
  const videoDtSec = rawDtSec * playbackRate
  lastFrameMs = nowMs
  lastVideoTime = currentTime

  // Advance and prune active items
  const remainingActive = []
  for (let i = 0; i < activeItems.length; i++) {
    const item = activeItems[i]
    if (item.kind === 'rtl') {
      item.x -= item.speed * videoDtSec
      if (item.x + item.width >= 0) {
        remainingActive.push(item)
      }
    } else if (item.kind === 'ltr') {
      item.x += item.speed * videoDtSec
      if (item.x <= cssWidth) {
        remainingActive.push(item)
      }
    } else {
      item.remaining -= videoDtSec
      if (item.remaining > 0) {
        remainingActive.push(item)
      }
    }
  }
  activeItems = remainingActive

  // Spawn newly due items
  const list = normalizedItems.value
  while (nextIndex < list.length && list[nextIndex].timeSec <= currentTime) {
    const item = list[nextIndex++]
    if (currentTime - item.timeSec > MAX_SPAWN_LAG_SECONDS) { continue }
    if (spawnedIds.has(item.id)) { continue }
    spawnedIds.add(item.id)
    if (spawnedIds.size > 10000) {
      spawnedIds.clear()
    }
    if (isItemAllowed(item)) {
      spawnItem(item)
    }
  }

  if (activeCount.value !== activeItems.length) {
    activeCount.value = activeItems.length
  }

  drawFrame()

  rafId = window.requestAnimationFrame(tick)
}

function startLoop() {
  if (rafId !== null) { return }
  const videoEl = props.videoElement
  if (!props.enabled || !videoEl || videoEl.paused || videoEl.ended) { return }

  lastFrameMs = performance.now()
  rafId = window.requestAnimationFrame(tick)
}

function stopLoop() {
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId)
    rafId = null
  }
  lastFrameMs = 0
}

function pruneUnloadedRequestedSegments() {
  for (const seg of requestedSegments) {
    if (!isSegmentLoaded(seg)) {
      requestedSegments.delete(seg)
    }
  }
}

function handlePlay() {
  if (!needsSegments.value) { return }
  const videoEl = props.videoElement
  if (videoEl) {
    lastVideoTime = videoEl.currentTime
    pruneUnloadedRequestedSegments()
    checkSegmentNeeded(videoEl.currentTime)
  }
  startLoop()
}

// FlashDrop also needs upcoming comments while the rendering loop is stopped.
function handleTimeUpdate() {
  if (props.videoElement) {
    checkSegmentNeeded(props.videoElement.currentTime)
  }
}

function handlePause() {
  stopLoop()
}

function handleEnded() {
  stopLoop()
}

function handleSeeking() {
  stopLoop()
  clearActive()
}

function handleSeeked() {
  const videoEl = props.videoElement
  if (!videoEl) { return }

  clearActive()
  syncIndexToTime(videoEl.currentTime)
  pruneUnloadedRequestedSegments()
  checkSegmentNeeded(videoEl.currentTime)

  if (props.enabled && !videoEl.paused && !videoEl.ended) {
    startLoop()
  }
}

/**
 * @param {HTMLVideoElement | null} videoEl
 */
function detachVideoListeners(videoEl) {
  if (!videoEl) { return }
  videoEl.removeEventListener('play', handlePlay)
  videoEl.removeEventListener('playing', handlePlay)
  videoEl.removeEventListener('timeupdate', handleTimeUpdate)
  videoEl.removeEventListener('pause', handlePause)
  videoEl.removeEventListener('ended', handleEnded)
  videoEl.removeEventListener('seeking', handleSeeking)
  videoEl.removeEventListener('seeked', handleSeeked)
}

/**
 * @param {HTMLVideoElement | null} videoEl
 */
function attachVideoListeners(videoEl) {
  if (!videoEl) { return }
  videoEl.addEventListener('play', handlePlay)
  videoEl.addEventListener('playing', handlePlay)
  videoEl.addEventListener('timeupdate', handleTimeUpdate)
  videoEl.addEventListener('pause', handlePause)
  videoEl.addEventListener('ended', handleEnded)
  videoEl.addEventListener('seeking', handleSeeking)
  videoEl.addEventListener('seeked', handleSeeked)

  syncIndexToTime(videoEl.currentTime)
  checkSegmentNeeded(videoEl.currentTime)

  if (props.enabled && !videoEl.paused && !videoEl.ended) {
    startLoop()
  }
}

watch(() => props.videoElement, (newEl, oldEl) => {
  detachVideoListeners(oldEl)
  stopLoop()
  clearActive()
  requestedSegments.clear()
  if (newEl) {
    attachVideoListeners(newEl)
  }
})

watch(needsSegments, handleTimeUpdate)

watch(() => props.enabled, (isEnabled) => {
  if (!isEnabled) {
    stopLoop()
    clearActive()
  } else {
    const videoEl = props.videoElement
    if (videoEl) {
      // Allow a brief lookback so turning danmaku on feels immediate
      nextIndex = binarySearchIndex(Math.max(0, videoEl.currentTime - 0.5))
      lastVideoTime = videoEl.currentTime
      checkSegmentNeeded(videoEl.currentTime)
      if (!videoEl.paused && !videoEl.ended) {
        startLoop()
      }
    }
  }
})

watch(normalizedItems, (newList) => {
  const videoEl = props.videoElement
  if (newList.length === 0) {
    clearActive()
    requestedSegments.clear()
    nextIndex = 0
    return
  }

  if (videoEl) {
    const currentTime = videoEl.currentTime
    // Look back up to MAX_SPAWN_LAG_SECONDS so async-loaded danmaku at current timestamp render immediately
    nextIndex = binarySearchIndex(Math.max(0, currentTime - MAX_SPAWN_LAG_SECONDS))
    lastVideoTime = currentTime

    if (props.enabled && !videoEl.paused && !videoEl.ended) {
      startLoop()
    }
  } else {
    nextIndex = 0
  }
})

watch([danmakuHideScroll, danmakuHideTop, danmakuHideBottom, blockKeywordMatchers], () => {
  if (activeItems.length === 0) { return }
  activeItems = activeItems.filter(item => isItemAllowed({ mode: item.mode, content: item.text }))
  if (activeCount.value !== activeItems.length) {
    activeCount.value = activeItems.length
  }
  drawFrame()
})

watch(danmakuOpacity, () => {
  if (props.enabled && activeItems.length > 0) {
    drawFrame()
  }
})

onMounted(() => {
  syncCanvasSize()
  if (overlay.value) {
    resizeObserver = new ResizeObserver(syncCanvasSize)
    resizeObserver.observe(overlay.value)
  }
  if (props.videoElement) {
    attachVideoListeners(props.videoElement)
  }
})

onBeforeUnmount(() => {
  stopLoop()
  detachVideoListeners(props.videoElement)
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  clearActive()
})
</script>

<style scoped src="./FtDanmakuOverlay.css" />
