<template>
  <div
    ref="overlayRoot"
    class="ftFramegenOverlay"
    :data-framegen-state="framegenState"
    :data-framegen-fps="String(displayedFps)"
    :data-framegen-model="activeModelLabel"
    :data-framegen-backend="activeBackendLabel"
  >
    <canvas
      ref="canvas"
      class="ftFramegenCanvas"
      :class="{ isVisible: canvasVisible }"
      aria-hidden="true"
    />
    <div
      v-if="showHudPill"
      class="ftFramegenHud"
      aria-hidden="true"
    >
      <span class="ftFramegenHudState">{{ hudStateText }}</span>
      <span
        v-if="displayedFps > 0"
        class="ftFramegenHudFps"
      >
        {{ t('Video.Player.Framegen.Hud Fps', { fps: displayedFps }) }}
      </span>
      <span
        v-if="activeModelLabel"
        class="ftFramegenHudModel"
      >
        {{ activeModelLabel }}
      </span>
    </div>
    <div
      v-if="showCompareHandle"
      class="ftFramegenCompareLayer"
    >
      <span class="ftFramegenCompareBadge compareOriginal">
        {{ t('Video.Player.Framegen.Compare Original') }}
      </span>
      <span class="ftFramegenCompareBadge compareEnhanced">
        {{ t('Video.Player.Framegen.Compare Enhanced') }}
      </span>
      <div
        ref="compareHandle"
        class="ftFramegenCompareDivider"
        role="slider"
        tabindex="0"
        :aria-label="t('Video.Player.Framegen.Compare Slider')"
        :aria-valuemin="5"
        :aria-valuemax="95"
        :aria-valuenow="Math.round(compareSplitX * 100)"
        :style="{ insetInlineStart: `${compareSplitX * 100}%` }"
        @pointerdown="handleComparePointerDown"
        @keydown="handleCompareKeydown"
      >
        <span
          class="ftFramegenCompareKnob"
          aria-hidden="true"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../../store/index'
import {
  CostSampler,
  LIGHT_MODEL,
  MODEL,
  Presenter,
  Upscaler,
  VideoSource,
  getFramegenEngine,
  isFramegenModelInstalled,
  isNeutralPictureMode,
  normalizeSharpness,
  probeFramegenGpuCapabilities,
  stageStore,
  subscribeFramegenEngineReset,
  tuneStore,
} from '../../helpers/framegen/index'

const MAX_INPUTS = 24
const MAX_OUTPUTS = 20
const OUTPUT_HOLD_MS = 250
const HUD_INTERVAL_MS = 400
const FAST_FORWARD_THRESHOLD = 2.5
const TEXTURE_USAGE = globalThis.GPUTextureUsage || {
  COPY_DST: 0x02,
  TEXTURE_BINDING: 0x04,
  RENDER_ATTACHMENT: 0x10,
}

