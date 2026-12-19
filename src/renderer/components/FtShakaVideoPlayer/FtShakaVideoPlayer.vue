<template>
  <div
    ref="container"
    class="ftVideoPlayer shaka-video-container"
    :class="{
      fullWindow: fullWindowEnabled,
      sixteenByNine: forceAspectRatio && !fullWindowEnabled
    }"
    :data-sponsor-segment-count="sponsorSegmentCount"
    :data-sponsor-sources="activeSponsorSourcesAttr"
  >
    <!-- eslint-disable-next-line vuejs-accessibility/media-has-caption -->
    <video
      ref="video"
      class="player"
      preload="auto"
      crossorigin="anonymous"
      playsinline
      :autoplay="autoplayVideos ? true : null"
      :poster="posterThumbnail"
      @play="handlePlay"
      @pause="handlePause"
      @ended="handleEnded"
      @canplay="handleCanPlay"
      @seeking="handleSeeking"
      @seeked="handleSeeked"
      @ratechange="handleVideoRateChange"
      @volumechange="updateVolume"
      @timeupdate="handleTimeupdate"
      @enterpictureinpicture="handleEnterPictureInPicture"
      @leavepictureinpicture="handleLeavePictureInPicture"
    />
    <FtFramegenOverlay
      v-if="format !== 'audio'"
      :video-element="video"
      :enabled="framegenActive"
      :playback-rate="effectivePlaybackRate"
      :is-seeking="isVideoSeeking"
      @status-change="handleFramegenStatusChange"
    />
    <FtDanmakuOverlay
      v-if="format !== 'audio'"
      :video-element="video"
      :items="danmakuItems"
      :enabled="danmakuEnabled"
      :total-segments="danmakuTotalSegments"
      :loaded-segments="danmakuLoadedSegments"
      @request-segment="handleRequestDanmakuSegment"
    />
    <div
      v-if="showStats"
      class="stats"
    >
      <span>{{ t('Video.Player.Stats.Video ID', { videoId }) }}</span>
      <br>
      <span>{{ t('Video.Player.Stats.Media Formats', { formats: format }) }}</span>
      <br>
      <span>{{ t('Video.Player.Stats.Bitrate', { bitrate: stats.bitrate }) }}</span>
      <br>
      <span>{{ t('Video.Player.Stats.Volume', { volumePercentage: stats.volume }) }}</span>
      <br>
      <template
        v-if="format !== 'legacy'"
      >
        <span>{{ t('Video.Player.Stats.Bandwidth', { bandwidth: stats.bandwidth }) }}</span>
        <br>
      </template>
      <span>{{ t('Video.Player.Stats.Buffered', { bufferedPercentage: stats.buffered }) }}</span>
      <br>
      <span
        v-if="format === 'audio'"
      >{{ t('Video.Player.Stats.CodecAudio', stats.codecs) }}</span>
      <span
        v-else-if="stats.codecs.audioItag && stats.codecs.videoItag"
      >{{ t('Video.Player.Stats.CodecsVideoAudio', stats.codecs) }}</span>
      <span
        v-else
      >{{ t('Video.Player.Stats.CodecsVideoAudioNoItags', stats.codecs) }}</span>
      <br>
      <span>{{ t('Video.Player.Stats.Player Dimensions', playerDimensions) }}</span>
      <br>
      <template
        v-if="format !== 'audio'"
      >
        <span>{{ t('Video.Player.Stats.Resolution', stats.resolution) }}</span>
        <br>
        <span>{{ t('Video.Player.Stats.Dropped Frames / Total Frames', stats.frames) }}</span>
      </template>
      <template v-if="cdnStatsDisplay.host">
        <br>
        <span class="statsCdnLine">{{ t('Video.Player.Stats.CDN Host', { host: cdnStatsDisplay.host, cache: cdnStatsDisplay.cache }) }}</span>
        <br>
        <span class="statsCdnLine">{{ t('Video.Player.Stats.CDN Speed', { speed: cdnStatsDisplay.speed, mode: cdnStatsDisplay.mode }) }}</span>
      </template>
    </div>
    <Transition name="fade">
      <div
        v-if="showValueChangePopup"
        class="valueChangePopup"
        :class="{ 'invert-content-order': invertValueChangeContentOrder }"
      >
        <font-awesome-icon
          v-if="valueChangeIcon"
          :icon="['fas', valueChangeIcon]"
        />
        <span>{{ valueChangeMessage }}</span>
      </div>
    </Transition>
    <div
      v-if="showOfflineMessage"
      class="offlineWrapper"
    >
      <FontAwesomeLayers
        class="offlineIcon"
        aria-hidden="true"
      >
        <FontAwesomeIcon :icon="['fas', 'wifi']" />
        <FontAwesomeIcon :icon="['fas', 'slash']" />
      </FontAwesomeLayers>
      <p class="offlineMessage">
        <span>
          {{ t('Video.Player.You appear to be offline') }}
        </span>
        <br>
        <span class="offlineMessageSubtitle">
          {{ t('Video.Player.Playback will resume automatically when your connection comes back') }}
        </span>
      </p>
    </div>
    <div
      v-if="ssnScanStatusText"
      class="ssnScanningBadge"
      data-ssn-scanning="true"
    >
      <FontAwesomeIcon
        :icon="['fas', 'microchip']"
        aria-hidden="true"
      />
      <span>{{ ssnScanStatusText }}</span>
    </div>
    <div
      v-if="showSponsorOverlayContainer"
      class="skippedSegmentsWrapper"
    >
      <div
        v-if="activeFastForwardBadgeText"
        class="sponsorStatusBadge fastForward"
        data-sponsor-fast-forward="true"
      >
        <FontAwesomeIcon
          :icon="['fas', 'bolt']"
          aria-hidden="true"
        />
        <span>{{ activeFastForwardBadgeText }}</span>
      </div>
      <div
        v-if="activeMuteBadgeText"
        class="sponsorStatusBadge muted"
        data-sponsor-muted="true"
      >
        <FontAwesomeIcon
          :icon="['fas', 'volume-mute']"
          aria-hidden="true"
        />
        <span>{{ activeMuteBadgeText }}</span>
      </div>
      <div
        v-if="activePromptDisplay"
        class="sponsorPromptCard"
        data-sponsor-prompt="true"
      >
        <FontAwesomeIcon
          :icon="activePromptDisplay.isFlashDrop ? ['fas', 'bolt'] : ['fas', 'forward']"
          aria-hidden="true"
        />
        <span
          v-if="activePromptDisplay.sourceLabel"
          class="sponsorSourceTag"
        >
          {{ activePromptDisplay.sourceLabel }}
        </span>
        <button
          type="button"
          class="sponsorActionBtn"
          @click="handleAcceptSponsorPrompt"
        >
          {{ activePromptDisplay.buttonText }}
        </button>
        <button
          type="button"
          class="sponsorDismissBtn"
          :title="t('Video.Player.Dismiss Prompt')"
          :aria-label="t('Video.Player.Dismiss Prompt')"
          @click="handleDismissSponsorPrompt"
        >
          <FontAwesomeIcon
            :icon="['fas', 'xmark']"
            aria-hidden="true"
          />
        </button>
      </div>
      <div
        v-if="activePoiDisplay"
        class="sponsorPoiPill"
        data-sponsor-poi-pill="true"
      >
        <button
          type="button"
          class="sponsorActionBtn secondary"
          @click="handleJumpToPoi"
        >
          <FontAwesomeIcon
            :icon="['fas', 'star']"
            aria-hidden="true"
          />
          <span>{{ activePoiDisplay.label }}</span>
        </button>
        <button
          type="button"
          class="sponsorDismissBtn"
          :title="t('Video.Player.Dismiss Prompt')"
          :aria-label="t('Video.Player.Dismiss Prompt')"
          @click="poiPillDismissed = true"
        >
          <FontAwesomeIcon
            :icon="['fas', 'xmark']"
            aria-hidden="true"
          />
        </button>
      </div>
      <template v-if="sponsorBlockShowSkippedToast">
        <div
          v-for="item in skippedSponsorBlockSegments"
          :key="item.uuid"
          class="skippedSegment"
          data-sponsor-skipped-toast="true"
        >
          <span
            v-if="item.sourceLabel"
            class="sponsorSourceTag"
          >
            {{ item.sourceLabel }}
          </span>
          <span>
            {{ t('Video.Player.Skipped segment', { segmentCategory: item.translatedCategory }) }}
          </span>
          <button
            type="button"
            class="sponsorActionBtn secondary"
            data-sponsor-undo-btn="true"
            @click="handleUndoSponsorSkip(item.uuid)"
          >
            <FontAwesomeIcon
              :icon="['fas', 'rotate-left']"
              aria-hidden="true"
            />
            <span>{{ t('Video.Player.Undo Skip') }}</span>
          </button>
        </div>
      </template>
    </div>
    <FtCdnAcceleratorPanel
      :visible="cdnPanelOpen"
      :snapshot="cdnSnapshot"
      @test-servers="handleCdnManualProbe"
      @close="setCdnPanelOpen(false)"
    />
  </div>
</template>

<script setup>
import { FontAwesomeIcon, FontAwesomeLayers } from '@fortawesome/vue-fontawesome'
import shaka from 'shaka-player'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../../store/index.js'

import FtDanmakuOverlay from '../FtDanmakuOverlay/FtDanmakuOverlay.vue'
import FtFramegenOverlay from '../FtFramegenOverlay/FtFramegenOverlay.vue'
import FtCdnAcceleratorPanel from '../FtCdnAcceleratorPanel/FtCdnAcceleratorPanel.vue'
import { AudioTrackSelection } from './player-components/AudioTrackSelection.js'
import { AutoplayToggle } from './player-components/AutoplayToggle.js'
import { CdnAcceleratorButton } from './player-components/CdnAcceleratorButton.js'
import { DanmakuToggle } from './player-components/DanmakuToggle.js'
import { FramegenToggle } from './player-components/FramegenToggle.js'
import { FullWindowButton } from './player-components/FullWindowButton.js'
import { LegacyQualitySelection } from './player-components/LegacyQualitySelection.js'
import { ScreenshotButton } from './player-components/ScreenshotButton.js'
import { SkipButton } from './player-components/SkipButton.js'
import { StatsButton } from './player-components/StatsButton.js'
import { TheatreModeButton } from './player-components/TheatreModeButton.js'

import { KeyboardShortcuts } from '../../../constants.js'
import {
  rankBiliCdnUrls,
  recordBiliCdnSample,
  resizeBiliImage
} from '../../helpers/api/bilibili.js'
import {
  deduplicateAudioTracks,
  findMostSimilarAudioBandwidth,
  getSponsorBlockSegments,
  logShakaError,
  manifestPreprocessorTXml,
  PLAYER_LOCALE_MAPPINGS,
  SHAKA_CONTROL_KEYS_TO_SHORTCUTS,
  stopPowerSaveBlocker,
  translateSponsorBlockCategory
} from '../../helpers/player/utils.js'
import {
  addKeyboardShortcutToActionTitle,
  copyToClipboard,
  formatDurationAsTimestamp,
  removeFromArrayIfExists,
  showToast,
  throttle,
  writeFileWithPicker,
} from '../../helpers/utils.js'
import {
  createSponsorRulesController,
  mergeSegmentBuckets
} from '../../helpers/sponsorRules.js'
import {
  buildUploaderIntroSegment,
  extractFlashDropSegments
} from '../../helpers/danmakuFlashDrop.js'
import { scanVideoWithSponsorSkipperNet } from '../../helpers/sponsorskippernet/index.js'
import { createCdnAcceleratorSession } from '../../helpers/cdnAccelerator/index.js'

const props = defineProps({
  format: {
    type: String,
    required: true
  },
  manifestSrc: {
    type: String,
    default: null
  },
  manifestMimeType: {
    type: String,
    required: true
  },
  legacyFormats: {
    type: Array,
    default: () => ([])
  },
  startTime: {
    type: Number,
    default: null
  },
  captions: {
    type: Array,
    default: () => ([])
  },
  chapters: {
    type: Array,
    default: () => ([])
  },
  currentChapterIndex: {
    type: Number,
    default: 0
  },
  chaptersSrc: {
    type: String,
    default: ''
  },
  storyboardSrc: {
    type: String,
    default: ''
  },
  videoId: {
    type: String,
    default: ''
  },
  videoAid: {
    type: [Number, String],
    default: null
  },
  cid: {
    type: [Number, String],
    default: null
  },
  videoLengthSeconds: {
    type: Number,
    default: 0
  },
  audioScanStream: {
    type: Object,
    default: null
  },
  channelId: {
    type: String,
    default: ''
  },
  title: {
    type: String,
    default: ''
  },
  thumbnail: {
    type: String,
    default: ''
  },
  theatrePossible: {
    type: Boolean,
    default: false
  },
  useTheatreMode: {
    type: Boolean,
    default: false
  },
  autoplayPossible: {
    type: Boolean,
    default: false
  },
  autoplayEnabled: {
    type: Boolean,
    default: false
  },
  watchingPlaylist: {
    type: Boolean,
    default: false
  },
  startInFullscreen: {
    type: Boolean,
    default: false
  },
  startInFullwindow: {
    type: Boolean,
    default: false
  },
  startInPip: {
    type: Boolean,
    default: false
  },
  currentPlaybackRate: {
    type: Number,
    default: 1
  },
  danmakuItems: {
    type: Array,
    default: () => ([])
  },
  danmakuTotalSegments: {
    type: Number,
    default: 1
  },
  danmakuLoadedSegments: {
    type: [Set, Array],
    default: () => new Set([1])
  },
})

const emit = defineEmits([
  'error',
  'loaded',
  'ended',
  'timeupdate',
  'toggle-autoplay',
  'toggle-theatre-mode',
  'playback-rate-updated',
  'skip-to-next',
  'skip-to-prev',
  'request-danmaku-segment',
])

/** @typedef {import('../../helpers/sponsorblock.js').SponsorBlockCategory} SponsorBlockCategory */

const USE_OVERFLOW_MENU_WIDTH_THRESHOLD = 634

const TrackLabelFormat = shaka.ui.Overlay.TrackLabelFormat
const { Severity: ErrorSeverity, Category: ErrorCategory, Code: ErrorCode } = shaka.util.Error
const RequestType = shaka.net.NetworkingEngine.RequestType

const BILI_RANGE_PLUGIN_KEY = Symbol.for('freemikufans.shaka.biliRangePluginRegistered')
const BILI_RANGE_ATTEMPTS_KEY = Symbol.for('freemikufans.shaka.biliRangeBugAttempts')
const BILI_CDN_SESSIONS_KEY = Symbol.for('freemikufans.shaka.requestCdnSessions')
const BILI_RACE_ABORTS_KEY = Symbol.for('freemikufans.shaka.raceAbortedAttempts')

/** @type {WeakMap<object, number>} */
const rangeBugReportedAttempts = (
  shaka.net.NetworkingEngine[BILI_RANGE_ATTEMPTS_KEY] ??= new WeakMap()
)

/** @type {WeakMap<object, any>} */
const requestCdnSessions = (
  shaka.net.NetworkingEngine[BILI_CDN_SESSIONS_KEY] ??= new WeakMap()
)

/** @type {WeakMap<object, number>} */
const raceAbortedAttempts = (
  shaka.net.NetworkingEngine[BILI_RACE_ABORTS_KEY] ??= new WeakMap()
)

/**
 * @param {string | null | undefined} url
 * @returns {boolean}
 */
function isHttpUri(url) {
  return typeof url === 'string' && /^(?:https?:)?\/\//i.test(url.trim())
}

/**
 * @param {string | null | undefined} url
 * @returns {string}
 */
function extractHostname(url) {
  if (!isHttpUri(url)) { return '' }
  try {
    const normalized = url.trim().startsWith('//') ? `https:${url.trim()}` : url.trim()
    return new URL(normalized).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/**
 * @param {Record<string, string> | null | undefined} headers
 * @param {string} name
 * @returns {string | undefined}
 */
function getHeaderCaseInsensitive(headers, name) {
  if (!headers || typeof headers !== 'object') { return undefined }
  if (Object.hasOwn(headers, name)) { return headers[name] }
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return value
    }
  }
  return undefined
}

/**
 * @param {Record<string, string> | null | undefined} headers
 * @returns {number}
 */
function parseExpectedRangeBytes(headers) {
  const range = getHeaderCaseInsensitive(headers, 'range')
  if (typeof range !== 'string') { return 0 }
  const match = /^bytes=(\d+)-(\d+)$/i.exec(range.trim())
  if (!match) { return 0 }
  const start = Number.parseInt(match[1], 10)
  const end = Number.parseInt(match[2], 10)
  return (Number.isFinite(start) && Number.isFinite(end) && end >= start)
    ? (end - start + 1)
    : 0
}

/**
 * Wraps Shaka's HttpFetchPlugin to abort full-file HTTP 200 OK responses to
 * byte-Range segment requests at header arrival (avoiding multi-hundred-MB
 * stalls on Akamai h3) and surface a RECOVERABLE error inside NetworkingEngine's
 * retry loop so Shaka immediately fails over to the backup CDN mirror.
 *
 * @param {string} uri
 * @param {shaka.extern.Request} request
 * @param {shaka.net.NetworkingEngine.RequestType} requestType
 * @param {shaka.extern.ProgressUpdated} progressUpdated
 * @param {shaka.extern.HeadersReceived} headersReceived
 * @param {shaka.extern.SchemePluginConfig} config
 * @returns {shaka.util.AbortableOperation<shaka.extern.Response>}
 */
