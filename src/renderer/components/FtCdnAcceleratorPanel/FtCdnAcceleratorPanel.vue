<template>
  <Transition name="cdnPanelFade">
    <section
      v-if="visible"
      class="ftCdnAcceleratorPanel"
      role="dialog"
      aria-modal="false"
      :aria-label="t('Video.Player.CdnAccelerator.Panel Title')"
      :data-cdn-panel-visible="String(visible)"
      :data-cdn-host="activeHost || ''"
      :data-cdn-cache="normalizedCacheStatus"
      :data-cdn-mode="normalizedMode"
      :data-cdn-racing="String(isRacing)"
      @click.stop
    >
      <header class="cdnPanelHeader">
        <div class="cdnPanelTitleGroup">
          <FontAwesomeIcon
            :icon="['fas', 'bolt']"
            class="cdnPanelIcon"
            aria-hidden="true"
          />
          <h3 class="cdnPanelTitle">
            {{ t('Video.Player.CdnAccelerator.Panel Title') }}
          </h3>
          <span
            class="cdnModeBadge"
            :class="`mode-${normalizedMode}`"
          >
            {{ modeLabel }}
          </span>
        </div>
        <button
          type="button"
          class="cdnCloseButton"
          :title="t('Video.Player.CdnAccelerator.Close')"
          :aria-label="t('Video.Player.CdnAccelerator.Close')"
          @click="handleClose"
        >
          <FontAwesomeIcon
            :icon="['fas', 'xmark']"
            aria-hidden="true"
          />
        </button>
      </header>

      <div class="cdnSection">
        <div class="cdnSectionRow">
          <span class="cdnLabel">
            {{ t('Video.Player.CdnAccelerator.Active Host') }}
          </span>
          <span
            class="cdnCacheBadge"
            :class="`cache-${normalizedCacheStatus}`"
          >
            {{ cacheStatusLabel }}
          </span>
        </div>
        <div
          class="cdnHostValue"
          :title="activeHost || t('Video.Player.CdnAccelerator.No Host')"
        >
          <FontAwesomeIcon
            :icon="['fas', 'server']"
            class="cdnRowIcon"
            aria-hidden="true"
          />
          <span class="cdnHostText">
            {{ activeHost || t('Video.Player.CdnAccelerator.No Host') }}
          </span>
        </div>
      </div>

      <div class="cdnSection">
        <div class="cdnSpeedHeader">
          <div class="cdnSpeedMetric">
            <span class="cdnLabel">
              {{ t('Video.Player.CdnAccelerator.Speed') }}
            </span>
            <span class="cdnSpeedValue">
              {{ formattedCurrentSpeed }}
            </span>
          </div>
          <div class="cdnSpeedMetric alignEnd">
            <span class="cdnLabel">
              {{ t('Video.Player.CdnAccelerator.Required Speed') }}
            </span>
            <span class="cdnRequiredValue">
              {{ formattedRequiredSpeed }}
            </span>
          </div>
        </div>

        <div class="cdnSparklineWrap">
          <svg
            class="cdnSparkline"
            :viewBox="`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient
                id="fmfCdnSparklineFill"
                x1="0%"
                y1="0%"
                x2="0%"
                y2="100%"
              >
                <stop
                  offset="0%"
                  class="cdnSparklineStopTop"
                />
                <stop
                  offset="100%"
                  class="cdnSparklineStopBottom"
                />
              </linearGradient>
            </defs>
            <path
              v-if="sparklineGeometry.areaPath"
              :d="sparklineGeometry.areaPath"
              class="cdnSparklineArea"
              fill="url(#fmfCdnSparklineFill)"
            />
            <path
              v-if="sparklineGeometry.linePath"
              :d="sparklineGeometry.linePath"
              class="cdnSparklineLine"
            />
            <circle
              v-if="sparklineGeometry.lastPoint"
              :cx="sparklineGeometry.lastPoint.x"
              :cy="sparklineGeometry.lastPoint.y"
              r="3"
              class="cdnSparklineDot"
            />
          </svg>
        </div>
      </div>

      <div class="cdnSection">
        <div class="cdnSectionRow">
          <span class="cdnLabel">
            {{ t('Video.Player.CdnAccelerator.Recent Switches') }}
          </span>
        </div>
        <ul
          v-if="recentSwitches.length > 0"
          class="cdnSwitchList"
        >
          <li
            v-for="entry in recentSwitches"
            :key="entry.key"
            class="cdnSwitchItem"
          >
            <FontAwesomeIcon
              :icon="['fas', 'exchange-alt']"
              class="cdnSwitchIcon"
              aria-hidden="true"
            />
            <span class="cdnSwitchText">{{ entry.summary }}</span>
          </li>
        </ul>
        <p
          v-else
          class="cdnEmptySwitches"
        >
          {{ t('Video.Player.CdnAccelerator.No Switches') }}
        </p>
      </div>

      <footer class="cdnPanelFooter">
        <button
          type="button"
          class="cdnTestButton"
          :disabled="isRacing"
          data-cdn-test-servers-btn="true"
          @click="handleTestServers"
        >
          <FontAwesomeIcon
            :icon="['fas', 'sync']"
            :spin="isRacing"
            aria-hidden="true"
          />
          <span>
            {{ isRacing
              ? t('Video.Player.CdnAccelerator.Testing Servers')
              : t('Video.Player.CdnAccelerator.Test Servers') }}
          </span>
        </button>
      </footer>
    </section>
  </Transition>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