const props = defineProps({
  videoElement: {
    type: Object,
    default: null,
  },
  enabled: {
    type: Boolean,
    default: false,
  },
  playbackRate: {
    type: Number,
    default: 1,
  },
  isSeeking: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['status-change'])

const { t } = useI18n()

const overlayRoot = useTemplateRef('overlayRoot')
const canvas = useTemplateRef('canvas')
const compareHandle = useTemplateRef('compareHandle')

// #region Vuex Framegen Settings

const targetRate = computed(() => store.getters.getFramegenTargetRate || 'auto')
const qualitySetting = computed(() => store.getters.getFramegenQuality || 'auto')
const animeMode = computed(() => Boolean(store.getters.getFramegenAnimeMode))
const subtitleProtection = computed(() => store.getters.getFramegenSubtitleProtection !== false)
const upscaleEnabled = computed(() => Boolean(store.getters.getFramegenUpscale))
const pictureModeSetting = computed(() => store.getters.getFramegenPictureMode || 'standard')
const sharpnessSetting = computed(() => {
  const num = Number(store.getters.getFramegenSharpness)
  return Number.isFinite(num) && num > 0 ? num : 0
})
const hdrEnabled = computed(() => Boolean(store.getters.getFramegenHdr))
const compareSplitEnabled = computed(() => Boolean(store.getters.getFramegenCompareSplit))
const showHudSetting = computed(() => Boolean(store.getters.getFramegenShowHud))

// #endregion Vuex Framegen Settings

// #region Reactive Status & UI State

/** @type {import('vue').Ref<'off' | 'preparing' | 'active' | 'passthrough' | 'unavailable' | 'not-installed'>} */
const framegenState = ref('off')
const displayedFps = ref(0)
const activeModelLabel = ref('')
const activeBackendLabel = ref('')
const canvasVisible = ref(false)
const compareSplitX = ref(0.5)
const inPictureInPicture = ref(false)
const pausedFrameStepping = ref(false)
const sourceMatchesDisplay = ref(false)
const backendHasF16 = ref(false)
const displaySupportsHdr = ref(false)

const hasVisualEffects = computed(() => {
  return (upscaleEnabled.value && backendHasF16.value) ||
    (hdrEnabled.value && displaySupportsHdr.value) ||
    normalizeSharpness(sharpnessSetting.value) > 0 ||
    !isNeutralPictureMode(pictureModeSetting.value) ||
    compareSplitEnabled.value
})

const showHudPill = computed(() => {
  return showHudSetting.value && framegenState.value !== 'off'
})

const showCompareHandle = computed(() => {
  return compareSplitEnabled.value &&
    canvasVisible.value &&
    framegenState.value === 'active'
})

const hudStateText = computed(() => {
  switch (framegenState.value) {
    case 'active':
      return t('Video.Player.Framegen.On')
    case 'preparing':
      return t('Video.Player.Framegen.Preparing')
    case 'passthrough':
      return t('Video.Player.Framegen.Passthrough')
    case 'unavailable':
      return t('Video.Player.Framegen.Unavailable')
    case 'not-installed':
      return t('Video.Player.Framegen.Not Installed')
    default:
      return t('Video.Player.Framegen.Off')
  }
})

// #endregion Reactive Status & UI State

// #region Per-Video WebGPU Runtime State (Singleton EngineBackend lives in engineManager.js)

/** @type {import('../../helpers/framegen/engineManager').EngineBackend | null} */
let backend = null
/** @type {Presenter | null} */
let presenter = null
/** @type {Upscaler | null} */
let upscaler = null
/** @type {any} */
let stream = null
/** @type {VideoSource | null} */
let videoSource = null
/** @type {any} */
let pacer = null
/** @type {CostSampler | null} */
let costSampler = null
/** @type {{ costSample: (...args: any[]) => boolean, wantsPair: () => boolean } | null} */
let costSink = null
/** @type {{ texture: GPUTexture, width: number, height: number, source: VideoSource } | null} */
let pictureInput = null
/** @type {ResizeObserver | null} */
let resizeObserver = null
/** @type {(() => void) | null} */
let unsubscribeEngineReset = null

let activeEpoch = 0
let sourceGen = 0
let running = false
let settlingPromise = null
let streamKey = ''
let pacerKey = ''
let currentSpec = null
let currentStage = null
let poolDims = null
let busyEpoch = null
let rvfcId = null
let rvfcVideo = null
let rafId = null
let lastPts = null
let lastPresentedFrames = null
let lastSourcePts = NaN
let sourceRun = 0
let sourceRunSlow = false
let slowSource = false
let sourceIntervalMs = 42
let prevSlot = -1
let lastShownSource = -1
let recentSlots = []
let outputSlots = []
let compareRing = []
let fpsWin = []
let lastHudAt = 0
let lastEmittedKey = ''
let lastStatusReason = null
let activeComparePointerId = null
let pausedLastTime = NaN

// #endregion Per-Video WebGPU Runtime State

/**
 * @param {'off' | 'preparing' | 'active' | 'passthrough' | 'unavailable' | 'not-installed'} state
 * @param {string | null} [reason]
 */
function updateState(state, reason = null) {
  framegenState.value = state
  lastStatusReason = reason
  emitStatus(false)
}

/**
 * @param {boolean} [force]
 */
function emitStatus(force = false) {
  const payload = {
    state: framegenState.value,
    fps: displayedFps.value,
    model: activeModelLabel.value,
    backend: activeBackendLabel.value,
    reason: lastStatusReason,
  }
  const key = `${payload.state}|${payload.fps}|${payload.model}|${payload.backend}|${payload.reason || ''}`
  if (!force && key === lastEmittedKey) {
    return
  }
  lastEmittedKey = key
  emit('status-change', payload)
}

/**
 * @returns {number}
 */
function getEffectivePlaybackRate() {
  const propRate = Math.abs(Number(props.playbackRate) || 1)
  const videoRate = Math.abs(Number(props.videoElement?.playbackRate) || 1)
  return Math.max(0.01, propRate, videoRate)
}

/**
 * Evaluates automatic passthrough guards:
 * PiP, SponsorBlock fast-forward (> 2.5x), seeking/paused frame-stepping,
 * or source FPS already matching display Hz without visual effects.
 *
 * @returns {string | null}
 */
function getPassthroughReason() {
  const videoEl = props.videoElement
  if (inPictureInPicture.value || (videoEl && document.pictureInPictureElement === videoEl)) {
    return 'pip'
  }
  if (getEffectivePlaybackRate() > FAST_FORWARD_THRESHOLD) {
    return 'fast-forward'
  }
  if (props.isSeeking || Boolean(videoEl?.seeking)) {
    return 'seeking'
  }
  if (pausedFrameStepping.value) {
    return 'paused-frame-step'
  }
  if (sourceMatchesDisplay.value && !hasVisualEffects.value) {
    return 'source-matches-display'
  }
  return null
}

/**
 * @param {any} targetStream
 * @returns {{ label: string, iterations: number, pairMs: number | null, internal: [number, number] } | null}
 */
function extractStage(targetStream) {
  try {
    const report = targetStream.report()
    const label = report.precise_motion ? `precise x${report.precise_iterations}` : `plain k${report.k}`
    const iterations = report.precise_motion ? report.precise_iterations : 0
    return {
      label,
      iterations,
      pairMs: report.precise_pair_ms ?? null,
      internal: [report.internal_width, report.internal_height],
    }
  } catch {
    return null
  }
}

function resetSlots() {
  prevSlot = -1
  lastShownSource = -1
  recentSlots = []
  outputSlots = []
  compareRing = []
  lastPts = null
  lastPresentedFrames = null
}

function hideCanvasInstant() {
  if (canvasVisible.value) {
    canvasVisible.value = false
  }
}

function cancelLoops() {
  activeEpoch++
  settlingPromise = null
  busyEpoch = null
  if (rvfcId !== null && rvfcVideo && typeof rvfcVideo.cancelVideoFrameCallback === 'function') {
    try {
      rvfcVideo.cancelVideoFrameCallback(rvfcId)
    } catch {
      // Video element may already be detached
    }
  }
  rvfcId = null
  rvfcVideo = null
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  return activeEpoch
}

function freeStream() {
  costSink = null
  costSampler = null
  if (videoSource) {
    videoSource.destroy()
    videoSource = null
  }
  if (stream) {
    if (backend && !backend.freed) {
      backend.rememberKernels()
    }
    try { stream.free() } catch {}
    stream = null
  }
  streamKey = ''
  currentSpec = null
  currentStage = null
}

function freePictureInput() {
  if (!pictureInput) {
    return
  }
  presenter?.invalidate()
  try { pictureInput.source.destroy() } catch {}
  try { pictureInput.texture.destroy() } catch {}
  pictureInput = null
}

function freePacer() {
  if (pacer) {
    try { pacer.free() } catch {}
    pacer = null
  }
  pacerKey = ''
}

function teardownPerVideo() {
  running = false
  cancelLoops()
  freeStream()
  freePacer()
  freePictureInput()
  if (upscaler) {
    try { upscaler.destroy() } catch {}
    upscaler = null
  }
  if (presenter) {
    try { presenter.destroy() } catch {}
    presenter = null
  }
  poolDims = null
  fpsWin = []
  displayedFps.value = 0
  sourceMatchesDisplay.value = false
  pausedFrameStepping.value = false
  hideCanvasInstant()
  resetSlots()
}

function resetPipeline(hideNow) {
  const now = performance.now()
  // The last planner verdict is only valid for the previous source/display timing.
  // Both capture and the planner tick are suspended while this flag is set.
  sourceMatchesDisplay.value = false
  sourceGen++
  resetSlots()
  poolDims = null
  if (stream) {
    try { stream.reset() } catch {}
  }
  if (pacer) {
    pacerKey = ''
    ensurePacer(now)
    try { pacer.reset(now) } catch {}
  }
  if (hideNow) {
    hideCanvasInstant()
  }
}

function syncCanvasBackingSize() {
  const rootEl = overlayRoot.value
  const canvasEl = canvas.value
  const videoEl = props.videoElement
  if (!rootEl || !canvasEl || !videoEl) {
    return
  }

  const rect = rootEl.getBoundingClientRect()
  const cssW = Math.floor(rect.width)
  const cssH = Math.floor(rect.height)
  if (cssW < 8 || cssH < 8) {
    return
  }

  const dpr = window.devicePixelRatio || 1
  const srcW = videoEl.videoWidth
  const srcH = videoEl.videoHeight

  let targetW = Math.round(cssW * dpr)
  let targetH = Math.round(cssH * dpr)

  if (srcW > 0 && srcH > 0) {
    const scale = Math.min(targetW / srcW, targetH / srcH)
    targetW = Math.max(1, Math.round(srcW * scale))
    targetH = Math.max(1, Math.round(srcH * scale))
  }

  const maxW = upscaleEnabled.value ? 2560 : 1920
  const maxH = upscaleEnabled.value ? 1440 : 1080
  const cap = Math.min(1, maxW / targetW, maxH / targetH)
  targetW = Math.max(2, Math.round(targetW * cap))
  targetH = Math.max(2, Math.round(targetH * cap))

  if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
    canvasEl.width = targetW
    canvasEl.height = targetH
  }
}

