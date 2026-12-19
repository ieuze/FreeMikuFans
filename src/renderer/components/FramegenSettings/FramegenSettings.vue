<template>
  <FtSettingsSection
    :title="t('Settings.Framegen.Section Title')"
  >
    <div :data-settings-search-context="t('Settings.Framegen.Section Title')">
      <p class="framegenDescription">
        {{ t('Settings.Framegen.Description') }}
      </p>

      <div
        class="gpuCapabilityBanner"
        :class="gpuBannerClass"
        :data-framegen-gpu-status="gpuStatusCode"
      >
        <FontAwesomeIcon
          :icon="gpuBannerIcon"
          aria-hidden="true"
        />
        <span>{{ gpuStatusMessage }}</span>
      </div>

      <div
        class="engineManagerCard"
        data-framegen-model-manager="true"
      >
        <div class="engineManagerHeader">
          <span class="engineManagerTitle">
            <FontAwesomeIcon
              :icon="['fas', 'microchip']"
              aria-hidden="true"
            />
            {{ t('Settings.Framegen.Engine Manager') }}
          </span>
          <span
            class="engineStatusBadge"
            :class="{
              installed: modelStatus?.installed,
              notInstalled: modelStatus && !modelStatus.installed
            }"
            :data-framegen-model-installed="String(Boolean(modelStatus?.installed))"
          >
            {{ modelStatusLabel }}
          </span>
        </div>

        <p
          v-if="modelStatus?.installed"
          class="engineMeta"
        >
          <span>
            {{ t('Settings.Framegen.Engine Size Info', { size: formattedModelSize }) }}
          </span>
          <span v-if="modelStatus.source">
            • {{ t('Settings.Framegen.Engine Source Info', { source: modelStatus.source }) }}
          </span>
        </p>

        <div
          v-if="updateInfo?.updateAvailable && updateInfo?.compatible !== false"
          class="updateNoticeBanner"
          data-framegen-update-available="true"
        >
          <span>
            {{ t('Settings.Framegen.Update Available', { version: updateInfo.latestVersion }) }}
          </span>
          <FtButton
            :label="t('Settings.Framegen.Update To Version', { version: updateInfo.latestVersion })"
            :icon="['fas', 'download']"
            :disabled="isModelBusy"
            @click="handleUpdateFramegenModel"
          />
        </div>

        <div
          v-if="isModelBusy"
          class="engineProgressWrapper"
        >
          <div class="engineProgressHeader">
            <span>{{ modelProgressLabel }}</span>
            <span>{{ modelProgressPercentText }}</span>
          </div>
          <div class="engineProgressTrack">
            <div
              class="engineProgressFill"
              :style="{ inlineSize: `${modelProgressPercent}%` }"
            />
          </div>
        </div>

        <template v-if="USING_ELECTRON">
          <FtFlexBox>
            <FtInput
              ref="framegenMirrorUrlInput"
              class="mirrorUrlInput"
              :placeholder="t('Settings.Framegen.Custom Mirror Placeholder')"
              :show-action-button="false"
              :show-label="true"
              :value="framegenModelMirrorUrl"
              @blur="handleUpdateFramegenMirrorUrl"
            />
          </FtFlexBox>

          <div class="engineActionsRow">
            <FtButton
              :label="isModelBusy ? modelProgressLabel : t('Settings.Framegen.Download Engine')"
              :icon="['fas', 'download']"
              :disabled="isModelBusy"
              @click="handleDownloadFramegenModel"
            />
            <FtButton
              :label="isCheckingUpdate ? t('Settings.Framegen.Checking Updates') : t('Settings.Framegen.Check Updates')"
              :icon="['fas', 'sync']"
              text-color="var(--primary-text-color)"
              background-color="var(--card-bg-color)"
              :disabled="isModelBusy || isCheckingUpdate"
              @click="handleCheckFramegenUpdate"
            />
            <FtButton
              :label="t('Settings.Model Manager.Import Files')"
              text-color="var(--primary-text-color)"
              background-color="var(--card-bg-color)"
              :disabled="isModelBusy"
              @click="handleImportFramegenModel('auto')"
            />
            <FtButton
              :label="t('Settings.Model Manager.Import Folder')"
              :icon="['fas', 'folder-open']"
              text-color="var(--primary-text-color)"
              background-color="var(--card-bg-color)"
              :disabled="isModelBusy"
              @click="handleImportFramegenModel('folder')"
            />
            <FtButton
              v-if="modelStatus?.installed && modelStatus?.source !== 'bundled'"
              :label="t('Settings.Framegen.Delete Engine')"
              :icon="['fas', 'trash']"
              text-color="var(--primary-text-color)"
              background-color="var(--card-bg-color)"
              :disabled="isModelBusy"
              @click="handleDeleteFramegenModel"
            />
          </div>
        </template>
        <p
          v-else
          class="mutedHint"
        >
          {{ t('Settings.Framegen.Electron Only') }}
        </p>

        <p class="licenseNotice">
          <FontAwesomeIcon
            :icon="['fas', 'info-circle']"
            aria-hidden="true"
          />
          <span>{{ t('Settings.Framegen.License Notice') }}</span>
        </p>
      </div>

      <div class="subSection">
        <FtFlexBox class="settingsFlexStart500px">
          <FtToggleSwitch
            :label="t('Settings.Framegen.Enable')"
            :default-value="framegenEnabled"
            @change="handleUpdateFramegenEnabled"
          />
          <FtToggleSwitch
            :label="t('Settings.Framegen.Auto Start')"
            :default-value="framegenAutoStart"
            @change="handleUpdateFramegenAutoStart"
          />
          <FtToggleSwitch
            :label="t('Settings.Framegen.Anime Mode')"
            :default-value="framegenAnimeMode"
            @change="handleUpdateFramegenAnimeMode"
          />
          <FtToggleSwitch
            :label="t('Settings.Framegen.Subtitle Protection')"
            :default-value="framegenSubtitleProtection"
            @change="handleUpdateFramegenSubtitleProtection"
          />
          <FtToggleSwitch
            :label="t('Settings.Framegen.Upscale')"
            :default-value="framegenUpscale"
            :disabled="!gpuHasF16"
            :tooltip="gpuHasF16 ? '' : t('Settings.Framegen.Upscale No F16 Tooltip')"
            @change="handleUpdateFramegenUpscale"
          />
          <FtToggleSwitch
            :label="t('Settings.Framegen.HDR Tone Mapping')"
            :default-value="framegenHdr"
            @change="handleUpdateFramegenHdr"
          />
          <FtToggleSwitch
            :label="t('Settings.Framegen.Compare Split')"
            :default-value="framegenCompareSplit"
            @change="handleUpdateFramegenCompareSplit"
          />
          <FtToggleSwitch
            :label="t('Settings.Framegen.Show HUD')"
            :default-value="framegenShowHud"
            @change="handleUpdateFramegenShowHud"
          />
        </FtFlexBox>

        <FtFlexBox>
          <FtSelect
            :placeholder="t('Settings.Framegen.Target Rate')"
            :value="framegenTargetRate"
            :select-names="targetRateNames"
            :select-values="TARGET_RATE_VALUES"
            :icon="['fas', 'gauge']"
            @change="handleUpdateFramegenTargetRate"
          />
          <FtSelect
            :placeholder="t('Settings.Framegen.Model Quality')"
            :value="framegenQuality"
            :select-names="qualityNames"
            :select-values="QUALITY_VALUES"
            :icon="['fas', 'microchip']"
            @change="handleUpdateFramegenQuality"
          />
          <FtSelect
            :placeholder="t('Settings.Framegen.Picture Mode')"
            :value="framegenPictureMode"
            :select-names="pictureModeNames"
            :select-values="PICTURE_MODE_VALUES"
            :icon="['fas', 'palette']"
            @change="handleUpdateFramegenPictureMode"
          />
        </FtFlexBox>

        <FtFlexBox>
          <FtSlider
            :label="t('Settings.Framegen.Sharpness')"
            :default-value="framegenSharpness"
            :min-value="0"
            :max-value="100"
            :step="5"
            value-extension="%"
            @change="handleUpdateFramegenSharpness"
          />
        </FtFlexBox>
      </div>
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsSection from '../FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtSlider from '../FtSlider/FtSlider.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'