function biliRangeAwareHttpPlugin(uri, request, requestType, progressUpdated, headersReceived, config) {
  const expectedRangeBytes = requestType === RequestType.SEGMENT
    ? parseExpectedRangeBytes(request.headers)
    : 0

  if (expectedRangeBytes <= 0) {
    return shaka.net.HttpFetchPlugin.parse(uri, request, requestType, progressUpdated, headersReceived, config)
  }

  let rangeBugDetected = false
  let abortedByRace = false
  let settled = false
  let lastHeaders = null
  let innerOp = null
  const startedAt = Date.now()
  const cdnSession = requestCdnSessions.get(request) ?? null

  const onStuckWinner = ({ winnerUrl } = {}) => {
    if (settled || rangeBugDetected || abortedByRace || !winnerUrl || (request.attempt ?? 0) !== 0) {
      return
    }
    abortedByRace = true
    if (Array.isArray(request.uris) && request.uris.length > 0) {
      const nextSlot = ((request.attempt ?? 0) + 1) % request.uris.length
      request.uris[nextSlot] = winnerUrl
    }
    raceAbortedAttempts.set(request, request.attempt ?? 0)
    innerOp?.abort()
  }

  const wrappedHeadersReceived = (headers) => {
    lastHeaders = headers
    const contentRange = getHeaderCaseInsensitive(headers, 'content-range')
    if (!contentRange) {
      const rawLength = getHeaderCaseInsensitive(headers, 'content-length')
      const contentLength = rawLength != null ? Number.parseInt(String(rawLength), 10) : NaN
      const contentType = String(getHeaderCaseInsensitive(headers, 'content-type') || '').toLowerCase()
      const isTextError = contentType.startsWith('text/') || contentType.includes('xml') || contentType.includes('json')

      if (!isTextError && Number.isFinite(contentLength) && contentLength > Math.max(expectedRangeBytes * 2, 65536)) {
        rangeBugDetected = true
        const host = extractHostname(uri)
        if (host) {
          recordBiliCdnSample(host, { failed: true, rangeBug: true })
        }
        cdnSession?.onFailure?.(uri, { rangeBug: true, status: 200 })
        rangeBugReportedAttempts.set(request, request.attempt)
        innerOp?.abort()
        return
      }
    }

    cdnSession?.onHeaders?.(uri, headers)

    if (headersReceived) {
      headersReceived(headers)
    }
  }

  const wrappedProgressUpdated = (timeElapsedMs, bytesLoaded, numBytesRemaining) => {
    if (progressUpdated) {
      progressUpdated(timeElapsedMs, bytesLoaded, numBytesRemaining)
    }
    if (!cdnSession || settled || rangeBugDetected || abortedByRace) { return }

    const totalBytes = bytesLoaded + Math.max(0, numBytesRemaining || 0) || expectedRangeBytes
    cdnSession.onProgress?.(
      uri,
      bytesLoaded,
      totalBytes,
      Math.max(1, Date.now() - startedAt),
      lastHeaders,
      { attempt: request.attempt ?? 0, uris: request.uris, onStuckWinner }
    )
  }

  innerOp = shaka.net.HttpFetchPlugin.parse(
    uri,
    request,
    requestType,
    wrappedProgressUpdated,
    wrappedHeadersReceived,
    config
  )

  return innerOp.chain((response) => {
    settled = true
    if (rangeBugDetected) {
      throw new shaka.util.Error(
        ErrorSeverity.RECOVERABLE,
        ErrorCategory.NETWORK,
        ErrorCode.BAD_HTTP_STATUS,
        uri,
        200
      )
    }
    if (abortedByRace) {
      throw new shaka.util.Error(
        ErrorSeverity.RECOVERABLE,
        ErrorCategory.NETWORK,
        ErrorCode.TIMEOUT,
        uri
      )
    }
    return response
  }, (err) => {
    settled = true
    if (rangeBugDetected) {
      throw new shaka.util.Error(
        ErrorSeverity.RECOVERABLE,
        ErrorCategory.NETWORK,
        ErrorCode.BAD_HTTP_STATUS,
        uri,
        200
      )
    }
    if (abortedByRace) {
      throw new shaka.util.Error(
        ErrorSeverity.RECOVERABLE,
        ErrorCategory.NETWORK,
        ErrorCode.TIMEOUT,
        uri
      )
    }
    throw err
  })
}

function ensureBiliRangePluginRegistered() {
  if (shaka.net.NetworkingEngine[BILI_RANGE_PLUGIN_KEY]) { return }
  if (!shaka.net.HttpFetchPlugin?.isSupported?.()) { return }

  const priority = shaka.net.NetworkingEngine.PluginPriority.APPLICATION
  shaka.net.NetworkingEngine.registerScheme('https', biliRangeAwareHttpPlugin, priority, true)
  shaka.net.NetworkingEngine.registerScheme('http', biliRangeAwareHttpPlugin, priority, true)
  shaka.net.NetworkingEngine[BILI_RANGE_PLUGIN_KEY] = true
}

const { locale, t } = useI18n()

/** @type {shaka.Player|null} */
let player = null

/** @type {shaka.ui.Overlay|null} */
let ui = null

const events = new EventTarget()

const container = useTemplateRef('container')
const video = useTemplateRef('video')

const hasLoaded = ref(false)

const hasMultipleAudioTracks = ref(false)
const isLive = ref(false)

const onlyUseOverFlowMenu = ref(false)
const forceAspectRatio = ref(false)

const activeLegacyFormat = shallowRef(null)

const fullWindowEnabled = ref(false)
const startInFullwindow = props.startInFullwindow
let startInFullscreen = props.startInFullscreen
let startInPip = props.startInPip

/** @type {number|null} */
let restoreCaptionIndex = null

if (store.getters.getEnableSubtitlesByDefault && props.captions.length > 0) {
  restoreCaptionIndex = 0
}

const attachedCaptionUrls = new Set()
let attachedStoryboardSrc = ''
let attachedChaptersSrc = ''
let chapterMarkersCreated = false

const showStats = ref(false)
const stats = reactive({
  resolution: {
    width: 0,
    height: 0,
    frameRate: 0
  },
  bitrate: '0',
  volume: '100',
  bandwidth: '0',
  buffered: '0',
  frames: {
    totalFrames: 0,
    droppedFrames: 0
  },
  codecs: {
    audioItag: '',
    audioCodec: '',
    videoItag: '',
    videoCodec: ''
  }
})

const playerDimensions = computed(() => ({
  width: playerWidth.value,
  height: playerHeight.value
}))

const posterThumbnail = computed(() => {
  return props.thumbnail ? resizeBiliImage(props.thumbnail, { width: 1280, height: 720 }) : ''
})

// #region settings

/** @type {import('vue').ComputedRef<boolean>} */
const danmakuEnabled = computed(() => {
  return store.getters.getDanmakuEnabled ?? true
})

function toggleDanmaku() {
  const nextValue = !danmakuEnabled.value
  store.dispatch('updateDanmakuEnabled', nextValue)
  showValueChange(
    nextValue ? t('Video.Danmaku.Danmaku is on') : t('Video.Danmaku.Danmaku is off')
  )
}

/**
 * @param {number} segmentIndex
 */
function handleRequestDanmakuSegment(segmentIndex) {
  emit('request-danmaku-segment', segmentIndex)
}

// #region Framegen & CDN Accelerator

const framegenSettingEnabled = computed(() => Boolean(store.getters.getFramegenEnabled))
const framegenAutoStart = computed(() => Boolean(store.getters.getFramegenAutoStart))

const framegenActive = ref(
  Boolean(framegenSettingEnabled.value && framegenAutoStart.value && props.format !== 'audio')
)
const framegenOverlayState = ref(framegenActive.value ? 'preparing' : 'off')
const isVideoSeeking = ref(false)
const effectivePlaybackRate = ref(props.currentPlaybackRate || 1)

watch(framegenSettingEnabled, (enabled) => {
  if (!enabled) {
    framegenActive.value = false
    framegenOverlayState.value = 'off'
    events.dispatchEvent(new CustomEvent('setFramegenState', { detail: { state: 'off' } }))
  } else if (framegenAutoStart.value && props.format !== 'audio') {
    framegenActive.value = true
  }
})

async function toggleFramegen() {
  if (props.format === 'audio') { return }

  if (!framegenActive.value) {
    if (process.env.IS_ELECTRON && typeof window.ftElectron?.framegenModelStatus === 'function') {
      try {
        const status = await window.ftElectron.framegenModelStatus()
        if (!status?.installed) {
          showToast(t('Video.Player.Framegen.Not Installed'))
          events.dispatchEvent(new CustomEvent('setFramegenState', { detail: { state: 'off' } }))
          return
        }
      } catch { }
    }
    framegenActive.value = true
    framegenOverlayState.value = 'preparing'
    showValueChange(t('Video.Player.Framegen.On'))
    events.dispatchEvent(new CustomEvent('setFramegenState', { detail: { state: 'preparing' } }))
  } else {
    framegenActive.value = false
    framegenOverlayState.value = 'off'
    showValueChange(t('Video.Player.Framegen.Off'))
    events.dispatchEvent(new CustomEvent('setFramegenState', { detail: { state: 'off' } }))
  }
}

/**
 * @param {{ state?: string, fps?: number, model?: string, reason?: string }} detail
 */
function handleFramegenStatusChange(detail) {
  const state = detail?.state || 'off'
  framegenOverlayState.value = state
  if (state === 'not-installed') {
    framegenActive.value = false
    showToast(t('Video.Player.Framegen.Not Installed'))
  } else if (state === 'unavailable') {
    framegenActive.value = false
    showToast(t('Video.Player.Framegen.Unavailable'))
  }
  events.dispatchEvent(new CustomEvent('setFramegenState', {
    detail: { state, fps: detail?.fps, model: detail?.model }
  }))
}

const cdnAccelEnabled = computed(() => store.getters.getCdnAccelEnabled ?? true)
const cdnAccelMode = computed(() => store.getters.getCdnAccelMode || 'auto')
const cdnAccelFixedHost = computed(() => store.getters.getCdnAccelFixedHost || '')
const cdnAccelCustomHost = computed(() => store.getters.getCdnAccelCustomHost || '')
const cdnAccelMcdnMode = computed(() => store.getters.getCdnAccelMcdnMode || 'proxy-all')
const cdnAccelShowPlayerButton = computed(() => store.getters.getCdnAccelShowPlayerButton ?? true)
const cdnAccelPreferOverseas = computed(() => store.getters.getCdnAccelPreferOverseas ?? true)

const cdnPanelOpen = ref(false)
const cdnSnapshot = shallowRef(null)
/** @type {ReturnType<typeof createCdnAcceleratorSession> | null} */
let activeCdnSession = null

const cdnStatsDisplay = computed(() => {
  const snap = cdnSnapshot.value
  const host = snap?.activeHost || ''
  if (!host) {
    return { host: '', cache: '', speed: '', mode: '' }
  }
  const cacheRaw = String(snap.cacheStatus || '').toUpperCase()
  const cache = cacheRaw === 'HIT'
    ? t('Video.Player.CdnAccelerator.Cache Hit')
    : cacheRaw === 'MISS'
      ? t('Video.Player.CdnAccelerator.Cache Miss')
      : t('Video.Player.CdnAccelerator.Cache Unknown')
  const mbps = Number(snap.currentMbps ?? ((snap.currentBps || 0) / 1e6))
  const speed = t('Video.Player.CdnAccelerator.Speed Unit Mbps', {
    value: Number.isFinite(mbps) && mbps > 0 ? mbps.toFixed(1) : '0.0'
  })
  const mode = snap.mode === 'fixed'
    ? t('Video.Player.CdnAccelerator.Mode Fixed')
    : snap.mode === 'off'
      ? t('Video.Player.CdnAccelerator.Mode Off')
      : t('Video.Player.CdnAccelerator.Mode Auto')
  return { host, cache, speed, mode }
})

/** @param {boolean} open */
function setCdnPanelOpen(open) {
  cdnPanelOpen.value = Boolean(open)
  events.dispatchEvent(new CustomEvent('setCdnPanelOpen', { detail: cdnPanelOpen.value }))
  events.dispatchEvent(new CustomEvent('setCdnPanelState', {
    detail: {
      open: cdnPanelOpen.value,
      racing: Boolean(cdnSnapshot.value?.racing),
      active: Boolean(cdnSnapshot.value?.activeHost)
    }
  }))
}

async function handleCdnManualProbe() {
  if (!activeCdnSession) { return }
  try {
    await activeCdnSession.manualProbe()
    cdnSnapshot.value = activeCdnSession.getSnapshot()
    showToast(t('Video.Player.CdnAccelerator.Test Complete'))
  } catch (err) {
    console.warn('CDN Accelerator manual probe failed:', err)
  }
}

function destroyCdnSession() {
  if (activeCdnSession) {
    activeCdnSession.destroy()
    activeCdnSession = null
  }
}

watch(
  [cdnAccelEnabled, cdnAccelMode, cdnAccelFixedHost, cdnAccelCustomHost, cdnAccelMcdnMode, cdnAccelPreferOverseas],
  () => {
    activeCdnSession?.updateConfig({
      enabled: cdnAccelEnabled.value,
      mode: cdnAccelMode.value,
      fixedHost: cdnAccelFixedHost.value,
      customHost: cdnAccelCustomHost.value,
      mcdnMode: cdnAccelMcdnMode.value,
      preferOverseas: cdnAccelPreferOverseas.value
    })
  }
)

// #endregion Framegen & CDN Accelerator

/** @type {import('vue').ComputedRef<boolean>} */
const autoplayVideos = computed(() => {
  return store.getters.getAutoplayVideos
})

/** @type {import('vue').ComputedRef<boolean>} */
const displayVideoPlayButton = computed(() => {
  return store.getters.getDisplayVideoPlayButton
})

watch(displayVideoPlayButton, (newValue) => {
  if (!ui) { return }
  ui.configure({
    bigButtons: newValue ? ['play_pause_buffering'] : [],
    showBufferingSpinner: !newValue
  })
})

/** @type {import('vue').ComputedRef<number>} */
const defaultSkipInterval = computed(() => {
  return store.getters.getDefaultSkipInterval
})

watch(defaultSkipInterval, (newValue) => {
  if (!ui) { return }
  ui.configure({
    tapSeekDistance: newValue
  })
})

/** @type {import('vue').ComputedRef<number | 'auto'>} */
const defaultQuality = computed(() => {
  const value = store.getters.getDefaultQuality

  if (!value || value === 'auto') { return 'auto' }
  if (value === '4k' || value === '4K') { return 2160 }
  if (value === '8k' || value === '8K') { return 4320 }

  const parsed = parseInt(value, 10)
  return Number.isNaN(parsed) ? 1080 : parsed
})

/** @type {import('vue').ComputedRef<boolean>} */
const enterFullscreenOnDisplayRotate = computed(() => {
  return store.getters.getEnterFullscreenOnDisplayRotate
})

watch(enterFullscreenOnDisplayRotate, (newValue) => {
  if (!ui) { return }
  ui.configure({
    enableFullscreenOnRotation: newValue
  })
})

/** @type {import('vue').ComputedRef<number>} */
const defaultPlaybackRate = computed(() => {
  return store.getters.getDefaultPlayback
})

watch(defaultPlaybackRate, (newValue) => {
  if (video.value) {
    video.value.defaultPlaybackRate = newValue
  }
})

const maxVideoPlaybackRate = computed(() => {
  return parseInt(store.getters.getMaxVideoPlaybackRate)
})

watch(maxVideoPlaybackRate, (newValue) => {
  if (!ui) { return }
  ui.configure({
    playbackRateSliderMax: newValue
  })
})

const videoPlaybackRateInterval = computed(() => {
  return parseFloat(store.getters.getVideoPlaybackRateInterval)
})

watch(videoPlaybackRateInterval, (newValue) => {
  if (!ui) { return }
  ui.configure({
    playbackRateSliderMin: newValue,
    playbackRateSliderStep: newValue,
  })
})

// 5 pills only as default for mobile
const playbackRates = [0.5, 0.75, 1, 1.5, 2]

/** @type {import('vue').ComputedRef<boolean>} */
const enableScreenshot = computed(() => {
  return store.getters.getEnableScreenshot
})

/** @type {import('vue').ComputedRef<string>} */
const screenshotMode = computed(() => {
  return store.getters.getScreenshotMode
})

/** @type {import('vue').ComputedRef<string>} */
const screenshotFormat = computed(() => {
  return store.getters.getScreenshotFormat
})

/** @type {import('vue').ComputedRef<number>} */
const screenshotQuality = computed(() => {
  return store.getters.getScreenshotQuality
})

/** @type {import('vue').ComputedRef<boolean>} */
const videoVolumeMouseScroll = computed(() => {
  return store.getters.getVideoVolumeMouseScroll
})

/** @type {import('vue').ComputedRef<boolean>} */
const videoPlaybackRateMouseScroll = computed(() => {
  return store.getters.getVideoPlaybackRateMouseScroll
})

/** @type {import('vue').ComputedRef<boolean>} */
const videoSkipMouseScroll = computed(() => {
  return store.getters.getVideoSkipMouseScroll
})