function wantedPoolDims() {
  const videoEl = props.videoElement
  const canvasEl = canvas.value
  const fw = videoEl?.videoWidth || 0
  const fh = videoEl?.videoHeight || 0
  if (!fw || !fh) {
    return [0, 0]
  }

  const maxW = 1920
  const maxH = 1080
  const s = Math.min(1, maxW / fw, maxH / fh)
  const sw = Math.round(fw * s)
  const sh = Math.round(fh * s)
  const ow = canvasEl?.width || 0
  const oh = canvasEl?.height || 0

  if (upscaleEnabled.value && backend?.f16 && Upscaler.needed(sw, sh, ow, oh)) {
    return [sw, sh]
  }
  if (ow > 0 && oh > 0) {
    const k = Math.min(1, Math.max(sw / ow, sh / oh, Math.min(1920 / ow, 1080 / oh)))
    return [Math.max(2, Math.round(ow * k)), Math.max(2, Math.round(oh * k))]
  }
  return [sw, sh]
}

function poolDimsNow() {
  const dims = wantedPoolDims()
  if (!dims[0] || !dims[1]) {
    return dims
  }
  if (poolDims) {
    const tolW = Math.max(16, Math.round(dims[0] * 0.02))
    const tolH = Math.max(16, Math.round(dims[1] * 0.02))
    if (Math.abs(poolDims[0] - dims[0]) <= tolW && Math.abs(poolDims[1] - dims[1]) <= tolH) {
      return poolDims
    }
  }
  poolDims = dims
  return dims
}

function buildPacerOptions() {
  const rate = targetRate.value
  let mode = 'auto'
  if (rate === '2x') {
    mode = { factor: 2 }
  } else if (rate === '60') {
    mode = { target: 60 }
  } else if (rate === '120') {
    mode = { target: 120 }
  }

  const w = currentSpec?.width || 848
  const h = currentSpec?.height || 480
  const linearT = backend?.sessionOptions(currentSpec || { width: w, height: h, res: 480 })?.linearT

  return {
    ...(backend?.pacerDefaults(false) || {}),
    mode,
    fpsLimit: null,
    limitToDisplay: true,
    fillDisplay: false,
    motionAdaptive: true,
    lookahead: Boolean(currentSpec?.video),
    gpuTimestamps: Boolean(backend?.timestamps),
    playbackRate: getEffectivePlaybackRate(),
    midCostSeedMs: linearT ? 1 : 3,
  }
}

function ensurePacer(now = performance.now()) {
  if (!backend || backend.freed) {
    return
  }
  const options = buildPacerOptions()
  const key = JSON.stringify(options)
  if (!pacer) {
    pacer = backend.createPacer(options)
    pacerKey = key
    return
  }
  if (key === pacerKey) {
    return
  }
  pacerKey = key
  try {
    pacer.setOptions(now, options)
  } catch (err) {
    console.warn('[Framegen] Failed to update pacer options:', err)
  }
}