import store from '../../store/index'
import { showToast } from '../../helpers/utils'
import {
  probeFramegenGpuCapabilities,
  resetFramegenEngine
} from '../../helpers/framegen/index.js'

const { t } = useI18n()

const USING_ELECTRON = Boolean(process.env.IS_ELECTRON)

const TARGET_RATE_VALUES = ['auto', '2x', '60', '120']
const QUALITY_VALUES = ['auto', 'fg2', 'fg2s']
const PICTURE_MODE_VALUES = ['standard', 'vivid', 'cinema', 'anime', 'soft', 'crisp', 'warm']

const framegenMirrorUrlInputRef = useTemplateRef('framegenMirrorUrlInput')

const gpuCaps = ref(null)
const modelStatus = ref(null)
const modelProgress = ref(null)
const updateInfo = ref(null)
const isModelActionPending = ref(false)
const isCheckingUpdate = ref(false)
/** @type {(() => void) | null} */
let unsubscribeModelProgress = null

const disableHardwareAcceleration = computed(() => Boolean(store.getters.getDisableHardwareAcceleration))

const framegenEnabled = computed(() => Boolean(store.getters.getFramegenEnabled))
const framegenAutoStart = computed(() => Boolean(store.getters.getFramegenAutoStart))
const framegenTargetRate = computed(() => store.getters.getFramegenTargetRate || 'auto')
const framegenQuality = computed(() => store.getters.getFramegenQuality || 'auto')
const framegenAnimeMode = computed(() => Boolean(store.getters.getFramegenAnimeMode))
const framegenSubtitleProtection = computed(() => store.getters.getFramegenSubtitleProtection ?? true)
const framegenUpscale = computed(() => Boolean(store.getters.getFramegenUpscale))
const framegenPictureMode = computed(() => store.getters.getFramegenPictureMode || 'standard')
const framegenSharpness = computed(() => Number(store.getters.getFramegenSharpness ?? 0))
const framegenHdr = computed(() => Boolean(store.getters.getFramegenHdr))
const framegenCompareSplit = computed(() => Boolean(store.getters.getFramegenCompareSplit))
const framegenShowHud = computed(() => Boolean(store.getters.getFramegenShowHud))
const framegenModelMirrorUrl = computed(() => store.getters.getFramegenModelMirrorUrl || '')