/** @type {import('vue').ComputedRef<any[]>} */
const sponsorBlockExcludedChannels = computed(() => {
  try {
    const parsed = JSON.parse(store.getters.getSponsorBlockExcludedChannels || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
})

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorBlock = computed(() => {
  return store.getters.getUseSponsorBlock
})

/** @type {import('vue').ComputedRef<string>} */
const sponsorBlockUrl = computed(() => {
  return store.getters.getSponsorBlockUrl || ''
})

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockShowSkippedToast = computed(() => {
  return store.getters.getSponsorBlockShowSkippedToast
})

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockSkipOnSeek = computed(() => {
  return Boolean(store.getters.getSponsorBlockSkipOnSeek)
})

/** @type {import('vue').ComputedRef<number>} */
const sponsorBlockFastForwardSpeed = computed(() => {
  const speed = Number(store.getters.getSponsorBlockFastForwardSpeed ?? 4)
  return Number.isFinite(speed) && speed >= 1.1 ? speed : 4
})

/** @type {import('vue').ComputedRef<boolean>} */
const useDanmakuFlashDrop = computed(() => {
  return store.getters.getUseDanmakuFlashDrop ?? true
})

/** @type {import('vue').ComputedRef<string>} */
const danmakuFlashDropMode = computed(() => {
  return store.getters.getDanmakuFlashDropMode || 'promptToSkip'
})

/** @type {import('vue').ComputedRef<string>} */
const uploaderIntroSkipRules = computed(() => {
  return store.getters.getUploaderIntroSkipRules || '[]'
})

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorSkipperNet = computed(() => {
  return Boolean(store.getters.getUseSponsorSkipperNet)
})

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorSkipperNetFallbackOnly = computed(() => {
  return Boolean(store.getters.getSponsorSkipperNetFallbackOnly)
})

/** @type {import('vue').ComputedRef<string>} */
const sponsorSkipperNetBackend = computed(() => {
  return store.getters.getSponsorSkipperNetBackend || 'auto'
})

/** @type {import('vue').ComputedRef<string>} */
const sponsorSkipperNetThrottleMode = computed(() => {
  return store.getters.getSponsorSkipperNetThrottleMode || 'quiet'
})

/** @type {import('vue').ComputedRef<number>} */
const sponsorSkipperNetSponsorThreshold = computed(() => {
  return Number(store.getters.getSponsorSkipperNetSponsorThreshold ?? 0.85)
})

/** @type {import('vue').ComputedRef<number>} */
const sponsorSkipperNetOtherThreshold = computed(() => {
  return Number(store.getters.getSponsorSkipperNetOtherThreshold ?? 0.65)
})

const isSponsorChannelExcluded = computed(() => {
  if (!props.channelId) { return false }
  const channelIdStr = String(props.channelId)
  return sponsorBlockExcludedChannels.value.some((c) => String(c.name) === channelIdStr)
})

const ALL_SPONSOR_CATEGORIES = [
  'sponsor',
  'selfpromo',
  'interaction',
  'intro',
  'outro',
  'preview',
  'music_offtopic',
  'filler',
  'poi_highlight',
  'padding',
  'jumpscare',
  'exclusive_access',
  'aigc'
]

const sponsorSkips = computed(() => {
  if (!useSponsorBlock.value && !useSponsorSkipperNet.value) {
    return { seekBar: [], categoryData: {} }
  }

  /** @type {string[]} */
  const seekBar = []

  /**
   * @type {Record<string, {
   *   color: string,
   *   skip: 'autoSkip' | 'promptToSkip' | 'fastForward' | 'mute' | 'showInSeekBar' | 'doNothing'
   * }>}
   */
  const categoryData = {}

  for (const cat of ALL_SPONSOR_CATEGORIES) {
    let sponsorVal = { color: 'Green', skip: 'doNothing' }
    switch (cat) {
      case 'sponsor':
        sponsorVal = store.getters.getSponsorBlockSponsor || { color: 'Green', skip: 'autoSkip' }
        break
      case 'selfpromo':
        sponsorVal = store.getters.getSponsorBlockSelfPromo || { color: 'Yellow', skip: 'showInSeekBar' }
        break
      case 'interaction':
        sponsorVal = store.getters.getSponsorBlockInteraction || { color: 'Pink', skip: 'showInSeekBar' }
        break
      case 'intro':
        sponsorVal = store.getters.getSponsorBlockIntro || { color: 'Cyan', skip: 'doNothing' }
        break
      case 'outro':
        sponsorVal = store.getters.getSponsorBlockOutro || { color: 'Blue', skip: 'doNothing' }
        break
      case 'preview':
        sponsorVal = store.getters.getSponsorBlockRecap || { color: 'Indigo', skip: 'doNothing' }
        break
      case 'music_offtopic':
        sponsorVal = store.getters.getSponsorBlockMusicOffTopic || { color: 'Orange', skip: 'doNothing' }
        break
      case 'filler':
        sponsorVal = store.getters.getSponsorBlockFiller || { color: 'Purple', skip: 'doNothing' }
        break
      case 'poi_highlight':
        sponsorVal = store.getters.getSponsorBlockPoiHighlight || { color: 'Pink', skip: 'promptToSkip' }
        break
      case 'padding':
        sponsorVal = store.getters.getSponsorBlockPadding || { color: 'Amber', skip: 'autoSkip' }
        break
      case 'jumpscare':
        sponsorVal = store.getters.getSponsorBlockJumpscare || { color: 'Red', skip: 'mute' }
        break
      case 'exclusive_access':
        sponsorVal = store.getters.getSponsorBlockExclusiveAccess || { color: 'Teal', skip: 'showInSeekBar' }
        break
      case 'aigc':
        sponsorVal = store.getters.getSponsorBlockAigc || { color: 'DeepPurple', skip: 'doNothing' }
        break
    }

    if (sponsorVal.skip !== 'doNothing') {
      seekBar.push(cat)
    }

    categoryData[cat] = sponsorVal
  }

  // Alias 'recap' to 'preview' so both keys resolve cleanly
  categoryData.recap = categoryData.preview

  return { seekBar, categoryData }
})

// #endregion settings

// #region SponsorBlock & Multi-Source Skip Engine

const SPONSOR_SOURCE_ORDER = ['bsb', 'sponsorSkipper', 'flashDrop', 'uploaderIntro']

const segmentBuckets = {
  bsb: [],
  sponsorSkipper: [],
  flashDrop: [],
  uploaderIntro: []
}

const mergedSponsorSegments = shallowRef([])
let sponsorBlockAverageVideoDuration = 0
let sponsorRunGeneration = 0
/** @type {AbortController | null} */
let ssnAbortController = null
let isProgrammaticSponsorSeek = false
let isProgrammaticSponsorRate = false
let isProgrammaticSponsorMute = false

const poiPillDismissed = ref(false)
const ssnScanProgress = ref(null)

const sponsorUiState = reactive({
  activePrompt: null,
  activeFastForward: null,
  activeMute: null,
  activePoi: null,
  lastSkipped: null,
  skippedHistory: [],
  inReviewUuids: []
})

/**
 * @type {import('vue').Ref<{
 *   uuid: string,
 *   translatedCategory: string,
 *   sourceLabel: string,
 *   timeoutId: number
 * }[]>}
 */
const skippedSponsorBlockSegments = ref([])

const sponsorSegmentCount = computed(() => mergedSponsorSegments.value.length)

const activeSponsorSourcesAttr = computed(() => {
  const present = new Set()
  for (const seg of mergedSponsorSegments.value) {
    if (seg?.source) {
      present.add(seg.source)
    }
  }
  return SPONSOR_SOURCE_ORDER.filter((src) => present.has(src)).join(',')
})

/**
 * @param {string | undefined} category
 * @returns {{ color: string, skip: string } | null}
 */
function getSponsorCategoryConfig(category) {
  if (!category) { return null }
  const normalized = category.startsWith('aigc') ? 'aigc' : category
  return sponsorSkips.value.categoryData?.[normalized] || null
}

/**
 * @param {string | undefined} source
 * @returns {string}
 */
function formatSponsorSourceLabel(source) {
  switch (source) {
    case 'bsb':
      return t('Video.Player.Source BSB')
    case 'sponsorSkipper':
      return t('Video.Player.Source AI')
    case 'flashDrop':
      return t('Video.Player.Source FlashDrop')
    case 'uploaderIntro':
      return t('Video.Player.Source UploaderIntro')
    default:
      return ''
  }
}

/**
 * @returns {number}
 */
function getEffectiveVideoDuration() {
  if (hasLoaded.value && player) {
    const seekRange = player.seekRange()
    const rangeDuration = seekRange.end - seekRange.start
    if (Number.isFinite(rangeDuration) && rangeDuration > 0) {
      return rangeDuration
    }
  }

  const videoDuration = video.value?.duration
  if (Number.isFinite(videoDuration) && videoDuration > 0) {
    return videoDuration
  }

  if (Number.isFinite(props.videoLengthSeconds) && props.videoLengthSeconds > 0) {
    return props.videoLengthSeconds
  }

  return sponsorBlockAverageVideoDuration > 0 ? sponsorBlockAverageVideoDuration : 0
}

/**
 * @param {object} segment
 * @returns {object | null}
 */
function applyCategoryConfigToSegment(segment) {
  if (!segment) { return null }

  if (segment.source === 'bsb' || segment.source === 'sponsorSkipper') {
    const cfg = getSponsorCategoryConfig(segment.categoryKey || segment.category)
    if (!cfg || cfg.skip === 'doNothing') {
      return null
    }
    return {
      ...segment,
      skipMode: cfg.skip,
      color: cfg.color || 'Green'
    }
  }

  if (segment.source === 'flashDrop') {
    if (!useDanmakuFlashDrop.value) { return null }
    return {
      ...segment,
      skipMode: segment.skipMode || danmakuFlashDropMode.value,
      color: segment.color || 'Pink'
    }
  }

  if (segment.source === 'uploaderIntro') {
    return {
      ...segment,
      skipMode: segment.skipMode || 'autoSkip',
      color: segment.color || 'Cyan'
    }
  }

  return segment
}

/**
 * @param {object} uiState
 */
function syncSponsorUiState(uiState) {
  if (!uiState) { return }
  sponsorUiState.activePrompt = uiState.activePrompt ?? null
  sponsorUiState.activeFastForward = uiState.activeFastForward ?? null
  sponsorUiState.activeMute = uiState.activeMute ?? null
  sponsorUiState.activePoi = uiState.activePoi ?? null
  sponsorUiState.lastSkipped = uiState.lastSkipped ?? null
  sponsorUiState.skippedHistory = Array.isArray(uiState.skippedHistory) ? uiState.skippedHistory : []
  sponsorUiState.inReviewUuids = Array.isArray(uiState.inReviewUuids) ? uiState.inReviewUuids : []
}

/**
 * @param {string} uuid
 */
function removeSkippedToast(uuid) {
  const index = skippedSponsorBlockSegments.value.findIndex((item) => item.uuid === uuid)
  if (index !== -1) {
    clearTimeout(skippedSponsorBlockSegments.value[index].timeoutId)
    skippedSponsorBlockSegments.value.splice(index, 1)
  }
}

/**
 * @param {object[]} segments
 */
function pushSkippedToasts(segments) {
  if (!sponsorBlockShowSkippedToast.value || !Array.isArray(segments) || segments.length === 0) {
    return
  }

  for (const segment of segments) {
    const uuid = segment?.uuid
    if (!uuid) { continue }

    const existing = skippedSponsorBlockSegments.value.find((item) => item.uuid === uuid)
    if (existing) {
      clearTimeout(existing.timeoutId)
      existing.timeoutId = setTimeout(() => {
        removeSkippedToast(uuid)
      }, 6000)
    } else {
      skippedSponsorBlockSegments.value.push({
        uuid,
        translatedCategory: translateSponsorBlockCategory(segment.category),
        sourceLabel: formatSponsorSourceLabel(segment.source),
        timeoutId: setTimeout(() => {
          removeSkippedToast(uuid)
        }, 6000)
      })
    }
  }
}

const sponsorController = createSponsorRulesController({
  onSeek(toTime) {
    const video_ = video.value
    if (!video_ || !player || !canSeek()) { return }
    const seekRange = player.seekRange()
    let clamped = Number(toTime)
    if (!Number.isFinite(clamped)) { return }
    if (clamped < seekRange.start) {
      clamped = seekRange.start
    } else if (clamped > seekRange.end) {
      clamped = seekRange.end
    }
    isProgrammaticSponsorSeek = true
    video_.currentTime = clamped
    queueMicrotask(() => {
      isProgrammaticSponsorSeek = false
    })
  },
  onSetPlaybackRate(rate) {
    const video_ = video.value
    if (!video_) { return }
    const numericRate = Number(rate)
    if (!Number.isFinite(numericRate) || numericRate <= 0) { return }
    isProgrammaticSponsorRate = true
    if (player && Math.abs(numericRate - defaultPlaybackRate.value) < 0.001) {
      player.cancelTrickPlay()
    }
    video_.playbackRate = numericRate
    queueMicrotask(() => {
      isProgrammaticSponsorRate = false
    })
  },
  onSetMuted(muted) {
    const video_ = video.value
    if (!video_) { return }
    isProgrammaticSponsorMute = true
    video_.muted = Boolean(muted)
    queueMicrotask(() => {
      isProgrammaticSponsorMute = false
    })
  },
  onStateChange(uiState) {
    syncSponsorUiState(uiState)
  },
  onAutoSkipped({ segments }) {
    pushSkippedToasts(segments)
  },
  getDuration: () => getEffectiveVideoDuration(),
  getPlaybackRate: () => video.value?.playbackRate ?? defaultPlaybackRate.value,
  getMuted: () => Boolean(video.value?.muted)
})

function syncSponsorControllerConfig() {
  sponsorController.setConfig({
    skipOnSeek: sponsorBlockSkipOnSeek.value,
    fastForwardSpeed: sponsorBlockFastForwardSpeed.value,
    durationSec: getEffectiveVideoDuration(),
    enabled: true
  })
}

function recomputeMergedSegments() {
  const durationSec = getEffectiveVideoDuration()
  const filteredBuckets = {
    bsb: segmentBuckets.bsb.map(applyCategoryConfigToSegment).filter(Boolean),
    sponsorSkipper: segmentBuckets.sponsorSkipper.map(applyCategoryConfigToSegment).filter(Boolean),
    flashDrop: segmentBuckets.flashDrop.map(applyCategoryConfigToSegment).filter(Boolean),
    uploaderIntro: segmentBuckets.uploaderIntro.map(applyCategoryConfigToSegment).filter(Boolean),
  }

  const merged = mergeSegmentBuckets(filteredBuckets, { durationSec })
  mergedSponsorSegments.value = merged
  syncSponsorControllerConfig()
  sponsorController.setSegments(merged)
  renderSponsorBlockMarkers()
}

function updateFlashDropBucket() {
  if (!useDanmakuFlashDrop.value || !Array.isArray(props.danmakuItems) || props.danmakuItems.length === 0) {
    segmentBuckets.flashDrop = []
    recomputeMergedSegments()
    return
  }

  const durationSec = getEffectiveVideoDuration()
  const existingSegments = [...segmentBuckets.bsb, ...segmentBuckets.sponsorSkipper]
  segmentBuckets.flashDrop = extractFlashDropSegments(props.danmakuItems, {
    durationSec,
    existingSegments,
    skipMode: danmakuFlashDropMode.value,
    color: 'Pink'
  })
  recomputeMergedSegments()
}

function updateUploaderIntroBucket() {
  const durationSec = getEffectiveVideoDuration()
  if (!props.channelId || durationSec <= 0) {
    segmentBuckets.uploaderIntro = []
    recomputeMergedSegments()
    return
  }

  const introSeg = buildUploaderIntroSegment(
    props.channelId,
    durationSec,
    uploaderIntroSkipRules.value,
    { skipMode: 'autoSkip', color: 'Cyan' }
  )
  segmentBuckets.uploaderIntro = introSeg ? [introSeg] : []
  recomputeMergedSegments()
}

function abortSsnScan() {
  if (ssnAbortController) {
    ssnAbortController.abort()
    ssnAbortController = null
  }
  ssnScanProgress.value = null
}

function resetSponsorState() {
  sponsorRunGeneration++
  abortSsnScan()
  segmentBuckets.bsb = []
  segmentBuckets.sponsorSkipper = []
  segmentBuckets.flashDrop = []
  segmentBuckets.uploaderIntro = []
  mergedSponsorSegments.value = []
  sponsorBlockAverageVideoDuration = 0
  poiPillDismissed.value = false
  skippedSponsorBlockSegments.value.forEach((segment) => clearTimeout(segment.timeoutId))
  skippedSponsorBlockSegments.value = []
  sponsorController.reset({ restorePlayback: true })
  clearSponsorBlockMarkers()
}

/**
 * @param {number} generation
 */
async function startSponsorSkipperNetScan(generation) {
  if (
    !useSponsorSkipperNet.value ||
    isSponsorChannelExcluded.value ||
    !props.audioScanStream ||
    !props.videoId
  ) {
    return
  }

  if (sponsorSkipperNetFallbackOnly.value && segmentBuckets.bsb.length > 0) {
    return
  }

  abortSsnScan()
  const controller = new AbortController()
  ssnAbortController = controller

  try {
    const finalSegments = await scanVideoWithSponsorSkipperNet({
      videoId: props.videoId,
      cid: props.cid,
      durationSec: getEffectiveVideoDuration(),
      audioScanStream: props.audioScanStream,
      backend: sponsorSkipperNetBackend.value,
      throttleMode: sponsorSkipperNetThrottleMode.value,
      sponsorThreshold: sponsorSkipperNetSponsorThreshold.value,
      otherThreshold: sponsorSkipperNetOtherThreshold.value,
      signal: controller.signal,
      onProgress(progress) {
        if (generation !== sponsorRunGeneration) { return }
        if (!progress || ['done', 'skipped', 'cancelled', 'error', 'cache'].includes(progress.stage)) {
          ssnScanProgress.value = null
        } else {
          ssnScanProgress.value = progress
        }
      },
      onSegments(segments) {
        if (generation !== sponsorRunGeneration || !ui || !player) { return }
        segmentBuckets.sponsorSkipper = Array.isArray(segments) ? segments : []
        updateFlashDropBucket()
      }
    })

    if (generation !== sponsorRunGeneration || !ui || !player) { return }
    ssnScanProgress.value = null
    segmentBuckets.sponsorSkipper = Array.isArray(finalSegments) ? finalSegments : []
    updateFlashDropBucket()
  } catch (err) {
    if (generation !== sponsorRunGeneration) { return }
    ssnScanProgress.value = null
    if (err?.name !== 'AbortError') {
      console.warn('SponsorSkipperNet scan failed:', err)
    }
  } finally {
    if (ssnAbortController === controller) {
      ssnAbortController = null
    }
  }
}

async function setupSponsorSources() {
  const generation = ++sponsorRunGeneration
  abortSsnScan()
  segmentBuckets.bsb = []
  segmentBuckets.sponsorSkipper = []
  poiPillDismissed.value = false

  syncSponsorControllerConfig()
  updateUploaderIntroBucket()
  updateFlashDropBucket()

  const shouldRunBsb = Boolean(
    useSponsorBlock.value &&
    !isSponsorChannelExcluded.value &&
    props.videoId &&
    sponsorSkips.value.seekBar.length > 0
  )

  // If SSN is not fallback-only, kick it off in parallel with BSB
  if (useSponsorSkipperNet.value && !sponsorSkipperNetFallbackOnly.value) {
    startSponsorSkipperNetScan(generation)
  }

  if (shouldRunBsb) {
    let segments
    let averageDuration = 0

    try {
      ({ segments, averageDuration } = await getSponsorBlockSegments(
        props.videoId,
        sponsorSkips.value.seekBar,
        props.cid,
        { baseUrl: sponsorBlockUrl.value || undefined }
      ))
    } catch (e) {
      console.error(e)
      segments = []
    }

    if (generation !== sponsorRunGeneration || !ui || !player) {
      return
    }

    segmentBuckets.bsb = Array.isArray(segments) ? segments : []
    if (averageDuration > 0) {
      sponsorBlockAverageVideoDuration = averageDuration
    }
    updateFlashDropBucket()
  }

  // If SSN is fallback-only, run now ONLY when BSB returned 0 segments
  if (
    generation === sponsorRunGeneration &&
    useSponsorSkipperNet.value &&
    sponsorSkipperNetFallbackOnly.value &&
    segmentBuckets.bsb.length === 0
  ) {
    startSponsorSkipperNetScan(generation)
  }
}

const ssnScanStatusText = computed(() => {
  const progress = ssnScanProgress.value
  if (!progress) { return '' }
  const percent = Math.max(0, Math.min(100, Math.round(Number(progress.percent ?? 0))))
  return t('Video.Player.SponsorSkipperNet Scanning', { percent })
})

const activeFastForwardBadgeText = computed(() => {
  const ff = sponsorUiState.activeFastForward
  if (!ff) { return '' }
  const seg = ff.segment ?? ff
  const speed = ff.targetRate ?? ff.speed ?? sponsorBlockFastForwardSpeed.value
  return t('Video.Player.Fast Forwarding Segment', {
    segmentCategory: translateSponsorBlockCategory(seg?.category || 'sponsor'),
    speed
  })
})

const activeMuteBadgeText = computed(() => {
  const muteState = sponsorUiState.activeMute
  if (!muteState) { return '' }
  const seg = muteState.segment ?? muteState
  return t('Video.Player.Muted Segment', {
    segmentCategory: translateSponsorBlockCategory(seg?.category || 'sponsor')
  })
})

const activePromptDisplay = computed(() => {
  const prompt = sponsorUiState.activePrompt
  if (!prompt) { return null }
  const seg = prompt.segment ?? prompt
  if (!seg) { return null }

  const isFlashDrop = Boolean(seg.isFlashDrop || seg.source === 'flashDrop' || seg.category === 'flash_drop')
  const targetTime = Number(seg.targetTime ?? seg.endTime ?? 0)
  const buttonText = isFlashDrop
    ? t('Video.Player.FlashDrop Jump Prompt', { timestamp: formatDurationAsTimestamp(Math.round(targetTime)) })
    : t('Video.Player.Skip Segment Prompt', { segmentCategory: translateSponsorBlockCategory(seg.category) })

  return {
    uuid: seg.uuid,
    isFlashDrop,
    sourceLabel: formatSponsorSourceLabel(seg.source),
    buttonText
  }
})

const activePoiDisplay = computed(() => {
  if (!hasLoaded.value || poiPillDismissed.value) { return null }
  const raw = sponsorUiState.activePoi
  const seg = raw
    ? (raw.segment ?? raw)
    : mergedSponsorSegments.value.find((item) => item.actionType === 'poi' || item.category === 'poi_highlight')
  if (!seg) { return null }

  const startTime = Number(seg.startTime ?? 0)
  return {
    uuid: seg.uuid,
    startTime,
    label: t('Video.Player.Jump to Highlight', { timestamp: formatDurationAsTimestamp(Math.round(startTime)) })
  }
})

const showSponsorOverlayContainer = computed(() => {
  return Boolean(
    activeFastForwardBadgeText.value ||
    activeMuteBadgeText.value ||
    activePromptDisplay.value ||
    activePoiDisplay.value ||
    (sponsorBlockShowSkippedToast.value && skippedSponsorBlockSegments.value.length > 0)
  )
})

function handleAcceptSponsorPrompt() {
  const prompt = sponsorUiState.activePrompt
  if (!prompt) { return }
  const seg = prompt.segment ?? prompt
  sponsorController.acceptPrompt(seg?.uuid)
}

function handleDismissSponsorPrompt() {
  const prompt = sponsorUiState.activePrompt
  if (!prompt) { return }
  const seg = prompt.segment ?? prompt
  sponsorController.dismissPrompt(seg?.uuid)
}

/**
 * @param {string} uuid
 */
function handleUndoSponsorSkip(uuid) {
  sponsorController.undo(uuid)
  removeSkippedToast(uuid)
}

function handleJumpToPoi() {
  if (!video.value || !canSeek()) { return }
  const jumped = sponsorController.jumpToPoi(video.value.currentTime)
  if (jumped) {
    showOverlayControls()
  }
}

function handleJumpToNextSegment() {
  if (!video.value || !canSeek()) { return }
  const jumped = sponsorController.jumpToNextSegment(video.value.currentTime)
  if (jumped && typeof jumped === 'object') {
    const seg = jumped.segment ?? jumped
    if (seg?.category) {
      showValueChange(
        t('Video.Player.Jumped to segment', { segmentCategory: translateSponsorBlockCategory(seg.category) }),
        'step-forward'
      )
    }
  } else if (!jumped) {
    showValueChange(t('Video.Player.No next segment'))
  }
}

function handleJumpToPrevSegment() {
  if (!video.value || !canSeek()) { return }
  const jumped = sponsorController.jumpToPrevSegment(video.value.currentTime)
  if (jumped && typeof jumped === 'object') {
    const seg = jumped.segment ?? jumped
    if (seg?.category) {
      showValueChange(
        t('Video.Player.Jumped to segment', { segmentCategory: translateSponsorBlockCategory(seg.category) }),
        'step-backward'
      )
    }
  } else if (!jumped) {
    showValueChange(t('Video.Player.No previous segment'))
  }
}

watch(
  [() => props.danmakuItems, useDanmakuFlashDrop, danmakuFlashDropMode, () => props.videoLengthSeconds],
  () => {
    if (ui && player) {
      updateFlashDropBucket()
    }
  }
)

watch(
  [() => props.channelId, () => props.videoLengthSeconds, uploaderIntroSkipRules],
  () => {
    if (ui && player) {
      updateUploaderIntroBucket()
    }
  }
)

watch(
  [sponsorBlockSkipOnSeek, sponsorBlockFastForwardSpeed, () => props.videoLengthSeconds],
  () => {
    syncSponsorControllerConfig()
  }
)

watch(sponsorSkips, () => {
  if (ui && player) {
    recomputeMergedSegments()
  }
})

watch(
  [
    () => props.videoId,
    () => props.cid,
    () => props.audioScanStream,
    useSponsorBlock,
    useSponsorSkipperNet,
    sponsorSkipperNetFallbackOnly,
    sponsorSkipperNetBackend,
    sponsorSkipperNetThrottleMode,
    sponsorSkipperNetSponsorThreshold,
    sponsorSkipperNetOtherThreshold,
    sponsorBlockUrl,
    isSponsorChannelExcluded
  ],
  () => {
    if (ui && player) {
      setupSponsorSources()
    }
  }
)

// #endregion SponsorBlock & Multi-Source Skip Engine

// #region player config

/**
 * @param {'dash'|'audio'|'legacy'} format
 * @param {boolean} useAutoQuality
 * @param {number|'auto'} targetQuality
 * @returns {shaka.extern.PlayerConfiguration}
 */
function getPlayerConfig(format, useAutoQuality = false, targetQuality = defaultQuality.value) {
  const targetHeight = !useAutoQuality && targetQuality !== 'auto'
    ? Number.parseInt(String(targetQuality), 10)
    : NaN
  const hasTargetHeight = format === 'dash' && Number.isFinite(targetHeight) && targetHeight > 0

  return {
    streaming: {
      bufferingGoal: 40,
      rebufferingGoal: 0.5,
      bufferBehind: 60,
      segmentPrefetchLimit: 3,
      retryParameters: {
        maxAttempts: 4,
        baseDelay: 250,
        fuzzFactor: 0.3,
        backoffFactor: 1.5,
        connectionTimeout: 4000,
        stallTimeout: 3000,
        timeout: 15000,
      }
    },
    manifest: {
      disableVideo: format === 'audio',
      segmentRelativeVttTiming: true,
      dash: {
        manifestPreprocessorTXml
      },
    },
    abr: {
      enabled: useAutoQuality,
      useNetworkInformation: useAutoQuality,
      defaultBandwidthEstimate: 25_000_000,
      restrictToElementSize: useAutoQuality,
      restrictions: {
        maxHeight: hasTargetHeight ? targetHeight : Infinity
      }
    },
    preferredDecodingAttributes: format === 'dash' ? ['smooth', 'powerEfficient'] : [],
  }
}

/**
 * Clear the initial maxHeight ABR restriction so manual high-res selection (e.g. 4K)
 * or switching to Auto ABR is never capped to defaultQuality.
 *
 * @param {boolean} restoreElementSize
 */
function clearAbrHeightRestriction(restoreElementSize = false) {
  if (!player) { return }
  const abrConfig = player.getConfiguration().abr
  const needsRestrictionClear = abrConfig.restrictions.maxHeight !== Infinity
  const needsAutoRestore = restoreElementSize && (!abrConfig.restrictToElementSize || !abrConfig.useNetworkInformation)

  if (!needsRestrictionClear && !needsAutoRestore) { return }

  player.configure({
    abr: {
      ...(restoreElementSize ? { restrictToElementSize: true, useNetworkInformation: true } : {}),
      restrictions: {
        maxHeight: Infinity
      }
    }
  })
}

/**
 * Register persistent Bilibili CDN mirror ranking, Range 200-OK bug guard,
 * and latency/throughput/failure telemetry on a Shaka Player instance.
 *
 * @param {shaka.Player} playerInstance
 */
function setupBiliNetworkingFilters(playerInstance) {
  ensureBiliRangePluginRegistered()

  const networkingEngine = playerInstance.getNetworkingEngine()
  if (!networkingEngine) { return }

  destroyCdnSession()
  const cdnSession = createCdnAcceleratorSession({
    enabled: cdnAccelEnabled.value,
    mode: cdnAccelMode.value,
    fixedHost: cdnAccelFixedHost.value,
    customHost: cdnAccelCustomHost.value,
    mcdnMode: cdnAccelMcdnMode.value,
    preferOverseas: cdnAccelPreferOverseas.value,
    getBufferAheadS: () => {
      if (!player || !video.value) { return 0 }
      const currentTime = video.value.currentTime || 0
      const ranges = player.getBufferedInfo?.()?.video || player.getBufferedInfo?.()?.total || []
      for (const range of ranges) {
        if (currentTime >= range.start - 0.5 && currentTime <= range.end) {
          return Math.max(0, range.end - currentTime)
        }
      }
      return 0
    },
    getRequiredBps: () => {
      if (!player) { return 0 }
      const activeTrack = player.getVariantTracks?.().find((track) => track.active)
      return activeTrack?.videoBandwidth || activeTrack?.bandwidth || 0
    },
    onUpdate: (snapshot) => {
      cdnSnapshot.value = snapshot
      events.dispatchEvent(new CustomEvent('setCdnPanelState', {
        detail: {
          open: cdnPanelOpen.value,
          racing: Boolean(snapshot?.racing),
          active: Boolean(snapshot?.activeHost)
        }
      }))
    }
  })
  activeCdnSession = cdnSession
  cdnSnapshot.value = cdnSession.getSnapshot()

  const rangeSegmentRequests = new WeakSet()

  networkingEngine.registerRequestFilter((type, request) => {
    if (type !== RequestType.SEGMENT) { return }
    if (!Array.isArray(request.uris) || !request.uris.some(isHttpUri)) { return }

    requestCdnSessions.set(request, cdnSession)

    // Only reorder on attempt 0 so retries iterate through backup mirrors instead of
    // re-selecting a freshly penalized host at index `attempt % uris.length`.
    if (!request.attempt && Array.isArray(request.uris) && request.uris.length > 0) {
      const prepared = cdnSession.prepareRequestUris(request.uris, 0)
      if (Array.isArray(prepared) && prepared.length > 0) {
        request.uris = prepared
      } else if (request.uris.length > 1) {
        const ranked = rankBiliCdnUrls(request.uris)
        if (Array.isArray(ranked) && ranked.length > 0) {
          request.uris = ranked
        }
      }
    }

    if (getHeaderCaseInsensitive(request.headers, 'range')) {
      rangeSegmentRequests.add(request)
    }
  })

  networkingEngine.registerResponseFilter((type, response) => {
    if (type !== RequestType.SEGMENT) { return }

    const responseUri = response.uri || response.originalUri
    if (!isHttpUri(responseUri)) { return }
    const host = extractHostname(responseUri)
    const origRequest = response.originalRequest
    const sentRange = Boolean(
      (origRequest && rangeSegmentRequests.has(origRequest)) ||
      getHeaderCaseInsensitive(origRequest?.headers, 'range')
    )

    if (sentRange && response.status === 200 && !getHeaderCaseInsensitive(response.headers, 'content-range')) {
      if (host) {
        recordBiliCdnSample(host, { failed: true, rangeBug: true })
      }
      cdnSession.onFailure(responseUri, { rangeBug: true, status: 200 })
      throw new shaka.util.Error(
        ErrorSeverity.RECOVERABLE,
        ErrorCategory.NETWORK,
        ErrorCode.BAD_HTTP_STATUS,
        response.uri,
        200
      )
    }

    if ((response.status === 206 || response.status === 200) && response.data?.byteLength > 0 && response.timeMs > 0) {
      cdnSession.onComplete(responseUri, response.data.byteLength, response.timeMs, response.headers)
      if (host) {
        const ttfbMs = origRequest?.timeToFirstByte > 0 ? origRequest.timeToFirstByte : response.timeMs
        // Only compute throughput on substantial payloads (>= 128 KiB) so tiny RTT-bound
        // init/sidx/audio chunks do not drag a low-TTFB mirror below untouched priors.
        const sample = { ttfbMs }
        if (response.data.byteLength >= 131_072) {
          sample.bytesPerSec = (response.data.byteLength / response.timeMs) * 1000
        }
        recordBiliCdnSample(host, sample)
      }
    }
  })

  playerInstance.addEventListener('downloadfailed', (event) => {
    if (event.requestType !== RequestType.SEGMENT) { return }
    // Intentional Shaka cancellations (seek, ABR switch, player unmount) are not CDN errors;
    // rangeBug and race-aborted paths throw BAD_HTTP_STATUS / TIMEOUT instead.
    if (event.error?.code === ErrorCode.OPERATION_ABORTED) { return }

    const req = event.request
    if (req && rangeBugReportedAttempts.get(req) === req.attempt) { return }

    const uris = req?.uris
    const attempt = req?.attempt ?? 0
    const failedUri = (Array.isArray(uris) && uris.length > 0 ? uris[attempt % uris.length] : '') ||
      (typeof event.error?.data?.[0] === 'string' ? event.error.data[0] : '')
    if (!isHttpUri(failedUri)) { return }

    if (req && raceAbortedAttempts.get(req) === req.attempt) {
      cdnSession.onFailure(failedUri, { abortedByRace: true })
      return
    }

    cdnSession.onFailure(failedUri, {
      rangeBug: false,
      abortedByRace: false,
      status: event.error?.data?.[1]
    })

    const host = extractHostname(failedUri)
    if (host) {
      recordBiliCdnSample(host, { failed: true })
    }
  })
}

// #endregion player config

// #region UI config

const uiConfig = computed(() => {
  const controlPanelElements = [
    'ft_skip_previous',
    'play_pause',
    'ft_skip_next',
    'mute_volume',
    'time_and_duration',
    'spacer'
  ]

  /** @type {shaka.extern.UIConfiguration} */
  const uiConfig = {
    controlPanelElements: controlPanelElements,
    overflowMenuButtons: [],

    trackLabelFormat: hasMultipleAudioTracks.value ? TrackLabelFormat.LABEL : TrackLabelFormat.LANGUAGE_ROLE,
    textTrackLabelFormat: props.captions.length > 0 ? TrackLabelFormat.LABEL : TrackLabelFormat.LANGUAGE,
    displayInVrMode: false
  }

  /** @type {string[]} */
  let elementList

  if (onlyUseOverFlowMenu.value) {
    uiConfig.overflowMenuButtons = [
      'ft_danmaku_toggle',
      'ft_framegen_toggle',
      ...(cdnAccelShowPlayerButton.value ? ['ft_cdn_accelerator'] : []),
      'ft_autoplay_toggle',
      props.format === 'legacy' ? 'ft_legacy_quality' : 'quality',
      'playback_rate',
      'captions-settings',
      'ft_audio_tracks',
      'chapter',
      'loop',
      'ft_screenshot',
      'picture_in_picture',
      'ft_full_window',
    ]

    elementList = uiConfig.overflowMenuButtons

    uiConfig.controlPanelElements.push('overflow_menu', 'fullscreen')
  } else {
    uiConfig.controlPanelElements.push(
      'ft_danmaku_toggle',
      'ft_framegen_toggle',
      ...(cdnAccelShowPlayerButton.value ? ['ft_cdn_accelerator'] : []),
      'ft_screenshot',
      'ft_autoplay_toggle',
      'overflow_menu',
      'picture_in_picture',
      'ft_theatre_mode',
      'ft_full_window',
      'fullscreen'
    )

    uiConfig.overflowMenuButtons.push(
      'ft_audio_tracks',
      'captions-settings',
      'playback_rate',
      props.format === 'legacy' ? 'ft_legacy_quality' : 'quality',
      'chapter',
      'loop',
    )

    elementList = uiConfig.controlPanelElements
  }

  if (props.format === 'audio') {
    removeFromArrayIfExists(elementList, 'ft_danmaku_toggle')
    removeFromArrayIfExists(elementList, 'ft_framegen_toggle')
    removeFromArrayIfExists(elementList, 'ft_screenshot')
    removeFromArrayIfExists(elementList, 'picture_in_picture')
  }

  if (!enableScreenshot.value) {
    removeFromArrayIfExists(elementList, 'ft_screenshot')
  }

  if (!props.theatrePossible) {
    removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_theatre_mode')
  }

  if (!props.autoplayPossible) {
    removeFromArrayIfExists(elementList, 'ft_autoplay_toggle')
  }

  if (!props.watchingPlaylist) {
    removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_skip_previous')
    removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_skip_next')
  }

  if (props.chapters.length === 0) {
    removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'chapter')
  }

  return uiConfig
})

/**
 * @param {boolean} firstTime
 */
function configureUI(firstTime = false) {
  if (firstTime) {
    /** @type {shaka.extern.UIConfiguration} */
    const firstTimeConfig = {
      addSeekBar: true,
      customContextMenu: true,
      contextMenuElements: ['ft_stats'],
      enableTooltips: true,
      seekBarColors: {
        chapters: 'transparent',
        played: 'var(--primary-color)'
      },
      showAudioCodec: false,
      showVideoCodec: true,
      volumeBarColors: {
        level: 'var(--primary-color)'
      },
      mediaSession: {
        handleMetadata: false,
        supportedActions: [
          'pause',
          'play',
          'seekbackward',
          'seekforward',
          'seekto'
        ]
      },

      bigButtons: displayVideoPlayButton.value ? ['play_pause_buffering'] : [],
      showBufferingSpinner: !displayVideoPlayButton.value,
      enableFullscreenOnRotation: enterFullscreenOnDisplayRotate.value,
      playbackRateSliderMax: maxVideoPlaybackRate.value,
      playbackRateSliderMin: videoPlaybackRateInterval.value,
      playbackRateSliderStep: videoPlaybackRateInterval.value,
      playbackRates: playbackRates,
      tapSeekDistance: defaultSkipInterval.value,

      showUIOnPaused: false,
      enableKeyboardPlaybackControls: false,
      documentPictureInPicture: {
        enabled: false
      }
    }

    if (document.pictureInPictureEnabled) {
      firstTimeConfig.mediaSession.supportedActions.push('enterpictureinpicture')
    }

    Object.assign(firstTimeConfig, uiConfig.value)

    ui.configure(firstTimeConfig)
  } else {
    ui.configure(uiConfig.value)
  }
}

/**
 * @param {WheelEvent} event
 */
function handleControlsContainerWheel(event) {
  /** @type {DOMTokenList} */
  const classList = event.target.classList

  if (classList.contains('shaka-scrim-container') ||
    classList.contains('shaka-fast-forward-container') ||
    classList.contains('shaka-rewind-container') ||
    classList.contains('shaka-play-button-container') ||
    classList.contains('shaka-play-button') ||
    classList.contains('shaka-controls-container') ||
    classList.contains('shaka-spacer')) {
    if (event.ctrlKey || event.metaKey) {
      if (videoPlaybackRateMouseScroll.value && canSeek()) {
        mouseScrollPlaybackRateHandler(event)
      }
    } else {
      if (videoVolumeMouseScroll.value) {
        mouseScrollVolumeHandler(event)
      } else if (videoSkipMouseScroll.value && canSeek()) {
        mouseScrollSkipHandler(event)
      }
    }
  }
}

/**
 * @param {MouseEvent} event
 */
function handleControlsContainerClick(event) {
  if (event.ctrlKey || event.metaKey) {
    event.stopPropagation()

    player.cancelTrickPlay()

    showValueChange(`${defaultPlaybackRate.value}x`)
  }
}

function addUICustomizations() {
  /** @type {HTMLDivElement} */
  const controlsContainer = ui.getControls().getControlsContainer()

  controlsContainer.removeEventListener('wheel', handleControlsContainerWheel)
  controlsContainer.removeEventListener('click', handleControlsContainerClick, true)

  if (videoVolumeMouseScroll.value || videoSkipMouseScroll.value || videoPlaybackRateMouseScroll.value) {
    controlsContainer.addEventListener('wheel', handleControlsContainerWheel)
  }

  if (videoPlaybackRateMouseScroll.value && canSeek()) {
    controlsContainer.addEventListener('click', handleControlsContainerClick, true)
  }

  const fullscreenTitleOverlay = document.createElement('h1')
  fullscreenTitleOverlay.textContent = props.title
  fullscreenTitleOverlay.className = 'playerFullscreenTitleOverlay'
  fullscreenTitleOverlay.dir = 'auto'
  controlsContainer.appendChild(fullscreenTitleOverlay)

  if (hasLoaded.value && props.chapters.length > 0) {
    chapterMarkersCreated = false
    createChapterMarkers()
  }

  if (mergedSponsorSegments.value.length > 0) {
    renderSponsorBlockMarkers()
  }
}

watch(uiConfig, (newValue, oldValue) => {
  if (newValue !== oldValue && ui) {
    configureUI()
  }
})

watch(videoVolumeMouseScroll, (newValue, oldValue) => {
  if (newValue !== oldValue && ui) {
    configureUI()
  }
})

watch(videoPlaybackRateMouseScroll, (newValue, oldValue) => {
  if (newValue !== oldValue && ui) {
    configureUI()
  }
})

watch(videoSkipMouseScroll, (newValue, oldValue) => {
  if (newValue !== oldValue && ui) {
    configureUI()
  }
})

watch(() => props.autoplayEnabled, (newValue, oldValue) => {
  if (newValue !== oldValue) {
    events.dispatchEvent(new CustomEvent('setAutoplay', {
      detail: newValue
    }))
  }
})

watch(danmakuEnabled, (newValue, oldValue) => {
  if (newValue !== oldValue) {
    events.dispatchEvent(new CustomEvent('setDanmaku', {
      detail: newValue
    }))
  }
})

/** @type {ResizeObserver|null} */
let containerResizeObserver = null

/** @type {ResizeObserverCallback} */
function resized(entries) {
  onlyUseOverFlowMenu.value = entries[0].contentBoxSize[0].inlineSize <= USE_OVERFLOW_MENU_WIDTH_THRESHOLD
}

// #endregion UI config

// #region player locales

const loadedLocales = new Set(process.env.SHAKA_LOCALES_PREBUNDLED)

/**
 * @param {string} locale
 */
async function setLocale(locale) {
  const shakaLocale = PLAYER_LOCALE_MAPPINGS.get(locale) ?? 'en'

  const localization = ui.getControls().getLocalization()

  const cachedLocales = store.state.player.cachedPlayerLocales

  if (!loadedLocales.has(shakaLocale)) {
    if (!Object.hasOwn(cachedLocales, shakaLocale)) {
      await store.dispatch('cachePlayerLocale', shakaLocale)
    }

    localization.insert(shakaLocale, new Map(Object.entries(cachedLocales[shakaLocale])))

    loadedLocales.add(shakaLocale)
  }

  localization.changeLocale([shakaLocale])

  const shakaControlKeysToShortcutLocalizations = new Map()
  Object.entries(SHAKA_CONTROL_KEYS_TO_SHORTCUTS).forEach(([shakaControlKey, shortcut]) => {
    const originalLocalization = localization.resolve(shakaControlKey)
    if (originalLocalization === '') {
      console.error('Missing Shaka localization key "%s"', shakaControlKey)
      return
    }

    const localizationWithShortcut = addKeyboardShortcutToActionTitle(
      originalLocalization,
      shortcut
    )

    shakaControlKeysToShortcutLocalizations.set(shakaControlKey, localizationWithShortcut)
  })

  localization.insert(shakaLocale, shakaControlKeysToShortcutLocalizations)
}

watch(locale, setLocale)

// #endregion player locales

// #region video event handlers

function handlePlay() {
  if (process.env.IS_ELECTRON) {
    window.ftElectron.startPowerSaveBlocker()
  }

  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = 'playing'
  }
}