function buildStreamSpec(width, height) {
  const anime = animeMode.value
  const spec = {
    width,
    height,
    res: 480,
    repair: anime ? 2 : 1,
    render: 'bilinear',
    guard: subtitleProtection.value,
    video: false,
    held: Boolean(anime && slowSource),
    integrated: Boolean(backend?.integrated),
    quality: qualitySetting.value,
    tune: null,
  }
  const preferredModel = backend.modelFor(spec, stageStore)
  spec.model = backend.models[preferredModel]
    ? preferredModel
    : (backend.models[MODEL] ? MODEL : LIGHT_MODEL)
  spec.tune = tuneStore.get(backend.tuneKey(spec))
  spec.stage = stageStore.get(backend.stageKey(spec))
  return spec
}

function ensureStream(width, height) {
  if (!backend || backend.freed || !width || !height) {
    return false
  }
  const spec = buildStreamSpec(width, height)
  const key = JSON.stringify({ ...spec, stage: undefined, tune: undefined })
  if (stream && key === streamKey) {
    return false
  }
  const replacing = Boolean(stream)
  const now = performance.now()
  freeStream()
  stream = backend.openStream(spec)
  videoSource = new VideoSource(backend.device, stream)
  currentSpec = spec
  streamKey = key
  activeModelLabel.value = spec.model === LIGHT_MODEL ? 'FlyHighFG2s' : 'FlyHighFG2'
  presenter?.invalidate()
  resetSlots()

  if (pacer) {
    ensurePacer(now)
    pacer.reset(now)
    if (replacing) {
      pacer.modeChange(now)
    }
    const localPacer = pacer
    const localStream = stream
    costSink = {
      costSample: (...args) => stream === localStream && pacer === localPacer && localPacer.costSample(...args),
      wantsPair: () => localPacer.wantsPair(),
    }
    costSampler = new CostSampler(costSink, backend.nudge)
  }
  return true
}

function rememberStage(activeBackend) {
  if (!currentSpec || !currentStage || !activeBackend.autoStage(currentSpec)) {
    return
  }
  const { iterations } = currentStage
  const lines = currentStage.internal[1]
  const known = currentSpec.stage
  if (!known || iterations < known.iterations || lines < (known.lines ?? Infinity)) {
    stageStore.put(activeBackend.stageKey(currentSpec), { iterations, lines, at: Date.now() })
  }
}

async function settleStream(activeBackend, epoch, videoEl) {
  for (let pass = 0; pass < 2 && stream; pass++) {
    const localStream = stream
    try {
      await activeBackend.warmUp(localStream)
    } catch (err) {
      console.warn('[Framegen] Stream warm-up skipped:', err)
    }
    if (epoch !== activeEpoch || props.videoElement !== videoEl || activeBackend.freed) {
      return false
    }
    if (localStream !== stream) {
      break
    }
    currentStage = extractStage(localStream)
    rememberStage(activeBackend)
    activeBackend.rememberKernels()
    if (!activeBackend.outgrown(currentSpec, currentStage)) {
      break
    }
    await activeBackend.loadModel(LIGHT_MODEL)
    if (epoch !== activeEpoch || props.videoElement !== videoEl || activeBackend.freed) {
      return false
    }
    const [w, h] = poolDimsNow()
    ensureStream(w, h)
  }
  return true
}

function configurePresenter() {
  if (!presenter) {
    return
  }
  presenter.configure({
    hdr: hdrEnabled.value && displaySupportsHdr.value,
    hdrPeak: 2,
    sharpness: sharpnessSetting.value,
    pictureMode: pictureModeSetting.value,
  })
}

function ensureUpscaler() {
  if (!backend || backend.freed || !upscaleEnabled.value || !backend.f16) {
    return
  }
  if (!upscaler) {
    upscaler = new Upscaler(backend.device, backend.readModelFile, {
      nudge: backend.nudge,
      log: (...args) => console.warn('[Framegen:SR]', ...args),
    })
  }
  upscaler.load().catch(() => {})
}

function pictureFrame(videoEl) {
  const [width, height] = poolDimsNow()
  if (!width || !height || !backend || backend.freed) {
    return null
  }
  if (!pictureInput || pictureInput.width !== width || pictureInput.height !== height) {
    freePictureInput()
    const texture = backend.device.createTexture({
      label: 'fmf-framegen-picture-input',
      size: [width, height],
      format: 'rgba8unorm',
      usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.COPY_DST | TEXTURE_USAGE.RENDER_ATTACHMENT,
    })
    pictureInput = {
      texture,
      width,
      height,
      source: new VideoSource(backend.device, { inputTexture: () => texture }),
    }
  }
  pictureInput.source.write(0, videoEl)
  return pictureInput.texture
}

function presentTexture(texture, now, { source = -1 } = {}) {
  const canvasEl = canvas.value
  if (!presenter || !canvasEl || !texture) {
    return
  }
  let tex = texture
  if (
    upscaleEnabled.value &&
    backend?.f16 &&
    upscaler?.ready &&
    Upscaler.needed(texture.width, texture.height, canvasEl.width, canvasEl.height) &&
    !upscaler.tooSlow(sourceIntervalMs / getEffectivePlaybackRate() / 2)
  ) {
    tex = upscaler.process(texture, now, costSink) || texture
    if (upscaler.invalidated) {
      upscaler.invalidated = false
      presenter.invalidate()
    }
  }

  let compareTex = null
  if (compareSplitEnabled.value) {
    if (sourceMatchesDisplay.value) {
      compareTex = texture
    } else if (stream) {
      while (compareRing.length > 1 && compareRing[1].at <= now) {
        compareRing.shift()
      }
      if (compareRing.length > 0 && compareRing[0].at <= now) {
        compareTex = stream.inputTexture(compareRing[0].slot)
      }
    }
  }

  const drawn = presenter.present(tex, {
    compare: compareTex,
    splitX: compareSplitX.value,
    width: canvasEl.width,
    height: canvasEl.height,
  })
  if (!drawn) {
    return
  }
  if (source >= 0) {
    lastShownSource = source
  }
  if (!canvasVisible.value) {
    canvasVisible.value = true
  }
  if (framegenState.value !== 'active') {
    updateState('active', null)
  }
  fpsWin.push(now)
  while (fpsWin.length > 0 && fpsWin[0] < now - 1000) {
    fpsWin.shift()
  }
}