const targetRateNames = computed(() => [
  t('Settings.Framegen.Rate Auto'),
  t('Settings.Framegen.Rate 2x'),
  t('Settings.Framegen.Rate 60'),
  t('Settings.Framegen.Rate 120')
])

const qualityNames = computed(() => [
  t('Settings.Framegen.Quality Auto'),
  t('Settings.Framegen.Quality FG2'),
  t('Settings.Framegen.Quality FG2s')
])

const pictureModeNames = computed(() => [
  t('Settings.Framegen.Picture Standard'),
  t('Settings.Framegen.Picture Vivid'),
  t('Settings.Framegen.Picture Cinema'),
  t('Settings.Framegen.Picture Anime'),
  t('Settings.Framegen.Picture Soft'),
  t('Settings.Framegen.Picture Crisp'),
  t('Settings.Framegen.Picture Warm')
])

const gpuHasF16 = computed(() => {
  if (!gpuCaps.value) { return true }
  return Boolean(gpuCaps.value.available && (gpuCaps.value.hasF16 ?? gpuCaps.value.f16))
})

const gpuStatusCode = computed(() => {
  if (disableHardwareAcceleration.value || gpuCaps.value?.hwAccelDisabled) { return 'hw-disabled' }
  if (!gpuCaps.value) { return 'checking' }
  if (!gpuCaps.value.available) { return 'unavailable' }
  return (gpuCaps.value.hasF16 ?? gpuCaps.value.f16) ? 'ready-f16' : 'ready-f32'
})

const gpuBannerClass = computed(() => {
  switch (gpuStatusCode.value) {
    case 'ready-f16':
      return 'readyF16'
    case 'ready-f32':
      return 'readyF32'
    case 'hw-disabled':
    case 'unavailable':
      return 'unavailable'
    default:
      return ''
  }
})

const gpuBannerIcon = computed(() => {
  if (gpuStatusCode.value === 'ready-f16' || gpuStatusCode.value === 'ready-f32') {
    return ['fas', 'circle-check']
  }
  if (gpuStatusCode.value === 'checking') {
    return ['fas', 'microchip']
  }
  return ['fas', 'triangle-exclamation']
})

const gpuStatusMessage = computed(() => {
  if (disableHardwareAcceleration.value || gpuCaps.value?.hwAccelDisabled) {
    return t('Settings.Framegen.GPU Disabled HW Accel')
  }
  if (!gpuCaps.value) {
    return t('Settings.Framegen.GPU Status Checking')
  }
  const gpuLabel = gpuCaps.value.gpuName || gpuCaps.value.adapterName || 'WebGPU'
  if (gpuCaps.value.available) {
    return (gpuCaps.value.hasF16 ?? gpuCaps.value.f16)
      ? t('Settings.Framegen.GPU Ready F16', { gpu: gpuLabel })
      : t('Settings.Framegen.GPU Ready F32', { gpu: gpuLabel })
  }
  return t('Settings.Framegen.GPU Unavailable', {
    reason: gpuCaps.value.reason || 'WebGPU'
  })
})

const isModelBusy = computed(() => {
  if (isModelActionPending.value || modelStatus.value?.downloading) { return true }
  const phase = modelProgress.value?.phase
  return phase === 'downloading' || phase === 'verifying' || phase === 'extracting'
})