function handlePause() {
  stopPowerSaveBlocker()

  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = 'paused'
  }
}

function handleEnded() {
  stopPowerSaveBlocker()

  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = 'none'
  }

  emit('ended')
}

function handleCanPlay() {
  if (startInPip && props.format !== 'audio' && ui?.getControls()?.isPiPAllowed() && process.env.IS_ELECTRON) {
    startInPip = false
    window.ftElectron.requestPiP()
  }
}

function handleSeeking() {
  isVideoSeeking.value = true
  if (!isProgrammaticSponsorSeek && video.value) {
    sponsorController.onSeeking(video.value.currentTime)
  }
}

function handleSeeked() {
  isVideoSeeking.value = false
}

function handleVideoRateChange() {
  if (video.value) {
    effectivePlaybackRate.value = video.value.playbackRate || 1
  }
}

function updateVolume() {
  const video_ = video.value
  if (!isProgrammaticSponsorMute) {
    if (sessionStorage.getItem('muted') === 'false' && video_.volume === 0) {
      const volume = parseFloat(sessionStorage.getItem('defaultVolume'))
      const muted = true
      sessionStorage.setItem('volume', volume.toString())
      sessionStorage.setItem('muted', String(muted))
    } else {
      const volume = video_.volume
      const muted = video_.muted
      sessionStorage.setItem('volume', volume.toString())
      sessionStorage.setItem('muted', String(muted))
    }

    sponsorController.onUserMuteChange(Boolean(video_.muted))
  }

  if (showStats.value) {
    stats.volume = (video_.volume * 100).toFixed(1)
  }
}