function collectInUseSlots() {
  const used = recentSlots.slice()
  for (const item of compareRing) {
    used.push(item.slot)
  }
  if (lastShownSource >= 0) {
    used.push(lastShownSource)
  }
  return used
}

function acquireOutputSlot(now, dueMs) {
  if (!stream) {
    return -1
  }
  const count = stream.report().outputs
  while (outputSlots.length < count) {
    outputSlots.push({ token: null, freeAt: 0 })
  }
  let slot = outputSlots.findIndex(item => item.freeAt <= now)
  if (slot < 0) {
    if (count >= MAX_OUTPUTS) {
      return -1
    }
    slot = stream.addOutput()
    outputSlots[slot] = { token: null, freeAt: 0 }
    presenter?.invalidate()
  }
  outputSlots[slot].token = null
  outputSlots[slot].freeAt = Math.max(now, dueMs) + OUTPUT_HOLD_MS
  return slot
}

function generateRequests(now, requests) {
  if (!requests || requests.length === 0 || !stream || !pacer || !costSampler) {
    return
  }
  for (const req of requests) {
    const out = acquireOutputSlot(now, req.due_ms)
    if (out < 0) {
      pacer.skipped(req.id)
      continue
    }
    let written = false
    try {
      written = costSampler.generate(stream, req, out)
    } catch (err) {
      console.warn('[Framegen] Generate failed:', err)
    }
    const slotObj = outputSlots[out]
    if (written) {
      slotObj.token = req.id >>> 0
      pacer.generated(now, req.id, slotObj.token)
    } else {
      slotObj.freeAt = 0
      pacer.skipped(req.id)
    }
  }
}

function noteSourceInterval(pts) {
  const interval = pts - lastSourcePts
  lastSourcePts = pts
  if (!(interval > 0 && interval < 200)) {
    return
  }
  const slow = interval >= 32
  sourceRun = slow === sourceRunSlow ? sourceRun + 1 : 1
  sourceRunSlow = slow
  if (sourceRun >= 8) {
    slowSource = slow
  }
}

async function onVideoFrame(metadata, epoch) {
  armVideoFrames(epoch)
  const videoEl = props.videoElement
  if (!running || epoch !== activeEpoch || !videoEl || !backend || backend.freed) {
    return
  }

  const passthroughReason = getPassthroughReason()
  if (passthroughReason) {
    hideCanvasInstant()
    if (framegenState.value !== 'passthrough') {
      displayedFps.value = 0
      updateState('passthrough', passthroughReason)
    }
    return
  }

  if (busyEpoch !== null) {
    return
  }

  busyEpoch = epoch
  let localStream = null
  try {
    const now = performance.now()
    if (!videoEl.videoWidth || !videoEl.videoHeight) {
      return
    }
    syncCanvasBackingSize()

    const pts = Number.isFinite(metadata?.mediaTime)
      ? metadata.mediaTime * 1000
      : now * getEffectivePlaybackRate()
    const presented = Number(metadata?.presentedFrames)
    let skipped = 0
    if (Number.isFinite(presented)) {
      if (lastPresentedFrames !== null && presented - lastPresentedFrames > 1) {
        skipped = presented - lastPresentedFrames - 1
      }
      lastPresentedFrames = presented
    }

    noteSourceInterval(pts)

    // When source FPS matches display Hz, fall back to direct picture presentation if visual effects are on
    if (sourceMatchesDisplay.value && hasVisualEffects.value) {
      const tex = pictureFrame(videoEl)
      if (tex) {
        presentTexture(tex, now)
      }
      return
    }

    if (!pacer) {
      freePictureInput()
      ensurePacer(now)
      pacer?.modeChange(now)
    }

    const [w, h] = poolDimsNow()
    if (!w || !h) {
      return
    }

    if (ensureStream(w, h)) {
      const activeSettling = settleStream(backend, epoch, videoEl)
        .catch(() => false)
        .finally(() => {
          if (settlingPromise !== activeSettling) {
            return
          }
          settlingPromise = null
          if (stream) {
            freePictureInput()
          }
          pacer?.reset(performance.now())
        })
      settlingPromise = activeSettling
    }

    if (settlingPromise) {
      const tex = pictureFrame(videoEl)
      if (tex) {
        presentTexture(tex, now)
      }
      return
    }

    localStream = stream
    if (!localStream || !videoSource || !pacer || !costSampler) {
      return
    }

    if (lastPts !== null && pts > lastPts) {
      const delta = (pts - lastPts) / (skipped + 1)
      if (delta > 1 && delta < 500) {
        sourceIntervalMs = sourceIntervalMs * 0.9 + delta * 0.1
      }
    }
    lastPts = pts

    const slot = localStream.nextInput(collectInUseSlots())
    if (slot < 0) {
      if (localStream.report().inputs < MAX_INPUTS) {
        localStream.addInput()
        presenter?.invalidate()
      }
      return
    }

    videoSource.write(slot, videoEl)
    if (!canvasVisible.value) {
      presentTexture(localStream.inputTexture(slot), now, { source: slot })
    }

    let kind = 'motion'
    let motion
    const gen = sourceGen
    if (prevSlot >= 0) {
      const classified = await backend.nudge.wrap(localStream.classify(prevSlot, slot))
      if (!running || epoch !== activeEpoch || localStream !== stream || gen !== sourceGen) {
        return
      }
      kind = classified.kind
      motion = classified.motion
    }

    const tNow = performance.now()
    const flush = pacer.sourceFrame(tNow, { id: slot, ptsMs: pts, kind, motion, skipped })
    generateRequests(tNow, flush)
    const pushResult = costSampler.push(localStream, slot, pts)
    if (pushResult?.statsPending) {
      await backend.nudge.wrap(localStream.stats())
    }
    if (!running || epoch !== activeEpoch || localStream !== stream || gen !== sourceGen) {
      return
    }

    prevSlot = slot
    const history = Math.max(
      3,
      Math.ceil(pacer.delayMs() / Math.max(1, sourceIntervalMs / getEffectivePlaybackRate())) + 3
    )
    recentSlots.push(slot)
    while (recentSlots.length > history) {
      recentSlots.shift()
    }
    if (compareSplitEnabled.value) {
      compareRing.push({ slot, at: tNow + pacer.delayMs() })
      while (compareRing.length > history) {
        compareRing.shift()
      }
    }
  } catch (err) {
    if (epoch !== activeEpoch || (localStream && localStream !== stream)) {
      return
    }
    if (err?.name !== 'OperationError') {
      console.warn('[Framegen] Frame capture error:', err)
    }
  } finally {
    if (busyEpoch === epoch) {
      busyEpoch = null
    }
  }
}