const SPARKLINE_WIDTH = 264
const SPARKLINE_HEIGHT = 52
const SPARKLINE_PAD_X = 4
const SPARKLINE_PAD_Y = 6

const props = defineProps({
  visible: {
    type: Boolean,
    default: false,
  },
  snapshot: {
    type: Object,
    default: null,
  },
})

const emit = defineEmits(['test-servers', 'close'])

const { t } = useI18n()

const activeHost = computed(() => {
  const host = props.snapshot?.activeHost
  return typeof host === 'string' && host.trim().length > 0 ? host.trim() : null
})

const normalizedMode = computed(() => {
  const raw = String(props.snapshot?.mode || 'auto').toLowerCase()
  if (raw === 'fixed' || raw === 'off') {
    return raw
  }
  return 'auto'
})

const modeLabel = computed(() => {
  if (normalizedMode.value === 'fixed') {
    return t('Video.Player.CdnAccelerator.Mode Fixed')
  }
  if (normalizedMode.value === 'off') {
    return t('Video.Player.CdnAccelerator.Mode Off')
  }
  return t('Video.Player.CdnAccelerator.Mode Auto')
})

const normalizedCacheStatus = computed(() => {
  const raw = String(props.snapshot?.cacheStatus || '').toUpperCase()
  if (raw === 'HIT') {
    return 'hit'
  }
  if (raw === 'MISS') {
    return 'miss'
  }
  return 'unknown'
})

const cacheStatusLabel = computed(() => {
  if (normalizedCacheStatus.value === 'hit') {
    return t('Video.Player.CdnAccelerator.Cache Hit')
  }
  if (normalizedCacheStatus.value === 'miss') {
    return t('Video.Player.CdnAccelerator.Cache Miss')
  }
  return t('Video.Player.CdnAccelerator.Cache Unknown')
})

const isRacing = computed(() => Boolean(props.snapshot?.racing))

/**
 * Converts a bits/sec rate (matching `routing.js` and Shaka `bandwidth`) into Mbps.
 *
 * @param {number} bitsPerSec
 * @returns {number}
 */
function bitsPerSecToMbps(bitsPerSec) {
  const num = Number(bitsPerSec)
  if (!Number.isFinite(num) || num <= 0) {
    return 0
  }
  return num / 1e6
}

const currentMbps = computed(() => {
  const explicit = Number(props.snapshot?.currentMbps)
  if (Number.isFinite(explicit) && explicit >= 0) {
    return explicit
  }
  return bitsPerSecToMbps(props.snapshot?.currentBps)
})

const requiredMbps = computed(() => {
  return bitsPerSecToMbps(props.snapshot?.requiredBps)
})

const formattedCurrentSpeed = computed(() => {
  return t('Video.Player.CdnAccelerator.Speed Unit Mbps', {
    value: currentMbps.value.toFixed(1),
  })
})

const formattedRequiredSpeed = computed(() => {
  return t('Video.Player.CdnAccelerator.Speed Unit Mbps', {
    value: requiredMbps.value.toFixed(1),
  })
})

/**
 * Computes Fritsch–Carlson monotone cubic tangents (same family as d3.curveMonotoneX)
 * so the speed sparkline passes smoothly through every sample without overshoot.
 *
 * @param {number[]} xs
 * @param {number[]} ys
 * @returns {number[]}
 */