function handleTimeupdate() {
  if (video.value) {
    const video_ = video.value
    const currentTime = video_.currentTime

    emit('timeupdate', currentTime)

    if (showStats.value && hasLoaded.value) {
      updateStats()
    }

    if (mergedSponsorSegments.value.length > 0 && canSeek()) {
      sponsorController.onTimeUpdate(currentTime, {
        duration: getEffectiveVideoDuration(),
        playbackRate: video_.playbackRate,
        muted: video_.muted,
        ended: video_.ended,
        isSeeking: video_.seeking
      })
    }
  }
}

const videoElementWidth = ref(0)
const videoElementHeight = ref(0)

/** @type {ResizeObserver} */
const videoResizeObserver = new ResizeObserver(() => {
  if (video.value) {
    const devicePixelRatio = window.devicePixelRatio > 1 ? window.devicePixelRatio : 1
    const video_ = video.value

    videoElementWidth.value = video_.clientWidth * devicePixelRatio
    videoElementHeight.value = video_.clientHeight * devicePixelRatio
  }
})

/** @type {PictureInPictureWindow | null} */
let pipWindow = null
const pipWindowWidth = ref(null)
const pipWindowHeight = ref(null)

/**
 * @param {PictureInPictureEvent} event
 */
function handleEnterPictureInPicture(event) {
  pipWindow = event.pictureInPictureWindow
  handlePictureInPictureResize()
  pipWindow.addEventListener('resize', handlePictureInPictureResize)
}

function handleLeavePictureInPicture() {
  pipWindow.removeEventListener('resize', handlePictureInPictureResize)

  pipWindow = null
  pipWindowWidth.value = null
  pipWindowHeight.value = null
}

function handlePictureInPictureResize() {
  const devicePixelRatio = window.devicePixelRatio > 1 ? window.devicePixelRatio : 1

  pipWindowWidth.value = pipWindow.width * devicePixelRatio
  pipWindowHeight.value = pipWindow.height * devicePixelRatio
}

const playerWidth = computed(() => Math.round(pipWindowWidth.value ?? videoElementWidth.value))
const playerHeight = computed(() => Math.round(pipWindowHeight.value ?? videoElementHeight.value))

// #endregion video event handlers

// #region set quality

/**
 * @param {shaka.extern.Track} variant
 * @param {boolean} isPortrait
 * @returns {number}
 */
function getNormalizedResolution(variant, isPortrait) {
  const width = variant.width || 0
  const height = variant.height || 0
  if (width <= 0 || height <= 0) { return 0 }
  const [primary, secondary] = isPortrait ? [width, height] : [height, width]
  const aspectRatio = secondary / primary
  return aspectRatio > 16 / 9 ? Math.round((secondary * 9) / 16) : primary
}

/**
 * @param {number} quality
 * @param {number | undefined} audioBandwidth
 * @param {string | undefined} label
 */
function setDashQuality(quality, audioBandwidth, label) {
  let variants = player.getVariantTracks().filter(v => v.width && v.height)
  if (variants.length === 0) { return }

  if (label) {
    const labeled = variants.filter(variant => variant.label === label)
    if (labeled.length > 0) {
      variants = labeled
    }
  } else if (hasMultipleAudioTracks.value) {
    const filteredVariants = variants.filter(variant => variant.audioRoles?.includes('main'))
    if (filteredVariants.length > 0) {
      variants = filteredVariants
    }
  }

  const isPortrait = variants[0].height > variants[0].width

  // 1. Exact (or within 8px tolerance) resolution match
  let matches = variants.filter(variant => {
    const resolution = getNormalizedResolution(variant, isPortrait)
    return Math.abs(resolution - quality) <= 8
  })

  // 2. Highest resolution <= requested quality
  if (matches.length === 0) {
    matches = variants.filter(variant => {
      const resolution = getNormalizedResolution(variant, isPortrait)
      return resolution > 0 && resolution <= quality
    })
  }

  // 3. Fallback to lowest available resolution if all variants exceed requested quality
  if (matches.length === 0) {
    const sortedAsc = variants.slice().sort((a, b) => {
      const resA = getNormalizedResolution(a, isPortrait)
      const resB = getNormalizedResolution(b, isPortrait)
      if (resA !== resB) { return resA - resB }
      return (b.audioBandwidth || 0) - (a.audioBandwidth || 0)
    })
    matches = [sortedAsc[0]]
  }

  matches.sort((a, b) => {
    const resA = getNormalizedResolution(a, isPortrait)
    const resB = getNormalizedResolution(b, isPortrait)
    if (resB !== resA) { return resB - resA }
    const audioDiff = (b.audioBandwidth || 0) - (a.audioBandwidth || 0)
    if (audioDiff !== 0) { return audioDiff }
    return (b.bandwidth || 0) - (a.bandwidth || 0)
  })

  let chosenVariant
  if (typeof audioBandwidth === 'number') {
    const targetWidth = matches[0].width
    const targetHeight = matches[0].height
    const sameRes = matches.filter(v => v.width === targetWidth && v.height === targetHeight)
    chosenVariant = findMostSimilarAudioBandwidth(sameRes, audioBandwidth) ?? matches[0]
  } else {
    chosenVariant = matches[0]
  }

  if (chosenVariant && !chosenVariant.active) {
    player.selectVariantTrack(chosenVariant)
  }
}

/**
 * @param {number|null} playbackPosition
 * @param {number|undefined} previousQuality
 */
async function setLegacyQuality(playbackPosition = null, previousQuality = undefined) {
  if (typeof previousQuality === 'undefined') {
    if (defaultQuality.value === 'auto') {
      previousQuality = Infinity
    } else {
      previousQuality = defaultQuality.value
    }
  }

  /** @type {object[]} */
  const legacyFormats = props.legacyFormats
  if (legacyFormats.length === 0) { return }

  const isPortrait = legacyFormats[0].height > legacyFormats[0].width

  let matches = legacyFormats.filter(variant => {
    return previousQuality === (isPortrait ? variant.width : variant.height)
  })

  if (matches.length === 0) {
    matches = legacyFormats.filter(variant => {
      return previousQuality > (isPortrait ? variant.width : variant.height)
    })

    if (matches.length > 0) {
      matches.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))
    } else {
      matches = legacyFormats.slice().sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0))
    }
  }

  hasMultipleAudioTracks.value = false

  events.dispatchEvent(new CustomEvent('setLegacyFormat', {
    detail: {
      format: matches[0],
      playbackPosition
    }
  }))
}

// #endregion set quality

// #region stats