function onDisplayTick(now, epoch) {
  if (!running || epoch !== activeEpoch) {
    return
  }

  try {
    const videoEl = props.videoElement
    if (!videoEl || !videoEl.isConnected) {
      teardownPerVideo()
      updateState('off', 'video-disconnected')
      return
    }

    const passthroughReason = getPassthroughReason()
    if (passthroughReason) {
      hideCanvasInstant()
      if (framegenState.value !== 'passthrough') {
        displayedFps.value = 0
        updateState('passthrough', passthroughReason)
      }
      return
    }

    if (stream && pacer && !sourceMatchesDisplay.value) {
      const tick = pacer.tick(now)
      if (tick.present) {
        const frame = tick.present.frame
        if ('output' in frame) {
          const slot = outputSlots.findIndex(item => item.token === frame.output)
          if (slot >= 0) {
            presentTexture(stream.outputTexture(slot), now)
            outputSlots[slot].token = null
            outputSlots[slot].freeAt = 0
          } else if (lastShownSource >= 0) {
            presentTexture(stream.inputTexture(lastShownSource), now, { source: lastShownSource })
          }
        } else {
          presentTexture(stream.inputTexture(frame.source), now, { source: frame.source })
        }
      }
      generateRequests(now, tick.generate)

      // Check planner output: auto-passthrough if source FPS already matches display Hz
      if (now - lastHudAt >= HUD_INTERVAL_MS) {
        lastHudAt = now
        while (fpsWin.length > 0 && fpsWin[0] < now - 1000) {
          fpsWin.shift()
        }
        displayedFps.value = fpsWin.length

        const report = pacer.report()
        const plan = report?.plan
        const shouldPassthroughDisplay = Boolean(
          plan &&
          plan.state !== 'measuring' &&
          plan.state !== 'factor' &&
          !plan.interpolation_allowed
        )
        if (shouldPassthroughDisplay !== sourceMatchesDisplay.value) {
          sourceMatchesDisplay.value = shouldPassthroughDisplay
          if (shouldPassthroughDisplay && !hasVisualEffects.value) {
            hideCanvasInstant()
            displayedFps.value = 0
            updateState('passthrough', 'source-matches-display')
          }
        }
        emitStatus(false)
      }
    }
  } catch (err) {
    console.warn('[Framegen] Display tick error:', err)
  } finally {
    if (running && epoch === activeEpoch) {
      armTicks(epoch)
    }
  }
}

function armVideoFrames(epoch) {
  const videoEl = props.videoElement
  if (!running || epoch !== activeEpoch || !videoEl || typeof videoEl.requestVideoFrameCallback !== 'function') {
    return
  }
  const id = videoEl.requestVideoFrameCallback((_now, metadata) => {
    if (rvfcId === id) {
      rvfcId = null
      rvfcVideo = null
    }
    if (!running || epoch !== activeEpoch || props.videoElement !== videoEl) {
      return
    }
    onVideoFrame(metadata, epoch)
  })
  rvfcId = id
  rvfcVideo = videoEl
}

function armTicks(epoch) {
  if (!running || epoch !== activeEpoch) {
    return
  }
  const id = requestAnimationFrame((now) => {
    if (rafId === id) {
      rafId = null
    }
    if (!running || epoch !== activeEpoch) {
      return
    }
    onDisplayTick(now, epoch)
  })
  rafId = id
}