function computeMonotoneTangents(xs, ys) {
  const n = xs.length
  if (n < 2) {
    return [0]
  }
  const slopes = new Array(n - 1)
  const tangents = new Array(n)

  for (let i = 0; i < n - 1; i++) {
    const dx = xs[i + 1] - xs[i]
    slopes[i] = dx !== 0 ? (ys[i + 1] - ys[i]) / dx : 0
  }

  tangents[0] = slopes[0]
  tangents[n - 1] = slopes[n - 2]

  for (let i = 1; i < n - 1; i++) {
    tangents[i] = slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2
  }

  for (let i = 0; i < n - 1; i++) {
    if (slopes[i] === 0) {
      tangents[i] = 0
      tangents[i + 1] = 0
      continue
    }
    const a = tangents[i] / slopes[i]
    const b = tangents[i + 1] / slopes[i]
    const s = a * a + b * b
    if (s > 9) {
      const tau = 3 / Math.sqrt(s)
      tangents[i] = tau * a * slopes[i]
      tangents[i + 1] = tau * b * slopes[i]
    }
  }

  return tangents
}

const sparklineGeometry = computed(() => {
  const rawHistory = Array.isArray(props.snapshot?.speedHistory)
    ? props.snapshot.speedHistory
    : []

  const values = rawHistory
    .map(v => Number(v))
    .filter(v => Number.isFinite(v) && v >= 0)
    .slice(-30)

  if (values.length === 0) {
    return { linePath: '', areaPath: '', lastPoint: null }
  }

  const samples = values.length === 1 ? [values[0], values[0]] : values
  const maxVal = Math.max(...samples, 1)
  const innerW = SPARKLINE_WIDTH - SPARKLINE_PAD_X * 2
  const innerH = SPARKLINE_HEIGHT - SPARKLINE_PAD_Y * 2
  const baselineY = SPARKLINE_HEIGHT - SPARKLINE_PAD_Y

  const xs = samples.map((_, idx) => SPARKLINE_PAD_X + (idx / (samples.length - 1)) * innerW)
  const ys = samples.map(val => baselineY - (val / maxVal) * innerH)
  const tangents = computeMonotoneTangents(xs, ys)

  let linePath = `M ${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`
  for (let i = 0; i < xs.length - 1; i++) {
    const dx = (xs[i + 1] - xs[i]) / 3
    const cp1x = xs[i] + dx
    const cp1y = ys[i] + tangents[i] * dx
    const cp2x = xs[i + 1] - dx
    const cp2y = ys[i + 1] - tangents[i + 1] * dx
    linePath += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${xs[i + 1].toFixed(2)} ${ys[i + 1].toFixed(2)}`
  }

  const lastIdx = xs.length - 1
  const areaPath = `${linePath} L ${xs[lastIdx].toFixed(2)} ${baselineY.toFixed(2)} L ${xs[0].toFixed(2)} ${baselineY.toFixed(2)} Z`

  return {
    linePath,
    areaPath,
    lastPoint: { x: xs[lastIdx], y: ys[lastIdx] },
  }
})

/**
 * Strips redundant `.bilivideo.com` / `.akamaized.net` suffixes for compact switch history labels.
 *
 * @param {string} host
 * @returns {string}
 */
function shortenHost(host) {
  if (typeof host !== 'string') {
    return ''
  }
  return host.replace(/\.(?:bilivideo\.(?:com|cn|net)|akamaized\.net)$/i, '')
}

const recentSwitches = computed(() => {
  const list = Array.isArray(props.snapshot?.switches) ? props.snapshot.switches : []
  return list.slice(-4).reverse().map((item, idx) => {
    const fromHost = shortenHost(item?.from || item?.fromHost || '')
    const toHost = shortenHost(item?.to || item?.toHost || item?.host || '')
    const reason = typeof item?.reason === 'string' && item.reason ? ` (${item.reason})` : ''
    const summary = fromHost && toHost
      ? `${fromHost} -> ${toHost}${reason}`
      : `${toHost || fromHost}${reason}`
    return {
      key: `${item?.at || item?.timestamp || idx}_${toHost}`,
      summary,
    }
  })
})

function handleClose() {
  emit('close')
}

function handleTestServers() {
  if (!isRacing.value) {
    emit('test-servers')
  }
}

/**
 * @param {KeyboardEvent} event
 */
function handleWindowKeydown(event) {
  if (props.visible && event.key === 'Escape') {
    event.stopPropagation()
    emit('close')
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleWindowKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleWindowKeydown)
})
</script>

<style scoped src="./FtCdnAcceleratorPanel.css" />