function gatherInitialStatsValues() {
  /** @type {HTMLVideoElement} */
  const video_ = video.value

  stats.volume = (video_.volume * 100).toFixed(1)

  if (props.format === 'legacy' && activeLegacyFormat.value) {
    updateLegacyQualityStats(activeLegacyFormat.value)
  }

  if (!hasLoaded.value) {
    player.addEventListener('loaded', () => {
      if (showStats.value) {
        if (props.format !== 'legacy') {
          const activeTrack = player.getVariantTracks().find(track => track.active)
          if (activeTrack) {
            updateQualityStats({ newTrack: activeTrack })
          }
        }

        updateStats()
      }
    }, {
      once: true
    })

    return
  }

  if (props.format !== 'legacy') {
    const activeTrack = player.getVariantTracks().find(track => track.active)
    if (activeTrack) {
      updateQualityStats({ newTrack: activeTrack })
    }
  }

  updateStats()
}

/**
 * @param {{
 *   type?: ('adaptation'|'variantchanged'),
 *   newTrack: shaka.extern.Track,
 *   oldTrack?: shaka.extern.Track
 * }} track
 */
function updateQualityStats({ newTrack }) {
  if (!showStats.value || props.format === 'legacy' || !newTrack) {
    return
  }

  stats.bitrate = ((newTrack.bandwidth || 0) / 1000).toFixed(2)
  stats.codecs.audioCodec = newTrack.audioCodec || ''
  stats.codecs.audioItag = newTrack.originalAudioId?.split('-', 1)[0] ?? ''

  if (props.format === 'dash') {
    stats.codecs.videoCodec = newTrack.videoCodec || ''
    stats.resolution.frameRate = newTrack.frameRate || 0
    stats.resolution.width = newTrack.width || 0
    stats.resolution.height = newTrack.height || 0
    stats.codecs.videoItag = newTrack.originalVideoId?.split('-', 1)[0] ?? ''
  }
}

function updateLegacyQualityStats(newFormat) {
  if (!showStats.value || props.format !== 'legacy' || !newFormat) {
    return
  }

  const { fps = 30, bitrate = 0, mimeType = '', itag = '', width = 0, height = 0 } = newFormat
  const codecsMatch = mimeType.match(/codecs="(?<videoCodec>.+), ?(?<audioCodec>.+)"/)

  stats.codecs.audioItag = String(itag)
  stats.codecs.audioCodec = codecsMatch?.groups?.audioCodec ?? 'mp4a'

  stats.codecs.videoItag = String(itag)
  stats.codecs.videoCodec = codecsMatch?.groups?.videoCodec ?? 'avc1'

  stats.resolution.frameRate = fps
  stats.bitrate = (bitrate / 1000).toFixed(2)
  stats.resolution.width = width
  stats.resolution.height = height
}

function updateStats() {
  if (!player) { return }
  const playerStats = player.getStats()

  if (props.format !== 'audio') {
    stats.frames = {
      droppedFrames: playerStats.droppedFrames,
      totalFrames: playerStats.decodedFrames
    }
  }

  if (props.format !== 'legacy') {
    stats.bandwidth = (playerStats.estimatedBandwidth / 1000).toFixed(2)
  }

  let bufferedSeconds = 0
  const buffered = player.getBufferedInfo().total

  for (const { start, end } of buffered) {
    bufferedSeconds += end - start
  }

  const seekRange = player.seekRange()
  const duration = seekRange.end - seekRange.start

  stats.buffered = duration > 0 ? ((bufferedSeconds / duration) * 100).toFixed(2) : '0.00'
}

watch(showStats, (newValue) => {
  if (!player) { return }
  if (newValue) {
    player.addEventListener('adaptation', updateQualityStats)
    player.addEventListener('variantchanged', updateQualityStats)
  } else {
    player.removeEventListener('adaptation', updateQualityStats)
    player.removeEventListener('variantchanged', updateQualityStats)
  }
})

watch(activeLegacyFormat, updateLegacyQualityStats)

// #endregion stats

// #region screenshots

async function takeScreenshot() {
  const video_ = video.value

  const width = video_.videoWidth
  const height = video_.videoHeight

  if (width <= 0) {
    return
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d').drawImage(video_, 0, 0)

  const format = screenshotMode.value === 'clipboard' ? 'png' : screenshotFormat.value
  const mimeType = `image/${format === 'jpg' ? 'jpeg' : format}`
  const imageQuality = screenshotQuality.value / 100

  const wasPlaying = !video_.paused
  if ((!process.env.IS_ELECTRON || screenshotMode.value === 'prompt_folder') && wasPlaying) {
    video_.pause()
  }

  try {
    /** @type {Blob} */
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mimeType, imageQuality))

    if (screenshotMode.value === 'clipboard') {
      await copyToClipboard(blob, { messageOnSuccess: t('Screenshot Clipboard Success'), messageOnError: t('Screenshot Clipboard Error') })
    } else if (screenshotMode.value === 'prompt_folder' || screenshotMode.value === 'default_folder') {
      let filename
      try {
        filename = await store.dispatch('parseScreenshotCustomFileName', {
          date: new Date(),
          playerTime: video_.currentTime,
          videoId: props.videoId
        })
      } catch (err) {
        console.error(`Parse failed: ${err.message}`)
        showToast(t('Screenshot Error', { error: err.message }))
        canvas.remove()
        return
      }

      const filenameWithExtension = `${filename}.${format}`

      if (!process.env.IS_ELECTRON || screenshotMode.value === 'prompt_folder') {
        const saved = await writeFileWithPicker(
          filenameWithExtension,
          blob,
          format.toUpperCase(),
          mimeType,
          `.${format}`,
          'player-screenshots',
          'pictures'
        )

        if (saved) {
          showToast(t('Screenshot Success'))
        }
      } else {
        const arrayBuffer = await blob.arrayBuffer()

        if (await window.ftElectron.writeToDefaultFolder(filenameWithExtension, arrayBuffer)) {
          showToast(t('Screenshot Success'))
        }
      }
    }
  } catch (error) {
    console.error(error)
    showToast(t('Screenshot Error', { error }))
  } finally {
    canvas.remove()

    if ((!process.env.IS_ELECTRON || screenshotMode.value === 'prompt_folder') && wasPlaying) {
      video_.play()
    }
  }
}

// #endregion screenshots

// #region custom player controls

const { ContextMenu: shakaContextMenu, Controls: shakaControls, OverflowMenu: shakaOverflowMenu } = shaka.ui

function registerAudioTrackSelection() {
  /** @implements {shaka.extern.IUIElement.Factory} */
  class AudioTrackSelectionFactory {
    create(rootElement, controls) {
      return new AudioTrackSelection(rootElement, controls)
    }
  }

  const audioTrackSelectionFactory = new AudioTrackSelectionFactory()

  shakaControls.registerElement('ft_audio_tracks', audioTrackSelectionFactory)
  shakaOverflowMenu.registerElement('ft_audio_tracks', audioTrackSelectionFactory)
}