const modelProgressPercent = computed(() => {
  const raw = Number(modelProgress.value?.percent ?? 0)
  return Math.max(0, Math.min(100, Math.round(raw)))
})

const modelProgressPercentText = computed(() => `${modelProgressPercent.value}%`)

const modelProgressLabel = computed(() => {
  switch (modelProgress.value?.phase) {
    case 'verifying':
      return t('Settings.Framegen.Verifying')
    case 'extracting':
      return t('Settings.Framegen.Extracting')
    case 'downloading':
    default:
      return t('Settings.Framegen.Downloading')
  }
})

const modelStatusLabel = computed(() => {
  if (!modelStatus.value) {
    return t('Settings.Framegen.Status Checking')
  }
  if (modelStatus.value.installed) {
    if (modelStatus.value.version) {
      return t('Settings.Framegen.Status Installed Version', { version: modelStatus.value.version })
    }
    return t('Settings.Framegen.Status Installed')
  }
  return t('Settings.Framegen.Status Not Installed')
})

const formattedModelSize = computed(() => {
  const bytes = Number(modelStatus.value?.totalBytes ?? 0)
  if (!Number.isFinite(bytes) || bytes <= 0) { return '0 MB' }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
})

async function refreshGpuCapabilities() {
  try {
    gpuCaps.value = await probeFramegenGpuCapabilities({
      disableHardwareAcceleration: disableHardwareAcceleration.value
    })
  } catch (err) {
    gpuCaps.value = {
      available: false,
      hasF16: false,
      hwAccelDisabled: disableHardwareAcceleration.value,
      reason: err?.message || String(err)
    }
  }
}

async function refreshModelStatus() {
  if (!USING_ELECTRON || typeof window.ftElectron?.framegenModelStatus !== 'function') { return }
  try {
    modelStatus.value = await window.ftElectron.framegenModelStatus()
  } catch (err) {
    console.warn('Failed to fetch Framegen model status:', err)
  }
}

async function handleCheckFramegenUpdate() {
  if (!USING_ELECTRON || typeof window.ftElectron?.framegenModelCheckUpdate !== 'function' || isCheckingUpdate.value) {
    return
  }

  isCheckingUpdate.value = true
  updateInfo.value = null
  try {
    const result = await window.ftElectron.framegenModelCheckUpdate({ force: true })
    if (!result?.ok) {
      showToast(t('Settings.Framegen.Check Update Failed', {
        error: result?.error || 'Unknown error'
      }))
      return
    }

    updateInfo.value = result
    if (!result.compatible) {
      showToast(t('Settings.Model Manager.Unsupported Release', { version: result.latestVersion }))
    } else if (result.updateAvailable) {
      showToast(t('Settings.Framegen.Update Available', { version: result.latestVersion }))
    } else {
      const version = result.currentVersion || result.latestVersion || ''
      showToast(t('Settings.Framegen.Up To Date', { version }))
    }
  } catch (err) {
    showToast(t('Settings.Framegen.Check Update Failed', {
      error: err?.message || String(err)
    }))
  } finally {
    isCheckingUpdate.value = false
  }
}

async function runFramegenDownload(options = {}) {
  if (!USING_ELECTRON || typeof window.ftElectron?.framegenModelDownload !== 'function' || isModelBusy.value) {
    return
  }

  isModelActionPending.value = true
  modelProgress.value = { phase: 'downloading', percent: 0, receivedBytes: 0, totalBytes: 0, message: '' }

  try {
    const result = await window.ftElectron.framegenModelDownload(options)
    if (result?.ok) {
      await resetFramegenEngine()
      updateInfo.value = null
      if (result.status) {
        modelStatus.value = result.status
      } else {
        await refreshModelStatus()
      }
      showToast(t('Settings.Framegen.Download Success'))
    } else {
      showToast(t('Settings.Framegen.Download Failed', {
        error: result?.error || 'Unknown error'
      }))
    }
  } catch (err) {
    showToast(t('Settings.Framegen.Download Failed', {
      error: err?.message || String(err)
    }))
  } finally {
    isModelActionPending.value = false
    modelProgress.value = null
  }
}

function handleDownloadFramegenModel() {
  const mirrorUrl = framegenModelMirrorUrl.value.trim()
  runFramegenDownload(mirrorUrl ? { url: mirrorUrl } : {})
}

function handleUpdateFramegenModel() {
  if (!updateInfo.value) { return }
  runFramegenDownload({
    url: updateInfo.value.downloadUrl,
    sha256: updateInfo.value.sha256,
    version: updateInfo.value.latestVersion,
    assetName: updateInfo.value.assetName
  })
}