async function startPipeline() {
  const videoEl = props.videoElement
  if (!props.enabled || !videoEl) {
    teardownPerVideo()
    updateState('off', null)
    return
  }

  teardownPerVideo()
  const epoch = activeEpoch
  updateState('preparing', null)

  // 1. Pre-flight GPU capability check
  const caps = await probeFramegenGpuCapabilities()
  if (epoch !== activeEpoch || !props.enabled) {
    return
  }
  backendHasF16.value = Boolean(caps.hasF16)
  displaySupportsHdr.value = Boolean(caps.hdrSupported)
  activeBackendLabel.value = caps.backendClass

  if (!caps.available) {
    activeModelLabel.value = ''
    updateState('unavailable', caps.reason || 'unavailable')
    return
  }

  // 2. Check model installation
  const installInfo = await isFramegenModelInstalled()
  if (epoch !== activeEpoch || !props.enabled) {
    return
  }
  if (!installInfo.installed) {
    activeModelLabel.value = ''
    updateState('not-installed', 'not-installed')
    return
  }

  // 3. Acquire module-level singleton EngineBackend (<50 ms warm start after first video)
  try {
    backend = await getFramegenEngine()
    if (epoch !== activeEpoch || !props.enabled || backend.freed) {
      return
    }
    backendHasF16.value = Boolean(backend.f16)
    displaySupportsHdr.value = Boolean(backend.hdrSupported)
    activeBackendLabel.value = backend.class || caps.backendClass

    await backend.prepareInterpolation({ quality: qualitySetting.value })
    if (epoch !== activeEpoch || !props.enabled || backend.freed) {
      return
    }
  } catch (err) {
    if (epoch !== activeEpoch) {
      return
    }
    if (err?.code === 'not-installed') {
      updateState('not-installed', 'not-installed')
    } else if (
      err?.code === 'hardware-acceleration-disabled' ||
      err?.code === 'no-webgpu' ||
      err?.code === 'no-adapter' ||
      err?.code === 'software-adapter'
    ) {
      updateState('unavailable', err.code)
    } else {
      console.warn('[Framegen] Failed to initialize engine:', err)
      updateState('unavailable', 'init-failed')
    }
    return
  }

  const canvasEl = canvas.value
  if (!canvasEl) {
    return
  }

  try {
    syncCanvasBackingSize()
    presenter = new Presenter(backend.device, canvasEl, (...args) => console.warn('[Framegen:Present]', ...args))
    configurePresenter()
    await presenter.ready
    if (epoch !== activeEpoch || !props.enabled || backend.freed) {
      return
    }
  } catch (err) {
    console.warn('[Framegen] Presenter initialization failed:', err)
    updateState('unavailable', 'presenter-failed')
    return
  }

  ensureUpscaler()
  ensurePacer(performance.now())
  pacer?.modeChange(performance.now())

  if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
    const [w, h] = poolDimsNow()
    if (w > 0 && h > 0) {
      ensureStream(w, h)
      const ok = await settleStream(backend, epoch, videoEl)
      if (!ok || epoch !== activeEpoch || !props.enabled) {
        return
      }
    }
  }

  running = true
  inPictureInPicture.value = document.pictureInPictureElement === videoEl
  pausedLastTime = videoEl.currentTime
  const passthroughReason = getPassthroughReason()
  if (passthroughReason) {
    hideCanvasInstant()
    updateState('passthrough', passthroughReason)
  }

  armVideoFrames(epoch)
  armTicks(epoch)
}

// #region Video & Compare Event Handlers

function handleEnterPip() {
  inPictureInPicture.value = true
  hideCanvasInstant()
  if (running) {
    displayedFps.value = 0
    updateState('passthrough', 'pip')
  }
}

function handleLeavePip() {
  inPictureInPicture.value = false
  if (running) {
    resetPipeline(false)
  }
}

function handleVideoSeeking() {
  hideCanvasInstant()
  resetPipeline(true)
  if (running) {
    displayedFps.value = 0
    updateState('passthrough', 'seeking')
  }
}

function handleVideoSeeked() {
  const videoEl = props.videoElement
  if (videoEl?.paused) {
    pausedFrameStepping.value = true
    pausedLastTime = videoEl.currentTime
    hideCanvasInstant()
    if (running) {
      updateState('passthrough', 'paused-frame-step')
    }
  } else {
    pausedFrameStepping.value = false
    if (running) {
      resetPipeline(false)
    }
  }
}

function handleVideoPlay() {
  pausedFrameStepping.value = false
  handleVideoRateChange()
}

function handleVideoPause() {
  const videoEl = props.videoElement
  pausedLastTime = videoEl ? videoEl.currentTime : NaN
}

function handleVideoTimeUpdate() {
  const videoEl = props.videoElement
  if (videoEl?.paused && Number.isFinite(pausedLastTime) && Math.abs(videoEl.currentTime - pausedLastTime) > 0.001) {
    pausedFrameStepping.value = true
    pausedLastTime = videoEl.currentTime
    hideCanvasInstant()
    if (running) {
      updateState('passthrough', 'paused-frame-step')
    }
  }
}

function handleVideoRateChange() {
  if (!running) {
    return
  }
  sourceMatchesDisplay.value = false
  const passthroughReason = getPassthroughReason()
  if (passthroughReason) {
    hideCanvasInstant()
    displayedFps.value = 0
    updateState('passthrough', passthroughReason)
  } else {
    resetPipeline(false)
  }
}

function handleVideoEmptied() {
  resetPipeline(true)
}

function handleFullscreenChange() {
  if (running && sourceMatchesDisplay.value) {
    resetPipeline(true)
  }
  if (pacer) {
    try { pacer.modeChange(performance.now()) } catch {}
  }
  poolDims = null
  syncCanvasBackingSize()
}

/**
 * @param {HTMLVideoElement | null} videoEl
 */
function attachVideoListeners(videoEl) {
  if (!videoEl) {
    return
  }
  videoEl.addEventListener('enterpictureinpicture', handleEnterPip)
  videoEl.addEventListener('leavepictureinpicture', handleLeavePip)
  videoEl.addEventListener('seeking', handleVideoSeeking)
  videoEl.addEventListener('seeked', handleVideoSeeked)
  videoEl.addEventListener('play', handleVideoPlay)
  videoEl.addEventListener('playing', handleVideoPlay)
  videoEl.addEventListener('pause', handleVideoPause)
  videoEl.addEventListener('timeupdate', handleVideoTimeUpdate)
  videoEl.addEventListener('ratechange', handleVideoRateChange)
  videoEl.addEventListener('emptied', handleVideoEmptied)
}

/**
 * @param {HTMLVideoElement | null} videoEl
 */