function registerAutoplayToggle() {
  events.addEventListener('toggleAutoplay', () => {
    emit('toggle-autoplay')
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class AutoplayToggleFactory {
    create(rootElement, controls) {
      return new AutoplayToggle(props.autoplayEnabled, events, rootElement, controls)
    }
  }

  const autoplayToggleFactory = new AutoplayToggleFactory()

  shakaControls.registerElement('ft_autoplay_toggle', autoplayToggleFactory)
  shakaOverflowMenu.registerElement('ft_autoplay_toggle', autoplayToggleFactory)
}

function registerDanmakuToggle() {
  events.addEventListener('toggleDanmaku', () => {
    toggleDanmaku()
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class DanmakuToggleFactory {
    create(rootElement, controls) {
      return new DanmakuToggle(danmakuEnabled.value, events, rootElement, controls)
    }
  }

  const danmakuToggleFactory = new DanmakuToggleFactory()

  shakaControls.registerElement('ft_danmaku_toggle', danmakuToggleFactory)
  shakaOverflowMenu.registerElement('ft_danmaku_toggle', danmakuToggleFactory)
}

function registerFramegenToggle() {
  events.addEventListener('toggleFramegen', () => {
    toggleFramegen()
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class FramegenToggleFactory {
    create(rootElement, controls) {
      return new FramegenToggle(framegenOverlayState.value, events, rootElement, controls)
    }
  }

  const framegenToggleFactory = new FramegenToggleFactory()

  shakaControls.registerElement('ft_framegen_toggle', framegenToggleFactory)
  shakaOverflowMenu.registerElement('ft_framegen_toggle', framegenToggleFactory)
}

function registerCdnAcceleratorButton() {
  events.addEventListener('toggleCdnPanel', (/** @type {CustomEvent} */ event) => {
    setCdnPanelOpen(typeof event.detail === 'boolean' ? event.detail : !cdnPanelOpen.value)
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class CdnAcceleratorButtonFactory {
    create(rootElement, controls) {
      return new CdnAcceleratorButton(cdnPanelOpen.value, events, rootElement, controls)
    }
  }

  const cdnAcceleratorButtonFactory = new CdnAcceleratorButtonFactory()

  shakaControls.registerElement('ft_cdn_accelerator', cdnAcceleratorButtonFactory)
  shakaOverflowMenu.registerElement('ft_cdn_accelerator', cdnAcceleratorButtonFactory)
}

function registerTheatreModeButton() {
  events.addEventListener('toggleTheatreMode', () => {
    emit('toggle-theatre-mode')
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class TheatreModeButtonFactory {
    create(rootElement, controls) {
      return new TheatreModeButton(props.useTheatreMode, events, rootElement, controls)
    }
  }

  const theatreModeButtonFactory = new TheatreModeButtonFactory()

  shakaControls.registerElement('ft_theatre_mode', theatreModeButtonFactory)
  shakaOverflowMenu.registerElement('ft_theatre_mode', theatreModeButtonFactory)
}

function registerFullWindowButton() {
  events.addEventListener('setFullWindow', (/** @type {CustomEvent} */ event) => {
    if (event.detail) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    }

    fullWindowEnabled.value = event.detail

    if (fullWindowEnabled.value) {
      document.body.classList.add('playerFullWindow')
    } else {
      document.body.classList.remove('playerFullWindow')
    }
  })

  if (startInFullwindow) {
    events.dispatchEvent(new CustomEvent('setFullWindow', {
      detail: true
    }))
  }

  /** @implements {shaka.extern.IUIElement.Factory} */
  class FullWindowButtonFactory {
    create(rootElement, controls) {
      return new FullWindowButton(fullWindowEnabled.value, events, rootElement, controls)
    }
  }

  const fullWindowButtonFactory = new FullWindowButtonFactory()

  shakaControls.registerElement('ft_full_window', fullWindowButtonFactory)
  shakaOverflowMenu.registerElement('ft_full_window', fullWindowButtonFactory)
}

function registerLegacyQualitySelection() {
  events.addEventListener('setLegacyFormat', async (/** @type {CustomEvent} */ event) => {
    const { format, playbackPosition, restoreCaptionIndex: restoreCaptionIndex_ = null } = event.detail

    if (restoreCaptionIndex_ !== null) {
      restoreCaptionIndex = restoreCaptionIndex_
    }

    activeLegacyFormat.value = event.detail.format
    try {
      await player.load(format.url, playbackPosition, format.mimeType)
    } catch (error) {
      handleError(error, 'setLegacyFormat', event.detail)
    }
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class LegacyQualitySelectionFactory {
    create(rootElement, controls) {
      return new LegacyQualitySelection(
        activeLegacyFormat.value,
        props.legacyFormats,
        events,
        rootElement,
        controls
      )
    }
  }

  const legacyQualitySelectionFactory = new LegacyQualitySelectionFactory()

  shakaControls.registerElement('ft_legacy_quality', legacyQualitySelectionFactory)
  shakaOverflowMenu.registerElement('ft_legacy_quality', legacyQualitySelectionFactory)
}

function registerStatsButton() {
  events.addEventListener('setStatsVisibility', (/** @type {CustomEvent} */ event) => {
    showStats.value = event.detail

    if (showStats.value) {
      gatherInitialStatsValues()
    }
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class StatsButtonFactory {
    create(rootElement, controls) {
      return new StatsButton(showStats.value, events, rootElement, controls)
    }
  }

  shakaContextMenu.registerElement('ft_stats', new StatsButtonFactory())
}

function registerScreenshotButton() {
  events.addEventListener('takeScreenshot', () => {
    takeScreenshot()
  })

  /** @implements {shaka.extern.IUIElement.Factory} */
  class ScreenshotButtonFactory {
    create(rootElement, controls) {
      return new ScreenshotButton(events, rootElement, controls)
    }
  }

  const screenshotButtonFactory = new ScreenshotButtonFactory()

  shakaControls.registerElement('ft_screenshot', screenshotButtonFactory)
  shakaOverflowMenu.registerElement('ft_screenshot', screenshotButtonFactory)
}

function registerSkipButtons() {
  events.addEventListener('nextVideo', () => {
    emit('skip-to-next')
  })

  class SkipNextButtonFactory {
    create(rootElement, controls) {
      return new SkipButton(events, rootElement, controls, 'next')
    }
  }

  const skipNextButtonFactory = new SkipNextButtonFactory()

  shakaControls.registerElement('ft_skip_next', skipNextButtonFactory)
  shakaOverflowMenu.registerElement('ft_skip_next', skipNextButtonFactory)

  events.addEventListener('previousVideo', () => {
    emit('skip-to-prev')
  })

  class SkipPreviousButtonFactory {
    create(rootElement, controls) {
      return new SkipButton(events, rootElement, controls, 'previous')
    }
  }

  const skipPreviousButtonFactory = new SkipPreviousButtonFactory()

  shakaControls.registerElement('ft_skip_previous', skipPreviousButtonFactory)
  shakaOverflowMenu.registerElement('ft_skip_previous', skipPreviousButtonFactory)
}

function cleanUpCustomPlayerControls() {
  shakaControls.registerElement('ft_audio_tracks', null)
  shakaOverflowMenu.registerElement('ft_audio_tracks', null)

  shakaControls.registerElement('ft_autoplay_toggle', null)
  shakaOverflowMenu.registerElement('ft_autoplay_toggle', null)

  shakaControls.registerElement('ft_danmaku_toggle', null)
  shakaOverflowMenu.registerElement('ft_danmaku_toggle', null)

  shakaControls.registerElement('ft_framegen_toggle', null)
  shakaOverflowMenu.registerElement('ft_framegen_toggle', null)

  shakaControls.registerElement('ft_cdn_accelerator', null)
  shakaOverflowMenu.registerElement('ft_cdn_accelerator', null)

  shakaControls.registerElement('ft_theatre_mode', null)
  shakaOverflowMenu.registerElement('ft_theatre_mode', null)

  shakaControls.registerElement('ft_full_window', null)
  shakaOverflowMenu.registerElement('ft_full_window', null)

  shakaControls.registerElement('ft_legacy_quality', null)
  shakaOverflowMenu.registerElement('ft_legacy_quality', null)

  shakaContextMenu.registerElement('ft_stats', null)

  shakaControls.registerElement('ft_screenshot', null)
  shakaOverflowMenu.registerElement('ft_screenshot', null)

  shakaControls.registerElement('ft_skip_next', null)
  shakaOverflowMenu.registerElement('ft_skip_next', null)

  shakaControls.registerElement('ft_skip_previous', null)
  shakaOverflowMenu.registerElement('ft_skip_previous', null)
}

// #endregion custom player controls

// #region mouse and keyboard helpers

/**
 * @param {number} step
 */
function changeVolume(step) {
  const volumeBar = container.value.querySelector('.shaka-volume-bar')

  const oldValue = parseFloat(volumeBar.value)
  const newValue = oldValue + (step * 100)

  if (newValue < 0) {
    volumeBar.value = 0
  } else if (newValue > 100) {
    volumeBar.value = 100
  } else {
    volumeBar.value = newValue
  }

  volumeBar.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }))

  let messageIcon
  if (newValue <= 0) {
    messageIcon = 'volume-mute'
  } else if (newValue > 0 && newValue < oldValue) {
    messageIcon = 'volume-low'
  } else if (newValue > 0 && newValue > oldValue) {
    messageIcon = 'volume-high'
  }
  showValueChange(`${Math.round(video.value.volume * 100)}%`, messageIcon)
}

/**
 * @param {number} delta
 * @param {boolean} snapToClosestInterval
 */
function changePlayBackRate(delta, snapToClosestInterval = false) {
  let newPlaybackRateString = (player.getPlaybackRate() + delta).toFixed(2)
  let newPlaybackRate = parseFloat(newPlaybackRateString)

  if (snapToClosestInterval) {
    const currentPlaybackRate = player.getPlaybackRate()
    const videoPlaybackRateIntervalVal = videoPlaybackRateInterval.value

    const min = videoPlaybackRateInterval.value
    const max = maxVideoPlaybackRate.value
    const current = currentPlaybackRate
    const step = videoPlaybackRateIntervalVal
    const snapped = Math.round(current / step + (delta < 0 ? 0.001 : -0.001)) * step
    const raw = snapped + delta
    const next = parseFloat((Math.round(raw / step) * step).toPrecision(10))
    const clamped = Math.max(min, Math.min(max, next))
    newPlaybackRate = clamped
    newPlaybackRateString = clamped.toFixed(2)
  }

  if (newPlaybackRate > 0.07 && newPlaybackRate <= maxVideoPlaybackRate.value) {
    if (newPlaybackRate === defaultPlaybackRate.value) {
      player.cancelTrickPlay()
    } else {
      player.trickPlay(newPlaybackRate, false)
    }

    showValueChange(`${newPlaybackRateString}x`)
  }
}

function canSeek() {
  if (!player || !hasLoaded.value) {
    return false
  }

  const seekRange = player.seekRange()

  if (seekRange.start === seekRange.end) {
    return false
  }

  return true
}

/**
 * @param {number} seconds
 * @param {boolean} canSeekResult
 * @param {boolean} showPopUp
 */
function seekBySeconds(seconds, canSeekResult = false, showPopUp = false) {
  if (!(canSeekResult || canSeek())) {
    return
  }

  const seekRange = player.seekRange()
  const video_ = video.value

  const currentTime = video_.currentTime
  const newTime = currentTime + seconds

  if (newTime < seekRange.start) {
    video_.currentTime = seekRange.start
  } else if (newTime > seekRange.end) {
    video_.currentTime = seekRange.end
  } else {
    video_.currentTime = newTime
  }
  if (showPopUp) {
    const popUpLayout = seconds > 0
      ? { icon: 'arrow-right', invertContentOrder: true }
      : { icon: 'arrow-left', invertContentOrder: false }
    const formattedSeconds = +Math.abs(seconds).toFixed(2)
    showValueChange(`${formattedSeconds}s`, popUpLayout.icon, popUpLayout.invertContentOrder)
  }

  showOverlayControls()
}

// #endregion mouse and keyboard helpers

// #region mouse scroll handlers

const mouseScrollThrottleWaitMs = 200

/**
 * @param {WheelEvent} event
 */
function mouseScrollPlaybackRate(event) {
  if ((event.deltaY < 0 || event.deltaX > 0)) {
    changePlayBackRate(0.05)
  } else if ((event.deltaY > 0 || event.deltaX < 0)) {
    changePlayBackRate(-0.05)
  }
}
const mouseScrollPlaybackRateThrottle = throttle(mouseScrollPlaybackRate, mouseScrollThrottleWaitMs)

/**
 * @param {WheelEvent} event
 */
function mouseScrollPlaybackRateHandler(event) {
  event.preventDefault()

  if (Math.abs(event.deltaX) <= 5 && Math.abs(event.deltaY) <= 5) {
    mouseScrollPlaybackRateThrottle(event)
  } else {
    mouseScrollPlaybackRate(event)
  }
}

/**
 * @param {WheelEvent} event
 */
function mouseScrollSkip(event) {
  if ((event.deltaY < 0 || event.deltaX > 0)) {
    seekBySeconds(defaultSkipInterval.value * player.getPlaybackRate(), true)
  } else if ((event.deltaY > 0 || event.deltaX < 0)) {
    seekBySeconds(-defaultSkipInterval.value * player.getPlaybackRate(), true)
  }
}
const mouseScrollSkipThrottle = throttle(mouseScrollSkip, mouseScrollThrottleWaitMs)

/**
 * @param {WheelEvent} event
 */
function mouseScrollSkipHandler(event) {
  if (canSeek()) {
    event.preventDefault()

    if (Math.abs(event.deltaX) <= 5 && Math.abs(event.deltaY) <= 5) {
      mouseScrollSkipThrottle(event)
    } else {
      mouseScrollSkip(event)
    }
  }
}

/**
 * @param {WheelEvent} event
 */
function mouseScrollVolume(event) {
  const video_ = video.value

  if (video_.muted && (event.deltaY < 0 || event.deltaX > 0)) {
    video_.muted = false
    video_.volume = 0
  }

  if (!video_.muted) {
    if ((event.deltaY < 0 || event.deltaX > 0)) {
      changeVolume(0.05)
    } else if ((event.deltaY > 0 || event.deltaX < 0)) {
      changeVolume(-0.05)
    }
  }
}
const mouseScrollVolumeThrottle = throttle(mouseScrollVolume, mouseScrollThrottleWaitMs)

/**
 * @param {WheelEvent} event
 */
function mouseScrollVolumeHandler(event) {
  if (!event.ctrlKey && !event.metaKey) {
    event.preventDefault()
    event.stopPropagation()

    if (Math.abs(event.deltaX) <= 5 && Math.abs(event.deltaY) <= 5) {
      mouseScrollVolumeThrottle(event)
    } else {
      mouseScrollVolume(event)
    }
  }
}

// #endregion mouse scroll handlers

// #region keyboard shortcuts

/**
 * @param {KeyboardEvent} event
 * @param {string} direction
 */
function canChapterJump(event, direction) {
  const currentChapter = props.currentChapterIndex
  return props.chapters.length > 0 &&
    (direction === 'previous' ? currentChapter > 0 : props.chapters.length - 1 !== currentChapter) &&
    ((process.platform !== 'darwin' && event.ctrlKey) ||
      (process.platform === 'darwin' && event.metaKey))
}

/**
 * @param {number} step
 */
function frameByFrame(step) {
  if (props.format === 'audio' || !canSeek()) {
    return
  }

  video.value.pause()

  /** @type {number} */
  let fps
  if (props.format === 'legacy') {
    fps = activeLegacyFormat.value?.fps || 30
  } else {
    fps = player.getVariantTracks().find(track => track.active)?.frameRate || 30
  }

  const frameTime = 1 / fps
  const dist = frameTime * step
  seekBySeconds(dist, true)
}

const buttonWithTooltipClasses = [
  'shaka-play-button',
  'shaka-fullscreen-button',
  'shaka-mute-button',
  'shaka-pip-button',
  'full-window-button',
  'theatre-button',
  'screenshot-button',
  'danmaku-toggle',
]

function blurTooltipButtons() {
  const element = document.activeElement
  if (element && buttonWithTooltipClasses.some(className => element.classList.contains(className))) {
    element.blur()
  }
}

/**
 * @param {KeyboardEvent} event
 */
function keyboardShortcutHandler(event) {
  if (!player) {
    return
  }

  const activeEl = document.activeElement
  const isTypingTarget = Boolean(
    activeEl?.classList.contains('ft-input') ||
    activeEl?.tagName === 'INPUT' ||
    activeEl?.tagName === 'TEXTAREA' ||
    activeEl?.tagName === 'SELECT' ||
    activeEl?.isContentEditable
  )
  if (isTypingTarget) {
    return
  }

  // Sponsor segment navigation: Alt+] (next) and Alt+[ (previous)
  if (event.altKey && !event.ctrlKey && !event.metaKey && hasLoaded.value) {
    const altCombo = `alt+${event.key.toLowerCase()}`
    if (altCombo === KeyboardShortcuts.VIDEO_PLAYER.GENERAL.SPONSOR_NEXT || event.code === 'BracketRight') {
      event.preventDefault()
      handleJumpToNextSegment()
      return
    }
    if (altCombo === KeyboardShortcuts.VIDEO_PLAYER.GENERAL.SPONSOR_PREV || event.code === 'BracketLeft') {
      event.preventDefault()
      handleJumpToPrevSegment()
      return
    }
  }

  if (event.altKey) {
    return
  }

  // POI highlight jump: Ctrl+Enter (Cmd+Enter on macOS)
  const isPoiModifier = process.platform === 'darwin' ? event.metaKey : event.ctrlKey
  if (isPoiModifier && !event.shiftKey && event.key.toLowerCase() === 'enter' && hasLoaded.value) {
    if (activePoiDisplay.value) {
      event.preventDefault()
      handleJumpToPoi()
      return
    }
  }

  // Accept active skip / Flash-Drop prompt with Enter (when focus is not on an interactive control)
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === KeyboardShortcuts.VIDEO_PLAYER.GENERAL.SPONSOR_SKIP_PROMPT &&
    hasLoaded.value &&
    sponsorUiState.activePrompt
  ) {
    const tag = activeEl?.tagName
    if (tag !== 'BUTTON' && tag !== 'A') {
      event.preventDefault()
      handleAcceptSponsorPrompt()
      return
    }
  }

  if (event.shiftKey && event.key === '?') {
    event.preventDefault()

    if (ui.getControls().isFullScreenEnabled()) {
      ui.getControls().toggleFullScreen()
    }

    if (fullWindowEnabled.value) {
      events.dispatchEvent(new CustomEvent('setFullWindow', {
        detail: !fullWindowEnabled.value
      }))
    }

    return
  }

  if (event.ctrlKey && (process.platform === 'darwin' || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight'))) {
    return
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
    return
  }

  if ((process.platform === 'darwin' && event.metaKey) && event.key.toLowerCase() === 'l') {
    return
  }

  const video_ = video.value

  if (event.shiftKey && event.key.toLowerCase() === 'n') {
    emit('skip-to-next')
    return
  }

  if (event.shiftKey && event.key.toLowerCase() === 'p') {
    emit('skip-to-prev')
    return
  }

  switch (event.key.toLowerCase()) {
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.FULLSCREEN:
      event.preventDefault()
      ui.getControls().toggleFullScreen()
      blurTooltipButtons()
      break
    case 'escape':
      if (fullWindowEnabled.value) {
        event.preventDefault()

        events.dispatchEvent(new CustomEvent('setFullWindow', {
          detail: false
        }))
      }
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.FULLWINDOW:
      event.preventDefault()
      events.dispatchEvent(new CustomEvent('setFullWindow', {
        detail: !fullWindowEnabled.value
      }))
      blurTooltipButtons()
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.THEATRE_MODE:
      if (props.theatrePossible) {
        event.preventDefault()

        events.dispatchEvent(new CustomEvent('toggleTheatreMode', {
          detail: !props.useTheatreMode
        }))
      }
      blurTooltipButtons()
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.DANMAKU:
      if (props.format !== 'audio') {
        event.preventDefault()
        toggleDanmaku()
      }
      blurTooltipButtons()
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.FRAMEGEN:
      if (props.format !== 'audio') {
        event.preventDefault()
        toggleFramegen()
      }
      blurTooltipButtons()
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.MUTE:
      if (!event.metaKey) {
        event.preventDefault()
        const isMuted = !video_.muted
        video_.muted = isMuted

        const messageIcon = isMuted ? 'volume-mute' : 'volume-high'
        const message = isMuted ? '0%' : `${Math.round(video_.volume * 100)}%`
        showValueChange(message, messageIcon)
      }
      blurTooltipButtons()
      break
  }

  if (!hasLoaded.value) {
    return
  }

  switch (event.key.toLowerCase()) {
    case ' ':
    case 'spacebar':
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.PLAY:
      event.preventDefault()
      video_.paused ? video_.play() : video_.pause()
      blurTooltipButtons()
      showOverlayControls()
      break
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LARGE_REWIND:
      event.preventDefault()
      seekBySeconds(-defaultSkipInterval.value * player.getPlaybackRate() * 2, false, true)
      break
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LARGE_FAST_FORWARD:
      event.preventDefault()
      seekBySeconds(defaultSkipInterval.value * player.getPlaybackRate() * 2, false, true)
      break
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.DECREASE_VIDEO_SPEED:
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.DECREASE_VIDEO_SPEED_ALT:
      event.preventDefault()
      changePlayBackRate(-videoPlaybackRateInterval.value, true)
      break
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.INCREASE_VIDEO_SPEED:
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.INCREASE_VIDEO_SPEED_ALT:
      event.preventDefault()
      changePlayBackRate(videoPlaybackRateInterval.value, true)
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.CAPTIONS: {
      const textTracks = player.getTextTracks()
      if (textTracks.length > 0) {
        event.preventDefault()

        if (textTracks.some(track => track.active)) {
          player.selectTextTrack(null)
        } else {
          player.selectTextTrack(textTracks[0])
        }

        showOverlayControls()
      }
      break
    }
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VOLUME_UP:
      event.preventDefault()
      changeVolume(0.05)
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VOLUME_DOWN:
      event.preventDefault()
      changeVolume(-0.05)
      break
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SMALL_REWIND:
      if (event.shiftKey) {
        break
      }
      event.preventDefault()
      if (canChapterJump(event, 'previous')) {
        video_.currentTime = props.chapters[props.currentChapterIndex - 1].startSeconds
        showOverlayControls()
      } else {
        seekBySeconds(-defaultSkipInterval.value * player.getPlaybackRate(), false, true)
      }
      break
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SMALL_FAST_FORWARD:
      if (event.shiftKey) {
        break
      }
      event.preventDefault()
      if (canChapterJump(event, 'next')) {
        video_.currentTime = props.chapters[props.currentChapterIndex + 1].startSeconds
        showOverlayControls()
      } else {
        seekBySeconds(defaultSkipInterval.value * player.getPlaybackRate(), false, true)
      }
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.PICTURE_IN_PICTURE:
      if (props.format !== 'audio') {
        const controls = ui.getControls()
        if (controls.isPiPAllowed()) {
          controls.togglePiP()
        }
      }
      blurTooltipButtons()
      break
    case '0':
    case '1':
    case '2':
    case '3':
    case '4':
    case '5':
    case '6':
    case '7':
    case '8':
    case '9': {
      if (canSeek()) {
        event.preventDefault()

        const seekRange = player.seekRange()
        const length = seekRange.end - seekRange.start
        const percentage = parseInt(event.key) / 10

        video_.currentTime = seekRange.start + (length * percentage)
        showOverlayControls()
      }
      break
    }
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LAST_FRAME:
      if (!event.metaKey && video_.paused) {
        event.preventDefault()
        frameByFrame(-1)
      }
      break
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.NEXT_FRAME:
      if (video_.paused) {
        event.preventDefault()
        frameByFrame(1)
      }
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.STATS:
      event.preventDefault()

      events.dispatchEvent(new CustomEvent('setStatsVisibility', {
        detail: !showStats.value
      }))
      break
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.HOME:
      if (canSeek()) {
        event.preventDefault()
        const seekRange = player.seekRange()
        video_.currentTime = seekRange.start
        showOverlayControls()
      }
      break
    case KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.END:
      if (canSeek()) {
        event.preventDefault()
        const seekRange = player.seekRange()
        video_.currentTime = seekRange.end
        showOverlayControls()
      }
      break
    case KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TAKE_SCREENSHOT:
      if (enableScreenshot.value && props.format !== 'audio') {
        event.preventDefault()
        takeScreenshot()
      }
      blurTooltipButtons()
      break
  }
}

// #endregion keyboard shortcuts

let ignoreErrors = false

/**
 * @param {shaka.util.Error} error
 * @param {string} context
 * @param {object?} details
 */
function handleError(error, context, details) {
  while (error.code === ErrorCode.REQUEST_FILTER_ERROR || error.code === ErrorCode.RESPONSE_FILTER_ERROR) {
    error = error.data[0]
  }

  if (error.severity === ErrorSeverity.RECOVERABLE && error.category === ErrorCategory.NETWORK) {
    /** @type {keyof ErrorCategory} */
    const categoryText = Object.keys(ErrorCategory).find((/** @type {keyof ErrorCategory} */ key) => ErrorCategory[key] === error.category)

    /** @type {keyof ErrorCode} */
    const codeText = Object.keys(ErrorCode).find((/** @type {keyof ErrorCode} */ key) => ErrorCode[key] === error.code)

    console.warn(
      'Recoverable network error retrying...\n' +
      `Category: ${categoryText} (${error.category})\n` +
      `Code: ${codeText} (${error.code})\n` +
      'Data', error.data
    )
    return
  }

  if (
    ignoreErrors &&
    (error.code === ErrorCode.OPERATION_ABORTED || error.code === ErrorCode.LOAD_INTERRUPTED)
  ) {
    return
  }

  logShakaError(error, context, props.videoId, details)

  if (
    !ignoreErrors &&
    error.category !== shaka.util.Error.Category.TEXT
  ) {
    ignoreErrors = true

    emit('error', error)

    stopPowerSaveBlocker()

    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'none'
    }
  }
}

// #region seek bar markers

function clearSponsorBlockMarkers() {
  const seekBarContainer = container.value?.querySelector('.shaka-seek-bar-container')
  if (!seekBarContainer) { return }

  const existingMarkers = seekBarContainer.querySelectorAll('.sponsorBlockMarker')
  existingMarkers.forEach((marker) => marker.remove())
}

function renderSponsorBlockMarkers() {
  clearSponsorBlockMarkers()

  const duration = getEffectiveVideoDuration()
  if (!duration || duration <= 0 || mergedSponsorSegments.value.length === 0) { return }

  const markers = []
  for (const segment of mergedSponsorSegments.value) {
    if (!segment || segment.actionType === 'full') { continue }

    const markerDiv = document.createElement('div')
    const sourceLabel = formatSponsorSourceLabel(segment.source)
    const categoryLabel = translateSponsorBlockCategory(segment.category)
    const startSec = Math.max(0, Math.min(duration, Number(segment.startTime || 0)))
    const colorName = segment.color || getSponsorCategoryConfig(segment.categoryKey || segment.category)?.color || 'Green'

    markerDiv.title = sourceLabel ? `[${sourceLabel}] ${categoryLabel}` : categoryLabel

    if (segment.actionType === 'poi' || segment.category === 'poi_highlight') {
      markerDiv.className = `sponsorBlockMarker sponsorBlockPoiMarker main${colorName}`
      markerDiv.style.left = `${(startSec / duration) * 100}%`
    } else {
      const endSec = Math.max(startSec, Math.min(duration, Number(segment.endTime ?? segment.targetTime ?? startSec)))
      const widthPercent = Math.max(((endSec - startSec) / duration) * 100, 0.35)
      markerDiv.className = `sponsorBlockMarker main${colorName}`
      markerDiv.style.width = `${widthPercent}%`
      markerDiv.style.left = `${(startSec / duration) * 100}%`
    }

    markers.push(markerDiv)
  }

  if (markers.length > 0) {
    addMarkers(markers)
  }
}

function removeChapterMarkers() {
  const seekBarContainer = container.value?.querySelector('.shaka-seek-bar-container')
  if (!seekBarContainer) { return }

  const existingMarkers = seekBarContainer.querySelectorAll('.chapterMarker')
  existingMarkers.forEach(marker => marker.remove())
  chapterMarkersCreated = false
}

function createChapterMarkers(forceReplace = false) {
  if (!player || props.chapters.length === 0) { return }
  if (chapterMarkersCreated && !forceReplace) { return }

  const { start, end } = player.seekRange()
  const duration = end - start
  if (!duration || duration <= 0) { return }

  if (forceReplace) {
    removeChapterMarkers()
  }

  chapterMarkersCreated = true

  addMarkers(
    props.chapters.map(chapter => {
      const markerDiv = document.createElement('div')

      markerDiv.title = chapter.title
      markerDiv.className = 'chapterMarker'
      const extraOffsetPercentAbs = Math.pow(((chapter.startSeconds - (duration * 0.5)) / duration), 2)
      const extraOffsetPercent = chapter.startSeconds > duration * 0.5 ? -extraOffsetPercentAbs : extraOffsetPercentAbs
      markerDiv.style.left = `calc(${((chapter.startSeconds) / duration) * 100 + extraOffsetPercent}% - 1px)`

      return markerDiv
    })
  )
}

/**
 * @param {HTMLDivElement[]} markers
 */
function addMarkers(markers) {
  const seekBarContainer = container.value?.querySelector('.shaka-seek-bar-container')
  if (!seekBarContainer) { return }

  if (seekBarContainer.firstElementChild?.classList.contains('markerContainer')) {
    /** @type {HTMLDivElement} */
    const markerBar = seekBarContainer.firstElementChild

    markers.forEach(marker => markerBar.appendChild(marker))
  } else {
    const markerBar = document.createElement('div')
    markerBar.className = 'markerContainer'

    markers.forEach(marker => markerBar.appendChild(marker))

    seekBarContainer.insertBefore(markerBar, seekBarContainer.firstElementChild)
  }
}

// #endregion seek bar markers

// #region offline message

const isOffline = ref(!navigator.onLine)
const isBuffering = ref(false)

function onlineHandler() {
  isOffline.value = false
}

function offlineHandler() {
  isOffline.value = true
}

function fullscreenChangeHandler() {
  nextTick(showOverlayControls)
}

window.addEventListener('online', onlineHandler)
window.addEventListener('offline', offlineHandler)

const showOfflineMessage = computed(() => {
  return isOffline.value && isBuffering.value
})

// #endregion offline message

// #region async track attachment (captions, storyboard, chapters)

/**
 * @param {Array<{ url: string, language: string, mimeType: string, label: string }>} captionsList
 */
async function attachCaptions(captionsList) {
  if (!player || !hasLoaded.value || !Array.isArray(captionsList) || captionsList.length === 0) { return }

  const promises = []
  for (const caption of captionsList) {
    if (!caption?.url || attachedCaptionUrls.has(caption.url)) { continue }
    attachedCaptionUrls.add(caption.url)
    promises.push(
      player.addTextTrackAsync(
        caption.url,
        caption.language || 'zh',
        'captions',
        caption.mimeType || 'text/vtt',
        undefined,
        caption.label
      ).catch(error => handleError(error, 'addTextTrackAsync', caption))
    )
  }

  if (promises.length > 0) {
    await Promise.all(promises)
  }

  if (!player) { return }

  if (restoreCaptionIndex !== null) {
    const index = restoreCaptionIndex
    restoreCaptionIndex = null

    const textTrack = player.getTextTracks()[index]
    if (textTrack) {
      player.selectTextTrack(textTrack)
    }
  } else if (store.getters.getEnableSubtitlesByDefault) {
    const tracks = player.getTextTracks()
    if (tracks.length > 0 && !tracks.some(track => track.active)) {
      player.selectTextTrack(tracks[0])
    }
  }
}

/**
 * @param {string} src
 */
async function attachStoryboard(src) {
  if (!player || !hasLoaded.value || isLive.value || !src || src === attachedStoryboardSrc) { return }
  attachedStoryboardSrc = src
  try {
    await player.addThumbnailsTrack(src, 'text/vtt')
  } catch (error) {
    logShakaError(error, 'addThumbnailsTrack', props.videoId, src)
  }
}

/**
 * @param {string} src
 */
async function attachChapters(src) {
  if (!player || !hasLoaded.value || isLive.value || !src || src === attachedChaptersSrc) { return }
  attachedChaptersSrc = src
  try {
    await player.addChaptersTrack(src, 'und', 'text/vtt')
  } catch (error) {
    logShakaError(error, 'addChaptersTrack', props.videoId, src)
  }
}

watch(() => props.captions, (newCaptions) => {
  if (hasLoaded.value && player) {
    attachCaptions(newCaptions)
  }
})

watch(() => props.storyboardSrc, (newSrc) => {
  if (hasLoaded.value && player && newSrc) {
    attachStoryboard(newSrc)
  }
})

watch(() => props.chaptersSrc, (newSrc) => {
  if (hasLoaded.value && player && newSrc) {
    attachChapters(newSrc)
  }
})

watch(() => props.chapters, (newChapters) => {
  if (hasLoaded.value && player) {
    if (newChapters.length > 0) {
      createChapterMarkers(true)
    } else {
      removeChapterMarkers()
    }
  }
})

// #endregion async track attachment

// #region setup

onMounted(async () => {
  const videoElement = video.value

  const volume = sessionStorage.getItem('volume')
  if (volume !== null) {
    videoElement.volume = parseFloat(volume)
  }

  const muted = sessionStorage.getItem('muted')
  if (muted !== null) {
    videoElement.muted = (muted === 'true')
  }

  const localPlayer = new shaka.Player()

  ui = new shaka.ui.Overlay(
    localPlayer,
    container.value,
    videoElement
  )

  await localPlayer.attach(videoElement)

  videoElement.playbackRate = props.currentPlaybackRate
  videoElement.defaultPlaybackRate = defaultPlaybackRate.value

  if (!ui) {
    return
  }

  const controls = ui.getControls()
  player = controls.getPlayer()

  player.addEventListener('buffering', event => {
    isBuffering.value = event.buffering
  })

  player.addEventListener('error', event => handleError(event.detail, 'shaka error handler'))

  player.addEventListener('abrstatuschanged', () => {
    if (player?.getConfiguration().abr.enabled) {
      clearAbrHeightRestriction(true)
    }
  })

  player.addEventListener('variantchanged', () => {
    if (hasLoaded.value) {
      clearAbrHeightRestriction(false)
    }
  })

  setupBiliNetworkingFilters(player)

  player.configure(getPlayerConfig(props.format, defaultQuality.value === 'auto'))

  await setLocale(locale.value)

  if (!ui || !player) {
    return
  }

  videoResizeObserver.observe(videoElement)

  registerScreenshotButton()
  registerAudioTrackSelection()
  registerAutoplayToggle()
  registerDanmakuToggle()
  registerFramegenToggle()
  registerCdnAcceleratorButton()
  registerTheatreModeButton()
  registerFullWindowButton()
  registerLegacyQualitySelection()
  registerStatsButton()
  registerSkipButtons()

  if (ui.isMobile()) {
    onlyUseOverFlowMenu.value = true
  } else {
    onlyUseOverFlowMenu.value = container.value.getBoundingClientRect().width <= USE_OVERFLOW_MENU_WIDTH_THRESHOLD

    containerResizeObserver = new ResizeObserver(resized)
    containerResizeObserver.observe(container.value)
  }

  controls.addEventListener('uiupdated', addUICustomizations)
  configureUI(true)

  document.removeEventListener('keydown', keyboardShortcutHandler)
  document.addEventListener('keydown', keyboardShortcutHandler)
  document.addEventListener('fullscreenchange', fullscreenChangeHandler)

  player.addEventListener('loading', () => {
    hasLoaded.value = false
    attachedCaptionUrls.clear()
    attachedStoryboardSrc = ''
    attachedChaptersSrc = ''
    chapterMarkersCreated = false
  })

  player.addEventListener('loaded', handleLoaded)

  if (props.format !== 'legacy') {
    player.addEventListener('streaming', () => {
      if (props.format === 'dash') {
        const firstVariant = player.getVariantTracks()[0]
        if (firstVariant?.width && firstVariant?.height) {
          forceAspectRatio.value = firstVariant.width / firstVariant.height < 1.5
        }
      }
    })
  } else if (props.legacyFormats.length > 0) {
    const firstFormat = props.legacyFormats[0]
    if (firstFormat.width && firstFormat.height) {
      forceAspectRatio.value = firstFormat.width / firstFormat.height < 1.5
    }
  }

  setupSponsorSources()

  window.addEventListener('beforeunload', stopPowerSaveBlocker)

  container.value.classList.add('no-cursor')

  await performFirstLoad()

  player?.addEventListener('ratechange', () => {
    if (isProgrammaticSponsorRate) { return }
    const rate = player.getPlaybackRate()
    sponsorController.onUserRateChange(rate)
    emit('playback-rate-updated', rate)
  })
})

async function performFirstLoad() {
  if (props.format === 'dash' || props.format === 'audio') {
    try {
      await player.load(props.manifestSrc, props.startTime, props.manifestMimeType)

      if (defaultQuality.value !== 'auto') {
        if (props.format === 'dash') {
          setDashQuality(defaultQuality.value)
        } else {
          let variants = player.getVariantTracks()

          if (hasMultipleAudioTracks.value) {
            const mainVariants = variants.filter(variant => variant.audioRoles?.includes('main'))
            if (mainVariants.length > 0) {
              variants = mainVariants
            }
          }

          if (variants.length > 0) {
            const highestBandwidth = Math.max(...variants.map(variant => variant.audioBandwidth || 0))
            const best = variants.find(variant => (variant.audioBandwidth || 0) === highestBandwidth) ?? variants[0]
            if (!best.active) {
              player.selectVariantTrack(best)
            }
          }
        }
        clearAbrHeightRestriction(false)
      }
    } catch (error) {
      handleError(error, 'loading dash/audio manifest and setting default quality in mounted')
    }
  } else {
    await setLegacyQuality(props.startTime)
  }
}

async function handleLoaded() {
  hasLoaded.value = true
  emit('loaded')

  isLive.value = player.isLive()
  hasMultipleAudioTracks.value = deduplicateAudioTracks(player.getAudioTracks()).size > 1

  await Promise.all([
    attachCaptions(props.captions),
    attachStoryboard(props.storyboardSrc),
    attachChapters(props.chaptersSrc),
  ])

  if (props.chapters.length > 0) {
    createChapterMarkers()
  }

  syncSponsorControllerConfig()
  updateUploaderIntroBucket()
  updateFlashDropBucket()
  renderSponsorBlockMarkers()

  if (startInFullscreen && process.env.IS_ELECTRON) {
    startInFullscreen = false
    window.ftElectron.requestFullscreen()
  }
}

watch(
  () => props.format,
  /**
   * @param {'dash'|'audio'|'legacy'} newFormat
   * @param {'dash'|'audio'|'legacy'} oldFormat
   */
  async (newFormat, oldFormat) => {
    ignoreErrors = true

    if (!hasLoaded.value) {
      try {
        await player.unload()
      } catch { }

      ignoreErrors = false

      player.configure(getPlayerConfig(newFormat, defaultQuality.value === 'auto'))

      await performFirstLoad()
      return
    }

    const video_ = video.value
    const wasPaused = video_.paused

    let useAutoQuality = oldFormat === 'legacy' ? defaultQuality.value === 'auto' : player.getConfiguration().abr.enabled

    if (!wasPaused) {
      video_.pause()
    }

    const playbackPosition = video_.currentTime

    const activeCaptionIndex = player.getTextTracks().findIndex(caption => caption.active)

    if (activeCaptionIndex >= 0) {
      restoreCaptionIndex = activeCaptionIndex
      player.selectTextTrack(null)
    } else {
      restoreCaptionIndex = null
    }

    if (newFormat === 'audio' || newFormat === 'dash') {
      let label
      let audioBandwidth
      let dimension

      if (oldFormat === 'legacy' && newFormat === 'dash') {
        const legacyFormat = activeLegacyFormat.value

        if (!useAutoQuality && legacyFormat) {
          dimension = legacyFormat.height > legacyFormat.width ? legacyFormat.width : legacyFormat.height
        }
      } else if (oldFormat !== 'legacy') {
        const track = player.getVariantTracks().find(track => track.active)

        if (track && typeof track.audioBandwidth === 'number') {
          audioBandwidth = track.audioBandwidth
        }

        if (track?.label) {
          label = track.label
        }
      }

      if (oldFormat === 'audio' && newFormat === 'dash' && !useAutoQuality) {
        if (defaultQuality.value !== 'auto') {
          dimension = defaultQuality.value
        } else {
          useAutoQuality = true
        }
      }

      try {
        await player.unload()
      } catch { }

      ignoreErrors = false

      player.configure(getPlayerConfig(newFormat, useAutoQuality, dimension ?? defaultQuality.value))

      try {
        await player.load(props.manifestSrc, playbackPosition, props.manifestMimeType)

        if (useAutoQuality) {
          if (label) {
            const audioTracks = deduplicateAudioTracks(player.getAudioTracks()).values()

            for (const track of audioTracks) {
              if (label === track.label) {
                player.selectAudioTrack(track)
                break
              }
            }
          }
        } else {
          if (dimension) {
            setDashQuality(dimension, audioBandwidth, label)
          } else {
            let variants = player.getVariantTracks()

            if (label) {
              const labeled = variants.filter(variant => variant.label === label)
              if (labeled.length > 0) {
                variants = labeled
              }
            } else if (variants.length > 1) {
              const filteredVariants = variants.filter(variant => variant.audioRoles?.includes('main'))
              if (filteredVariants.length > 0) {
                variants = filteredVariants
              }
            }

            if (variants.length > 0) {
              let chosenVariant
              if (typeof audioBandwidth === 'number') {
                chosenVariant = findMostSimilarAudioBandwidth(variants, audioBandwidth)
              } else {
                chosenVariant = variants.reduce((previous, current) => {
                  return previous === null || current.bandwidth > previous.bandwidth ? current : previous
                }, null)
              }

              if (chosenVariant && !chosenVariant.active) {
                player.selectVariantTrack(chosenVariant)
              }
            }
          }
          clearAbrHeightRestriction(false)
        }
      } catch (error) {
        handleError(error, 'loading dash/audio manifest for format switch', `${oldFormat} -> ${newFormat}`)
      }
      activeLegacyFormat.value = null
    } else {
      let previousQuality

      if (oldFormat === 'dash') {
        const previousTrack = player.getVariantTracks().find(track => track.active)
        if (previousTrack) {
          previousQuality = previousTrack.height > previousTrack.width ? previousTrack.width : previousTrack.height
        }
      }

      try {
        await player.unload()
      } catch { }

      ignoreErrors = false

      await setLegacyQuality(playbackPosition, previousQuality)
    }

    if (wasPaused) {
      video_.pause()
    }
  }
)

// #endregion setup

// #region tear down

onBeforeUnmount(() => {
  hasLoaded.value = false
  document.body.classList.remove('playerFullWindow')

  document.removeEventListener('keydown', keyboardShortcutHandler)
  document.removeEventListener('fullscreenchange', fullscreenChangeHandler)

  if (containerResizeObserver) {
    containerResizeObserver.disconnect()
    containerResizeObserver = null
  }

  if (videoResizeObserver) {
    videoResizeObserver.disconnect()
  }

  cleanUpCustomPlayerControls()
  destroyCdnSession()

  stopPowerSaveBlocker()
  window.removeEventListener('beforeunload', stopPowerSaveBlocker)

  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = 'none'
  }

  resetSponsorState()

  window.removeEventListener('online', onlineHandler)
  window.removeEventListener('offline', offlineHandler)
})

// #endregion tear down

// #region functions used by the watch page

/**
 * @returns {Promise<{ startNextVideoInFullscreen: boolean, startNextVideoInFullwindow: boolean, startNextVideoInPip: boolean }>}
 */
async function destroyPlayer() {
  ignoreErrors = true
  resetSponsorState()
  destroyCdnSession()

  let uiState = { startNextVideoInFullscreen: false, startNextVideoInFullwindow: false, startNextVideoInPip: false }

  if (ui) {
    if (ui.getControls()) {
      const controls = ui.getControls()
      uiState = {
        startNextVideoInFullscreen: controls.isFullScreenEnabled(),
        startNextVideoInFullwindow: fullWindowEnabled.value,
        startNextVideoInPip: controls.isPiPEnabled()
      }
    }

    await ui.destroy()
    ui = null
    player = null
  } else if (player) {
    await player.destroy()
    player = null
  }

  if (container.value) {
    container.value.ui = null
  }

  if (video.value) {
    video.value.ui = null
  }

  return uiState
}

defineExpose({
  hasLoaded,

  isPaused: () => video.value?.paused ?? true,
  pause: () => video.value?.pause(),
  getCurrentTime: () => video.value?.currentTime ?? 0,
  /**
   * @param {number} time
   */
  setCurrentTime: (time) => {
    if (video.value) {
      video.value.currentTime = time
    }
  },
  destroyPlayer
})

// #endregion functions used by the watch page

const showValueChangePopup = ref(false)
const valueChangeMessage = ref('')
const valueChangeIcon = ref(null)
const invertValueChangeContentOrder = ref(false)
let valueChangeTimeout = null

function showOverlayControls() {
  ui?.getControls()?.showUI()
}

/**
 * @param {string} message
 * @param {string | null} icon
 * @param {boolean} invertContentOrder
 */
function showValueChange(message, icon = null, invertContentOrder = false) {
  valueChangeMessage.value = message
  valueChangeIcon.value = icon
  showValueChangePopup.value = true
  invertValueChangeContentOrder.value = invertContentOrder

  if (valueChangeTimeout) {
    clearTimeout(valueChangeTimeout)
  }

  valueChangeTimeout = setTimeout(() => {
    showValueChangePopup.value = false
  }, 2000)

  showOverlayControls()
}
</script>

<style src="shaka-player/dist/controls.css" />
<style scoped src="./FtShakaVideoPlayer.css" />