/** @param {'auto' | 'folder'} mode */
async function handleImportFramegenModel(mode) {
  if (!USING_ELECTRON || typeof window.ftElectron?.framegenModelImport !== 'function' || isModelBusy.value) {
    return
  }

  isModelActionPending.value = true
  try {
    const result = await window.ftElectron.framegenModelImport({ mode })
    if (result?.canceled) { return }
    if (result?.ok) {
      await resetFramegenEngine()
      updateInfo.value = null
      if (result.status) {
        modelStatus.value = result.status
      } else {
        await refreshModelStatus()
      }
      showToast(t('Settings.Framegen.Import Success'))
    } else {
      showToast(t('Settings.Framegen.Import Failed', {
        error: result?.error || 'Unknown error'
      }))
    }
  } catch (err) {
    showToast(t('Settings.Framegen.Import Failed', {
      error: err?.message || String(err)
    }))
  } finally {
    isModelActionPending.value = false
    modelProgress.value = null
  }
}

async function handleDeleteFramegenModel() {
  if (!USING_ELECTRON || typeof window.ftElectron?.framegenModelDelete !== 'function' || isModelBusy.value) {
    return
  }

  isModelActionPending.value = true
  try {
    const result = await window.ftElectron.framegenModelDelete()
    if (result?.ok) {
      await resetFramegenEngine()
      updateInfo.value = null
      if (result.status) {
        modelStatus.value = result.status
      } else {
        await refreshModelStatus()
      }
      showToast(t('Settings.Framegen.Delete Success'))
    }
  } catch (err) {
    console.error('Failed to delete Framegen engine:', err)
  } finally {
    isModelActionPending.value = false
  }
}

onMounted(() => {
  refreshGpuCapabilities()
  refreshModelStatus()
  if (USING_ELECTRON && typeof window.ftElectron?.onFramegenModelProgress === 'function') {
    unsubscribeModelProgress = window.ftElectron.onFramegenModelProgress((payload) => {
      if (!payload) { return }
      modelProgress.value = payload
      if (payload.phase === 'done' || payload.phase === 'error') {
        modelProgress.value = null
        refreshModelStatus()
      }
    })
  }
})

onBeforeUnmount(() => {
  if (typeof unsubscribeModelProgress === 'function') {
    unsubscribeModelProgress()
    unsubscribeModelProgress = null
  }
})

watch(disableHardwareAcceleration, () => {
  refreshGpuCapabilities()
})

/** @param {boolean} value */
function handleUpdateFramegenEnabled(value) {
  store.dispatch('updateFramegenEnabled', value)
}

/** @param {boolean} value */
function handleUpdateFramegenAutoStart(value) {
  store.dispatch('updateFramegenAutoStart', value)
}

/** @param {string} value */
function handleUpdateFramegenTargetRate(value) {
  store.dispatch('updateFramegenTargetRate', value)
}

/** @param {string} value */
function handleUpdateFramegenQuality(value) {
  store.dispatch('updateFramegenQuality', value)
}

/** @param {boolean} value */
function handleUpdateFramegenAnimeMode(value) {
  store.dispatch('updateFramegenAnimeMode', value)
}

/** @param {boolean} value */
function handleUpdateFramegenSubtitleProtection(value) {
  store.dispatch('updateFramegenSubtitleProtection', value)
}

/** @param {boolean} value */
function handleUpdateFramegenUpscale(value) {
  store.dispatch('updateFramegenUpscale', value)
}

/** @param {string} value */
function handleUpdateFramegenPictureMode(value) {
  store.dispatch('updateFramegenPictureMode', value)
}

/** @param {number} value */
function handleUpdateFramegenSharpness(value) {
  store.dispatch('updateFramegenSharpness', Math.round(Number(value) || 0))
}

/** @param {boolean} value */
function handleUpdateFramegenHdr(value) {
  store.dispatch('updateFramegenHdr', value)
}

/** @param {boolean} value */
function handleUpdateFramegenCompareSplit(value) {
  store.dispatch('updateFramegenCompareSplit', value)
}

/** @param {boolean} value */
function handleUpdateFramegenShowHud(value) {
  store.dispatch('updateFramegenShowHud', value)
}

/** @param {string} value */
function handleUpdateFramegenMirrorUrl(value) {
  const trimmed = String(value ?? '').trim()
  store.dispatch('updateFramegenModelMirrorUrl', trimmed)
  if (trimmed !== value) {
    framegenMirrorUrlInputRef.value?.setText(trimmed)
  }
}
</script>

<style scoped src="./FramegenSettings.css" />