function detachVideoListeners(videoEl) {
  if (!videoEl) {
    return
  }
  videoEl.removeEventListener('enterpictureinpicture', handleEnterPip)
  videoEl.removeEventListener('leavepictureinpicture', handleLeavePip)
  videoEl.removeEventListener('seeking', handleVideoSeeking)
  videoEl.removeEventListener('seeked', handleVideoSeeked)
  videoEl.removeEventListener('play', handleVideoPlay)
  videoEl.removeEventListener('playing', handleVideoPlay)
  videoEl.removeEventListener('pause', handleVideoPause)
  videoEl.removeEventListener('timeupdate', handleVideoTimeUpdate)
  videoEl.removeEventListener('ratechange', handleVideoRateChange)
  videoEl.removeEventListener('emptied', handleVideoEmptied)
}

/**
 * @param {number} clientX
 */
function updateCompareSplitFromClientX(clientX) {
  const rootEl = overlayRoot.value
  if (!rootEl) {
    return
  }
  const rect = rootEl.getBoundingClientRect()
  if (rect.width <= 0) {
    return
  }
  const ratio = (clientX - rect.left) / rect.width
  compareSplitX.value = Math.max(0.05, Math.min(0.95, ratio))
}

/**
 * @param {PointerEvent} event
 */
function handleComparePointerMove(event) {
  if (activeComparePointerId !== event.pointerId) {
    return
  }
  updateCompareSplitFromClientX(event.clientX)
}

/**
 * @param {PointerEvent} event
 */
function handleComparePointerUp(event) {
  if (activeComparePointerId !== event.pointerId) {
    return
  }
  activeComparePointerId = null
  window.removeEventListener('pointermove', handleComparePointerMove)
  window.removeEventListener('pointerup', handleComparePointerUp)
  window.removeEventListener('pointercancel', handleComparePointerUp)
  try {
    compareHandle.value?.releasePointerCapture(event.pointerId)
  } catch {
    // Capture already released
  }
}

/**
 * @param {PointerEvent} event
 */
function handleComparePointerDown(event) {
  event.preventDefault()
  event.stopPropagation()
  activeComparePointerId = event.pointerId
  try {
    compareHandle.value?.setPointerCapture(event.pointerId)
  } catch {
    // Pointer capture unavailable
  }
  updateCompareSplitFromClientX(event.clientX)
  window.addEventListener('pointermove', handleComparePointerMove)
  window.addEventListener('pointerup', handleComparePointerUp)
  window.addEventListener('pointercancel', handleComparePointerUp)
}

/**
 * @param {KeyboardEvent} event
 */
function handleCompareKeydown(event) {
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    compareSplitX.value = Math.max(0.05, compareSplitX.value - 0.05)
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    compareSplitX.value = Math.min(0.95, compareSplitX.value + 0.05)
  }
}

// #endregion Video & Compare Event Handlers

// #region Watchers & Lifecycle

watch(() => props.videoElement, (newEl, oldEl) => {
  detachVideoListeners(oldEl)
  teardownPerVideo()
  if (newEl) {
    attachVideoListeners(newEl)
    if (props.enabled) {
      startPipeline()
    }
  } else {
    updateState('off', null)
  }
})

watch(() => props.enabled, (isEnabled) => {
  if (isEnabled) {
    startPipeline()
  } else {
    teardownPerVideo()
    updateState('off', null)
  }
})

watch(() => props.isSeeking, (seeking) => {
  if (seeking) {
    handleVideoSeeking()
  } else if (running && !getPassthroughReason()) {
    resetPipeline(false)
  }
})

watch(() => props.playbackRate, () => {
  handleVideoRateChange()
})

watch([pictureModeSetting, sharpnessSetting, hdrEnabled], () => {
  if (running && presenter) {
    configurePresenter()
  }
})

watch(upscaleEnabled, (wantUpscale) => {
  if (running && wantUpscale) {
    ensureUpscaler()
  }
  poolDims = null
  syncCanvasBackingSize()
})

watch([targetRate, qualitySetting, animeMode, subtitleProtection], () => {
  if (!running) {
    return
  }
  streamKey = ''
  resetPipeline(true)
})

watch(compareSplitEnabled, (enabledSplit) => {
  if (!enabledSplit) {
    compareRing = []
  }
})

onMounted(() => {
  if (props.videoElement) {
    attachVideoListeners(props.videoElement)
  }

  document.addEventListener('fullscreenchange', handleFullscreenChange)
  window.addEventListener('resize', handleFullscreenChange)

  if (typeof ResizeObserver === 'function' && overlayRoot.value) {
    resizeObserver = new ResizeObserver(() => {
      syncCanvasBackingSize()
    })
    resizeObserver.observe(overlayRoot.value)
  }

  unsubscribeEngineReset = subscribeFramegenEngineReset((reason) => {
    backend = null
    teardownPerVideo()
    if (props.enabled && reason === 'device-lost') {
      startPipeline()
    } else if (props.enabled) {
      updateState('not-installed', reason)
    } else {
      updateState('off', reason)
    }
  })

  if (props.enabled && props.videoElement) {
    startPipeline()
  }
})

onBeforeUnmount(() => {
  detachVideoListeners(props.videoElement)
  document.removeEventListener('fullscreenchange', handleFullscreenChange)
  window.removeEventListener('resize', handleFullscreenChange)
  window.removeEventListener('pointermove', handleComparePointerMove)
  window.removeEventListener('pointerup', handleComparePointerUp)
  window.removeEventListener('pointercancel', handleComparePointerUp)
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  if (unsubscribeEngineReset) {
    unsubscribeEngineReset()
    unsubscribeEngineReset = null
  }
  teardownPerVideo()
})

// #endregion Watchers & Lifecycle
</script>

<style scoped src="./FtFramegenOverlay.css" />
