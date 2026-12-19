<template>
  <FtSettingsSection
    :title="t('Settings.SponsorBlock Settings.SponsorBlock Settings')"
  >
    <p class="center">
      {{ t('Settings.SponsorBlock Settings.BilibiliSponsorBlock Description') }}
    </p>
    <FtFlexBox class="settingsFlexStart500px">
      <FtToggleSwitch
        :label="t('Settings.SponsorBlock Settings.Enable SponsorBlock')"
        :default-value="useSponsorBlock"
        @change="handleUpdateSponsorBlock"
      />
    </FtFlexBox>

    <template v-if="useSponsorBlock">
      <FtFlexBox class="urlRow">
        <FtInput
          ref="sponsorBlockUrlInput"
          class="urlInput"
          :placeholder="t('Settings.SponsorBlock Settings[\'SponsorBlock API Url (Default is https://bsb.prts.cc)\']')"
          :show-action-button="false"
          :show-label="true"
          :value="sponsorBlockUrl"
          @blur="handleUpdateSponsorBlockUrl"
        />
        <FtButton
          class="urlResetButton"
          :label="t('Settings.SponsorBlock Settings.Reset API Url')"
          :icon="['fas', 'rotate-left']"
          text-color="var(--primary-text-color)"
          background-color="var(--secondary-card-bg-color)"
          @click="handleResetSponsorBlockUrl"
        />
      </FtFlexBox>
      <div
        class="mirrorNodesBar"
        data-bsb-mirror-nodes="true"
        :data-bsb-mirror-count="mirrorNodesStatus.count"
      >
        <p class="mirrorNodesMeta">
          <span>
            {{ t('Settings.SponsorBlock Settings.Mirror Nodes.Status', { count: mirrorNodesStatus.count }) }}
          </span>
          <span>
            • {{ mirrorNodesSyncedLabel }}
          </span>
        </p>
        <FtButton
          class="mirrorRefreshButton"
          :label="isRefreshingMirrors ? t('Settings.SponsorBlock Settings.Mirror Nodes.Refreshing') : t('Settings.SponsorBlock Settings.Mirror Nodes.Refresh')"
          :icon="['fas', 'sync']"
          text-color="var(--primary-text-color)"
          background-color="var(--secondary-card-bg-color)"
          :disabled="isRefreshingMirrors"
          @click="handleRefreshBsbMirrors"
        />
      </div>
      <FtFlexBox>
        <FtSelect
          :placeholder="t('Settings.SponsorBlock Settings.Video Label Mode.Label')"
          :value="sponsorBlockVideoLabelMode"
          :select-names="videoLabelModeNames"
          :select-values="VIDEO_LABEL_MODE_VALUES"
          :icon="['fas', 'tag']"
          @change="handleUpdateVideoLabelMode"
        />
      </FtFlexBox>
    </template>

    <div
      class="subSection"
      :data-settings-search-context="t('Settings.SponsorBlock Settings.Danmaku FlashDrop.Section Title')"
    >
      <h4 class="subSectionTitle">
        {{ t('Settings.SponsorBlock Settings.Danmaku FlashDrop.Section Title') }}
      </h4>
      <FtFlexBox class="settingsFlexStart500px">
        <FtToggleSwitch
          :label="t('Settings.SponsorBlock Settings.Danmaku FlashDrop.Enable')"
          :default-value="useDanmakuFlashDrop"
          @change="handleUpdateUseDanmakuFlashDrop"
        />
        <FtToggleSwitch
          :label="t('Settings.SponsorBlock Settings.Hide Comment Goods Links')"
          :default-value="hideCommentGoodsLinks"
          @change="handleUpdateHideCommentGoodsLinks"
        />
      </FtFlexBox>
      <FtFlexBox v-if="useDanmakuFlashDrop">
        <FtSelect
          :placeholder="t('Settings.SponsorBlock Settings.Danmaku FlashDrop.Mode')"
          :value="danmakuFlashDropMode"
          :select-names="flashDropModeNames"
          :select-values="FLASHDROP_MODE_VALUES"
          :icon="['fas', 'bolt']"
          @change="handleUpdateDanmakuFlashDropMode"
        />
      </FtFlexBox>
    </div>

    <div
      class="subSection"
      :data-settings-search-context="t('Settings.SponsorBlock Settings.Uploader Intro Rules.Section Title')"
    >
      <h4 class="subSectionTitle">
        {{ t('Settings.SponsorBlock Settings.Uploader Intro Rules.Section Title') }}
      </h4>
      <FtFlexBox class="introRuleAddRow">
        <FtInput
          ref="introMidInput"
          class="introRuleInput"
          :placeholder="t('Settings.SponsorBlock Settings.Uploader Intro Rules.Mid Placeholder')"
          :show-action-button="false"
          :show-label="true"
          :value="newIntroMid"
          @input="handleNewIntroMidInput"
        />
        <FtInput
          ref="introSecondsInput"
          class="introRuleSecondsInput"
          input-type="number"
          :placeholder="t('Settings.SponsorBlock Settings.Uploader Intro Rules.Seconds Placeholder')"
          :show-action-button="false"
          :show-label="true"
          :value="newIntroSeconds"
          @input="handleNewIntroSecondsInput"
        />
        <FtButton
          class="introRuleAddButton"
          :label="t('Settings.SponsorBlock Settings.Uploader Intro Rules.Add Rule')"
          :icon="['fas', 'plus']"
          @click="handleAddUploaderIntroRule"
        />
      </FtFlexBox>
      <p
        v-if="uploaderIntroRules.length === 0"
        class="mutedHint"
      >
        {{ t('Settings.SponsorBlock Settings.Uploader Intro Rules.Empty') }}
      </p>
      <div
        v-else
        class="introRuleList"
      >
        <div
          v-for="rule in uploaderIntroRules"
          :key="rule.mid"
          class="introRuleItem"
        >
          <span class="introRuleSummary">
            {{ t('Settings.SponsorBlock Settings.Uploader Intro Rules.Rule Summary', { mid: rule.mid, seconds: rule.seconds }) }}
          </span>
          <div class="introRuleActions">
            <FtToggleSwitch
              :label="t('Settings.SponsorBlock Settings.Uploader Intro Rules.Enable Rule')"
              :compact="true"
              :default-value="rule.enabled"
              @change="(enabled) => handleToggleUploaderIntroRule(rule.mid, enabled)"
            />
            <FtButton
              :label="t('Settings.SponsorBlock Settings.Uploader Intro Rules.Remove Rule')"
              :icon="['fas', 'trash']"
              text-color="var(--primary-text-color)"
              background-color="var(--secondary-card-bg-color)"
              @click="handleRemoveUploaderIntroRule(rule.mid)"
            />
          </div>
        </div>
      </div>
    </div>

    <div
      class="subSection ssnSection"
      :data-settings-search-context="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Section Title')"
    >
      <h4 class="subSectionTitle">
        <FontAwesomeIcon
          :icon="['fas', 'microchip']"
          aria-hidden="true"
        />
        {{ t('Settings.SponsorBlock Settings.SponsorSkipperNet.Section Title') }}
      </h4>
      <p class="mutedHint">
        {{ t('Settings.SponsorBlock Settings.SponsorSkipperNet.Description') }}
      </p>
      <FtFlexBox class="settingsFlexStart500px">
        <FtToggleSwitch
          :label="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Enable')"
          :default-value="useSponsorSkipperNet"
          @change="handleUpdateUseSponsorSkipperNet"
        />
        <FtToggleSwitch
          v-if="useSponsorSkipperNet"
          :label="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Fallback Only')"
          :default-value="sponsorSkipperNetFallbackOnly"
          @change="handleUpdateSponsorSkipperNetFallbackOnly"
        />
      </FtFlexBox>

      <template v-if="useSponsorSkipperNet">
        <FtFlexBox>
          <FtSelect
            :placeholder="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Compute Backend')"
            :value="sponsorSkipperNetBackend"
            :select-names="ssnBackendNames"
            :select-values="SSN_BACKEND_VALUES"
            :icon="['fas', 'microchip']"
            @change="handleUpdateSponsorSkipperNetBackend"
          />
          <FtSelect
            :placeholder="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Scan Throttle')"
            :value="sponsorSkipperNetThrottleMode"
            :select-names="ssnThrottleNames"
            :select-values="SSN_THROTTLE_VALUES"
            :icon="['fas', 'gauge']"
            @change="handleUpdateSponsorSkipperNetThrottleMode"
          />
        </FtFlexBox>
        <FtFlexBox>
          <FtSlider
            :label="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Sponsor Threshold')"
            :default-value="sponsorSkipperNetSponsorThreshold"
            :min-value="0.5"
            :max-value="0.98"
            :step="0.01"
            @change="handleUpdateSponsorThreshold"
          />
          <FtSlider
            :label="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Other Threshold')"
            :default-value="sponsorSkipperNetOtherThreshold"
            :min-value="0.5"
            :max-value="0.98"
            :step="0.01"
            @change="handleUpdateOtherThreshold"
          />
        </FtFlexBox>

        <div
          class="modelManagerCard"
          data-ssn-model-manager="true"
        >
          <div class="modelManagerHeader">
            <span class="modelManagerTitle">
              {{ t('Settings.SponsorBlock Settings.SponsorSkipperNet.Model Manager') }}
            </span>
            <span
              class="modelStatusBadge"
              :class="{
                installed: modelStatus?.installed,
                notInstalled: modelStatus && !modelStatus.installed
              }"
              :data-ssn-model-installed="String(Boolean(modelStatus?.installed))"
            >
              {{ modelStatusLabel }}
            </span>
          </div>
          <p
            v-if="modelStatus?.installed"
            class="modelMeta"
          >
            <span v-if="modelStatus.version">
              {{ t('Settings.SponsorBlock Settings.SponsorSkipperNet.Version Info', { version: modelStatus.version }) }} •
            </span>
            <span>
              {{ t('Settings.SponsorBlock Settings.SponsorSkipperNet.Model Size Info', { size: formattedModelSize }) }}
            </span>
            <span v-if="modelStatus.source">
              • {{ t('Settings.SponsorBlock Settings.SponsorSkipperNet.Model Source Info', { source: modelStatus.source }) }}
            </span>
          </p>
          <div
            v-if="ssnUpdateInfo?.updateAvailable && ssnUpdateInfo?.compatible !== false"
            class="modelUpdateBanner"
            data-ssn-update-available="true"
          >
            <span>
              {{ t('Settings.SponsorBlock Settings.SponsorSkipperNet.Update Available', { version: ssnUpdateInfo.latestVersion }) }}
            </span>
            <FtButton
              :label="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Update To Version', { version: ssnUpdateInfo.latestVersion })"
              :icon="['fas', 'download']"
              :disabled="isModelBusy"
              @click="handleUpdateSsnModel"
            />
          </div>
          <div
            v-if="isModelBusy"
            class="modelProgressWrapper"
          >
            <div class="modelProgressHeader">
              <span>{{ modelProgressLabel }}</span>
              <span>{{ modelProgressPercentText }}</span>
            </div>
            <div class="modelProgressTrack">
              <div
                class="modelProgressFill"
                :style="{ inlineSize: `${modelProgressPercent}%` }"
              />
            </div>
          </div>
          <template v-if="USING_ELECTRON">
            <FtFlexBox>
              <FtInput
                ref="ssnMirrorUrlInput"
                class="mirrorUrlInput"
                :placeholder="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Custom Mirror Placeholder')"
                :show-action-button="false"
                :show-label="true"
                :value="sponsorSkipperNetModelMirrorUrl"
                @blur="handleUpdateSponsorSkipperNetMirrorUrl"
              />
            </FtFlexBox>
            <div class="modelActionsRow">
              <FtButton
                :label="isModelBusy ? modelProgressLabel : t('Settings.SponsorBlock Settings.SponsorSkipperNet.Download Model')"
                :icon="['fas', 'download']"
                :disabled="isModelBusy"
                @click="handleDownloadSsnModel"
              />
              <FtButton
                :label="isCheckingSsnUpdate ? t('Settings.SponsorBlock Settings.SponsorSkipperNet.Checking Updates') : t('Settings.SponsorBlock Settings.SponsorSkipperNet.Check Updates')"
                :icon="['fas', 'sync']"
                text-color="var(--primary-text-color)"
                background-color="var(--card-bg-color)"
                :disabled="isModelBusy || isCheckingSsnUpdate"
                @click="handleCheckSsnUpdate"
              />
              <FtButton
                :label="t('Settings.Model Manager.Import Files')"
                text-color="var(--primary-text-color)"
                background-color="var(--secondary-card-bg-color)"
                :disabled="isModelBusy"
                @click="handleImportSsnModel('auto')"
              />
              <FtButton
                :label="t('Settings.Model Manager.Import Folder')"
                :icon="['fas', 'folder-open']"
                text-color="var(--primary-text-color)"
                background-color="var(--secondary-card-bg-color)"
                :disabled="isModelBusy"
                @click="handleImportSsnModel('folder')"
              />
              <FtButton
                v-if="modelStatus?.installed && modelStatus?.source !== 'bundled'"
                :label="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Delete Model')"
                :icon="['fas', 'trash']"
                text-color="var(--primary-text-color)"
                background-color="var(--secondary-card-bg-color)"
                :disabled="isModelBusy"
                @click="handleDeleteSsnModel"
              />
              <FtButton
                :label="t('Settings.SponsorBlock Settings.SponsorSkipperNet.Clear Scan Cache')"
                :icon="['fas', 'rotate-left']"
                text-color="var(--primary-text-color)"
                background-color="var(--secondary-card-bg-color)"
                @click="handleClearSsnCache"
              />
            </div>
          </template>
          <p
            v-else
            class="mutedHint"
          >
            {{ t('Settings.SponsorBlock Settings.SponsorSkipperNet.Electron Only') }}
          </p>
        </div>
      </template>
    </div>

    <template v-if="showCategoryAndPlaybackSettings">
      <div
        class="subSection"
        :data-settings-search-context="t('Settings.SponsorBlock Settings.Categories Title')"
      >
        <h4 class="subSectionTitle">
          {{ t('Settings.SponsorBlock Settings.Categories Title') }}
        </h4>
        <FtFlexBox class="settingsFlexStart500px">
          <FtToggleSwitch
            :label="t('Settings.SponsorBlock Settings.Notify when sponsor segment is skipped')"
            :default-value="sponsorBlockShowSkippedToast"
            @change="handleUpdateSponsorBlockShowSkippedToast"
          />
          <FtToggleSwitch
            :label="t('Settings.SponsorBlock Settings.Skip On Seek')"
            :default-value="sponsorBlockSkipOnSeek"
            @change="handleUpdateSponsorBlockSkipOnSeek"
          />
        </FtFlexBox>
        <FtFlexBox>
          <FtSlider
            :label="t('Settings.SponsorBlock Settings.Fast Forward Speed')"
            :default-value="sponsorBlockFastForwardSpeed"
            :min-value="1.5"
            :max-value="16"
            :step="0.5"
            value-extension="x"
            @change="handleUpdateFastForwardSpeed"
          />
        </FtFlexBox>
        <FtFlexBox>
          <FtInputTags
            :disabled="sponsorBlockExcludedChannelsDisabled"
            :disabled-msg="t('Settings.SponsorBlock Settings.Excluded Channels.Disabled Message')"
            :label="t('Settings.SponsorBlock Settings.Excluded Channels.Excluded Channels')"
            :tag-name-placeholder="t('Settings.Distraction Free Settings.Hide Channels Placeholder')"
            :tag-list="sponsorBlockExcludedChannels"
            :tooltip="t('Settings.SponsorBlock Settings.Excluded Channels.Tooltip')"
            :validate-tag-name="checkBilibiliChannelId"
            :find-tag-info="findChannelTagInfo"
            :are-channel-tags="true"
            :show-tags="sponsorBlockShowExcludedChannels"
            @invalid-name="handleInvalidChannel"
            @error-find-tag-info="handleChannelAPIError"
            @change="handleSponsorBlockExcludedChannels"
            @already-exists="handleChannelsExists"
            @toggle-show-tags="handleSponsorBlockShowExcludedChannels"
          />
        </FtFlexBox>
        <FtFlexBox>
          <FtSponsorBlockCategory
            v-for="category in CATEGORIES"
            :key="category"
            :category-name="category"
          />
        </FtFlexBox>
      </div>
    </template>
  </FtSettingsSection>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsSection from './FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from './FtToggleSwitch/FtToggleSwitch.vue'
import FtInput from './FtInput/FtInput.vue'
import FtSelect from './FtSelect/FtSelect.vue'
import FtSlider from './FtSlider/FtSlider.vue'
import FtButton from './FtButton/FtButton.vue'
import FtFlexBox from './ft-flex-box/ft-flex-box.vue'
import FtSponsorBlockCategory from './FtSponsorBlockCategory/FtSponsorBlockCategory.vue'
import FtInputTags from './FtInputTags/FtInputTags.vue'

import store from '../store/index'

import { showToast } from '../helpers/utils'
import { checkBilibiliChannelId, findChannelTagInfo } from '../helpers/channels.js'
import {
  DEFAULT_BSB_URL,
  getBsbRouterNodesStatus,
  ensureBsbMirrors
} from '../helpers/sponsorblock.js'
import { parseUploaderIntroRules } from '../helpers/danmakuFlashDrop.js'
import {
  clearSponsorSkipperCache,
  resetSponsorSkipperWorker
} from '../helpers/sponsorskippernet/index.js'

const { t } = useI18n()

const USING_ELECTRON = Boolean(process.env.IS_ELECTRON)
const DEFAULT_SPONSORBLOCK_URL = DEFAULT_BSB_URL || 'https://bsb.prts.cc'

const CATEGORIES = [
  'sponsor',
  'self-promotion',
  'interaction',
  'intro',
  'outro',
  'recap',
  'music offtopic',
  'filler',
  'poi_highlight',
  'padding',
  'jumpscare',
  'exclusive_access',
  'aigc'
]

const VIDEO_LABEL_MODE_VALUES = ['disabled', 'overlay', 'blur']
const FLASHDROP_MODE_VALUES = ['promptToSkip', 'autoSkip', 'showInSeekBar']
const SSN_BACKEND_VALUES = ['auto', 'webgpu', 'wasm']
const SSN_THROTTLE_VALUES = ['quiet', 'balanced', 'fast']

const sponsorBlockExcludedChannelsDisabled = ref(false)
const newIntroMid = ref('')
const newIntroSeconds = ref('')

const sponsorBlockUrlInputRef = useTemplateRef('sponsorBlockUrlInput')
const introMidInputRef = useTemplateRef('introMidInput')
const introSecondsInputRef = useTemplateRef('introSecondsInput')
const ssnMirrorUrlInputRef = useTemplateRef('ssnMirrorUrlInput')

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorBlock = computed(() => store.getters.getUseSponsorBlock)

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorSkipperNet = computed(() => Boolean(store.getters.getUseSponsorSkipperNet))

const showCategoryAndPlaybackSettings = computed(() => {
  return useSponsorBlock.value || useSponsorSkipperNet.value
})

/** @type {import('vue').ComputedRef<string>} */
const sponsorBlockUrl = computed(() => store.getters.getSponsorBlockUrl || DEFAULT_SPONSORBLOCK_URL)

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockShowSkippedToast = computed(() => store.getters.getSponsorBlockShowSkippedToast)

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockSkipOnSeek = computed(() => Boolean(store.getters.getSponsorBlockSkipOnSeek))

/** @type {import('vue').ComputedRef<number>} */
const sponsorBlockFastForwardSpeed = computed(() => Number(store.getters.getSponsorBlockFastForwardSpeed ?? 4))

/** @type {import('vue').ComputedRef<string>} */
const sponsorBlockVideoLabelMode = computed(() => store.getters.getSponsorBlockVideoLabelMode || 'overlay')

/** @type {import('vue').ComputedRef<boolean>} */
const useDanmakuFlashDrop = computed(() => store.getters.getUseDanmakuFlashDrop ?? true)

/** @type {import('vue').ComputedRef<string>} */
const danmakuFlashDropMode = computed(() => store.getters.getDanmakuFlashDropMode || 'promptToSkip')

/** @type {import('vue').ComputedRef<boolean>} */
const hideCommentGoodsLinks = computed(() => Boolean(store.getters.getHideCommentGoodsLinks))

/** @type {import('vue').ComputedRef<Array<{ mid: string, name: string, seconds: number, enabled: boolean }>>} */
const uploaderIntroRules = computed(() => parseUploaderIntroRules(store.getters.getUploaderIntroSkipRules || '[]'))

/** @type {import('vue').ComputedRef<any[]>} */
const sponsorBlockExcludedChannels = computed(() => JSON.parse(store.getters.getSponsorBlockExcludedChannels))

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockShowExcludedChannels = computed(() => store.getters.getSponsorBlockShowExcludedChannels)

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorSkipperNetFallbackOnly = computed(() => Boolean(store.getters.getSponsorSkipperNetFallbackOnly))

/** @type {import('vue').ComputedRef<string>} */
const sponsorSkipperNetBackend = computed(() => store.getters.getSponsorSkipperNetBackend || 'auto')

/** @type {import('vue').ComputedRef<string>} */
const sponsorSkipperNetThrottleMode = computed(() => store.getters.getSponsorSkipperNetThrottleMode || 'quiet')

/** @type {import('vue').ComputedRef<number>} */
const sponsorSkipperNetSponsorThreshold = computed(() => Number(store.getters.getSponsorSkipperNetSponsorThreshold ?? 0.85))

/** @type {import('vue').ComputedRef<number>} */
const sponsorSkipperNetOtherThreshold = computed(() => Number(store.getters.getSponsorSkipperNetOtherThreshold ?? 0.65))

/** @type {import('vue').ComputedRef<string>} */
const sponsorSkipperNetModelMirrorUrl = computed(() => store.getters.getSponsorSkipperNetModelMirrorUrl || '')

const videoLabelModeNames = computed(() => [
  t('Settings.SponsorBlock Settings.Video Label Mode.Disabled'),
  t('Settings.SponsorBlock Settings.Video Label Mode.Overlay'),
  t('Settings.SponsorBlock Settings.Video Label Mode.Blur')
])

const flashDropModeNames = computed(() => [
  t('Settings.SponsorBlock Settings.Skip Options.Prompt To Skip'),
  t('Settings.SponsorBlock Settings.Skip Options.Auto Skip'),
  t('Settings.SponsorBlock Settings.Skip Options.Show In Seek Bar')
])

const ssnBackendNames = computed(() => [
  t('Settings.SponsorBlock Settings.SponsorSkipperNet.Backend Auto'),
  t('Settings.SponsorBlock Settings.SponsorSkipperNet.Backend WebGPU'),
  t('Settings.SponsorBlock Settings.SponsorSkipperNet.Backend WASM')
])

const ssnThrottleNames = computed(() => [
  t('Settings.SponsorBlock Settings.SponsorSkipperNet.Throttle Quiet'),
  t('Settings.SponsorBlock Settings.SponsorSkipperNet.Throttle Balanced'),
  t('Settings.SponsorBlock Settings.SponsorSkipperNet.Throttle Fast')
])

// #region SponsorSkipperNet Model Manager

const modelStatus = ref(null)
const modelProgress = ref(null)
const ssnUpdateInfo = ref(null)
const isModelActionPending = ref(false)
const isCheckingSsnUpdate = ref(false)
const isRefreshingMirrors = ref(false)
const mirrorNodesStatus = ref({
  primaryUrl: DEFAULT_SPONSORBLOCK_URL,
  activeNodes: [],
  syncedAt: null,
  count: 0,
  source: 'builtin'
})

const mirrorNodesSyncedLabel = computed(() => {
  const syncedAt = mirrorNodesStatus.value?.syncedAt
  if (!syncedAt) {
    return t('Settings.SponsorBlock Settings.Mirror Nodes.Never Synced')
  }
  const date = new Date(syncedAt)
  const formatted = Number.isNaN(date.getTime()) ? String(syncedAt) : date.toLocaleString()
  return t('Settings.SponsorBlock Settings.Mirror Nodes.Last Synced', { time: formatted })
})

function refreshMirrorNodesStatus() {
  try {
    const status = getBsbRouterNodesStatus()
    if (status) {
      mirrorNodesStatus.value = status
    }
  } catch (err) {
    console.warn('Failed to read BSB mirror node status:', err)
  }
}

async function handleRefreshBsbMirrors() {
  if (isRefreshingMirrors.value) { return }
  isRefreshingMirrors.value = true
  try {
    const result = await ensureBsbMirrors(true)
    refreshMirrorNodesStatus()
    if (result?.ok) {
      showToast(t('Settings.SponsorBlock Settings.Mirror Nodes.Refresh Success', {
        count: result.count ?? mirrorNodesStatus.value.count
      }))
    } else {
      showToast(t('Settings.SponsorBlock Settings.Mirror Nodes.Refresh Failed', {
        error: result?.error || 'Unknown error'
      }))
    }
  } catch (err) {
    showToast(t('Settings.SponsorBlock Settings.Mirror Nodes.Refresh Failed', {
      error: err?.message || String(err)
    }))
  } finally {
    isRefreshingMirrors.value = false
  }
}
/** @type {(() => void) | null} */
let unsubscribeModelProgress = null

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
      return t('Settings.SponsorBlock Settings.SponsorSkipperNet.Verifying')
    case 'extracting':
      return t('Settings.SponsorBlock Settings.SponsorSkipperNet.Extracting')
    case 'downloading':
    default:
      return t('Settings.SponsorBlock Settings.SponsorSkipperNet.Downloading')
  }
})

const modelStatusLabel = computed(() => {
  if (!modelStatus.value) {
    return t('Settings.SponsorBlock Settings.SponsorSkipperNet.Status Checking')
  }
  return modelStatus.value.installed
    ? t('Settings.SponsorBlock Settings.SponsorSkipperNet.Status Installed')
    : t('Settings.SponsorBlock Settings.SponsorSkipperNet.Status Not Installed')
})

const formattedModelSize = computed(() => {
  const bytes = Number(modelStatus.value?.totalBytes ?? 0)
  if (!Number.isFinite(bytes) || bytes <= 0) { return '0 MB' }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
})

async function refreshModelStatus() {
  if (!USING_ELECTRON || typeof window.ftElectron?.ssnModelStatus !== 'function') { return }
  try {
    modelStatus.value = await window.ftElectron.ssnModelStatus()
  } catch (err) {
    console.warn('Failed to fetch SponsorSkipperNet model status:', err)
  }
}

async function handleCheckSsnUpdate() {
  if (!USING_ELECTRON || typeof window.ftElectron?.ssnModelCheckUpdate !== 'function' || isCheckingSsnUpdate.value) {
    return
  }

  isCheckingSsnUpdate.value = true
  ssnUpdateInfo.value = null
  try {
    const result = await window.ftElectron.ssnModelCheckUpdate({ force: true })
    if (!result?.ok) {
      showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Check Update Failed', {
        error: result?.error || 'Unknown error'
      }))
      return
    }

    ssnUpdateInfo.value = result
    if (!result.compatible) {
      showToast(t('Settings.Model Manager.Unsupported Release', { version: result.latestVersion }))
    } else if (result.updateAvailable) {
      showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Update Available', {
        version: result.latestVersion
      }))
    } else {
      const version = result.currentVersion || result.latestVersion || ''
      showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Up To Date', { version }))
    }
  } catch (err) {
    showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Check Update Failed', {
      error: err?.message || String(err)
    }))
  } finally {
    isCheckingSsnUpdate.value = false
  }
}

async function runSsnModelDownload(options = {}) {
  if (!USING_ELECTRON || typeof window.ftElectron?.ssnModelDownload !== 'function' || isModelBusy.value) {
    return
  }

  isModelActionPending.value = true
  modelProgress.value = { phase: 'downloading', percent: 0, receivedBytes: 0, totalBytes: 0, message: '' }

  try {
    const result = await window.ftElectron.ssnModelDownload(options)
    if (result?.ok) {
      resetSponsorSkipperWorker()
      ssnUpdateInfo.value = null
      if (result.status) {
        modelStatus.value = result.status
      } else {
        await refreshModelStatus()
      }
      showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Download Success'))
    } else {
      showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Download Failed', {
        error: result?.error || 'Unknown error'
      }))
    }
  } catch (err) {
    showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Download Failed', {
      error: err?.message || String(err)
    }))
  } finally {
    isModelActionPending.value = false
    modelProgress.value = null
  }
}

function handleDownloadSsnModel() {
  const mirrorUrl = sponsorSkipperNetModelMirrorUrl.value.trim()
  runSsnModelDownload(mirrorUrl ? { url: mirrorUrl } : {})
}

function handleUpdateSsnModel() {
  if (!ssnUpdateInfo.value) { return }
  runSsnModelDownload({
    url: ssnUpdateInfo.value.downloadUrl,
    sha256: ssnUpdateInfo.value.sha256,
    version: ssnUpdateInfo.value.latestVersion,
    assetName: ssnUpdateInfo.value.assetName
  })
}

/** @param {'auto' | 'folder'} mode */
async function handleImportSsnModel(mode) {
  if (!USING_ELECTRON || typeof window.ftElectron?.ssnModelImport !== 'function' || isModelBusy.value) {
    return
  }

  isModelActionPending.value = true
  try {
    const result = await window.ftElectron.ssnModelImport({ mode })
    if (result?.canceled) { return }
    if (result?.ok) {
      resetSponsorSkipperWorker()
      ssnUpdateInfo.value = null
      if (result.status) {
        modelStatus.value = result.status
      } else {
        await refreshModelStatus()
      }
      showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Import Success'))
    } else {
      showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Import Failed', {
        error: result?.error || 'Unknown error'
      }))
    }
  } catch (err) {
    showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Import Failed', {
      error: err?.message || String(err)
    }))
  } finally {
    isModelActionPending.value = false
    modelProgress.value = null
  }
}

async function handleDeleteSsnModel() {
  if (!USING_ELECTRON || typeof window.ftElectron?.ssnModelDelete !== 'function' || isModelBusy.value) {
    return
  }

  isModelActionPending.value = true
  try {
    const result = await window.ftElectron.ssnModelDelete()
    if (result?.ok) {
      resetSponsorSkipperWorker()
      ssnUpdateInfo.value = null
      if (result.status) {
        modelStatus.value = result.status
      } else {
        await refreshModelStatus()
      }
      showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Delete Success'))
    }
  } catch (err) {
    console.error('Failed to delete SponsorSkipperNet model:', err)
  } finally {
    isModelActionPending.value = false
  }
}

async function handleClearSsnCache() {
  try {
    await clearSponsorSkipperCache()
    showToast(t('Settings.SponsorBlock Settings.SponsorSkipperNet.Cache Cleared'))
  } catch (err) {
    console.warn('Failed to clear SponsorSkipperNet cache:', err)
  }
}

// #endregion SponsorSkipperNet Model Manager

onMounted(() => {
  verifySponsorBlockExcludedChannels()
  refreshMirrorNodesStatus()
  if (useSponsorSkipperNet.value) {
    refreshModelStatus()
  }
  if (USING_ELECTRON && typeof window.ftElectron?.onSsnModelProgress === 'function') {
    unsubscribeModelProgress = window.ftElectron.onSsnModelProgress((payload) => {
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

watch(useSponsorBlock, (enabled) => {
  if (enabled) {
    ensureBsbMirrors().then(refreshMirrorNodesStatus).catch(console.warn)
  }
}, { immediate: true })

watch(useSponsorSkipperNet, (enabled) => {
  if (enabled) {
    refreshModelStatus()
  }
})

/**
 * @param {any[]} value
 */
function handleSponsorBlockExcludedChannels(value) {
  store.dispatch('updateSponsorBlockExcludedChannels', JSON.stringify(value))
}

function handleSponsorBlockShowExcludedChannels() {
  store.dispatch('updateSponsorBlockShowExcludedChannels', !sponsorBlockShowExcludedChannels.value)
}

/**
 * @param {boolean} value
 */
function handleUpdateSponsorBlock(value) {
  store.dispatch('updateUseSponsorBlock', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateSponsorBlockShowSkippedToast(value) {
  store.dispatch('updateSponsorBlockShowSkippedToast', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateSponsorBlockSkipOnSeek(value) {
  store.dispatch('updateSponsorBlockSkipOnSeek', value)
}

/**
 * @param {number} value
 */
function handleUpdateFastForwardSpeed(value) {
  store.dispatch('updateSponsorBlockFastForwardSpeed', value)
}

/**
 * @param {string} value
 */
function handleUpdateVideoLabelMode(value) {
  store.dispatch('updateSponsorBlockVideoLabelMode', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateUseDanmakuFlashDrop(value) {
  store.dispatch('updateUseDanmakuFlashDrop', value)
}

/**
 * @param {string} value
 */
function handleUpdateDanmakuFlashDropMode(value) {
  store.dispatch('updateDanmakuFlashDropMode', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateHideCommentGoodsLinks(value) {
  store.dispatch('updateHideCommentGoodsLinks', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateUseSponsorSkipperNet(value) {
  store.dispatch('updateUseSponsorSkipperNet', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateSponsorSkipperNetFallbackOnly(value) {
  store.dispatch('updateSponsorSkipperNetFallbackOnly', value)
}

/**
 * @param {string} value
 */
function handleUpdateSponsorSkipperNetBackend(value) {
  store.dispatch('updateSponsorSkipperNetBackend', value)
}

/**
 * @param {string} value
 */
function handleUpdateSponsorSkipperNetThrottleMode(value) {
  store.dispatch('updateSponsorSkipperNetThrottleMode', value)
}

/**
 * @param {number} value
 */
function handleUpdateSponsorThreshold(value) {
  store.dispatch('updateSponsorSkipperNetSponsorThreshold', Number(value.toFixed(2)))
}

/**
 * @param {number} value
 */
function handleUpdateOtherThreshold(value) {
  store.dispatch('updateSponsorSkipperNetOtherThreshold', Number(value.toFixed(2)))
}

/**
 * @param {string} value
 */
function handleUpdateSponsorSkipperNetMirrorUrl(value) {
  const trimmed = String(value ?? '').trim()
  store.dispatch('updateSponsorSkipperNetModelMirrorUrl', trimmed)
  if (trimmed !== value) {
    ssnMirrorUrlInputRef.value?.setText(trimmed)
  }
}

/**
 * @param {string} value
 */
function handleUpdateSponsorBlockUrl(value) {
  const cleanValue = cleanupUrl(value.trim()) || DEFAULT_SPONSORBLOCK_URL
  store.dispatch('updateSponsorBlockUrl', cleanValue)

  if (cleanValue !== value) {
    sponsorBlockUrlInputRef.value?.setText(cleanValue)
  }
}

function handleResetSponsorBlockUrl() {
  store.dispatch('updateSponsorBlockUrl', DEFAULT_SPONSORBLOCK_URL)
  sponsorBlockUrlInputRef.value?.setText(DEFAULT_SPONSORBLOCK_URL)
}

/**
 * @param {string} value
 */
function handleNewIntroMidInput(value) {
  newIntroMid.value = String(value ?? '')
}

/**
 * @param {string} value
 */
function handleNewIntroSecondsInput(value) {
  newIntroSeconds.value = String(value ?? '')
}

function handleAddUploaderIntroRule() {
  const mid = newIntroMid.value.trim()
  const seconds = Number.parseFloat(newIntroSeconds.value.trim())

  if (!checkBilibiliChannelId(mid) || !Number.isFinite(seconds) || seconds <= 0) {
    showToast(t('Settings.SponsorBlock Settings.Uploader Intro Rules.Invalid Input'))
    return
  }

  const nextRules = uploaderIntroRules.value.filter((rule) => rule.mid !== mid)
  nextRules.push({
    mid,
    name: '',
    seconds: Math.round(seconds * 10) / 10,
    enabled: true
  })

  store.dispatch('updateUploaderIntroSkipRules', JSON.stringify(nextRules))
  newIntroMid.value = ''
  newIntroSeconds.value = ''
  introMidInputRef.value?.setText('')
  introSecondsInputRef.value?.setText('')
}

/**
 * @param {string} mid
 * @param {boolean} enabled
 */
function handleToggleUploaderIntroRule(mid, enabled) {
  const nextRules = uploaderIntroRules.value.map((rule) => {
    return rule.mid === mid ? { ...rule, enabled } : rule
  })
  store.dispatch('updateUploaderIntroSkipRules', JSON.stringify(nextRules))
}

/**
 * @param {string} mid
 */
function handleRemoveUploaderIntroRule(mid) {
  const nextRules = uploaderIntroRules.value.filter((rule) => rule.mid !== mid)
  store.dispatch('updateUploaderIntroSkipRules', JSON.stringify(nextRules))
}

function handleInvalidChannel() {
  showToast(t('Settings.Distraction Free Settings.Hide Channels Invalid'))
}

function handleChannelAPIError() {
  showToast(t('Settings.Distraction Free Settings.Hide Channels API Error'))
}

function handleChannelsExists() {
  showToast(t('Settings.Distraction Free Settings.Hide Channels Already Exists'))
}

/**
 * @param {string} url
 */
function cleanupUrl(url) {
  return url
    .replace(/\/+$/, '')
    .replace(/\/api$/, '')
}

async function verifySponsorBlockExcludedChannels() {
  const excludedChannelsCpy = [...sponsorBlockExcludedChannels.value]

  for (let i = 0; i < excludedChannelsCpy.length; i++) {
    const tag = excludedChannelsCpy[i]

    // if channel has been processed and confirmed as non existent, skip
    if (tag.invalid) continue

    // process if no preferred name and is a valid Bilibili mid
    if ((tag.preferredName === '' || !tag.icon) && checkBilibiliChannelId(tag.name)) {
      sponsorBlockExcludedChannelsDisabled.value = true

      const { preferredName, icon, iconHref, invalidId } = await findChannelTagInfo(tag.name)
      if (invalidId) {
        excludedChannelsCpy[i] = { name: tag.name, invalid: invalidId }
      } else {
        excludedChannelsCpy[i] = { name: tag.name, preferredName, icon, iconHref }
      }

      // update on every tag in case it closes
      handleSponsorBlockExcludedChannels(excludedChannelsCpy)
    }
  }

  sponsorBlockExcludedChannelsDisabled.value = false
}
</script>

<style scoped>
.subSection {
  border-block-start: 1px solid var(--side-nav-hover-color);
  margin-block-start: 18px;
  padding-block-start: 14px;
}

.subSectionTitle {
  align-items: center;
  display: flex;
  font-size: 16px;
  gap: 8px;
  margin-block: 0 8px;
}

.mutedHint {
  color: var(--secondary-text-color);
  font-size: 13px;
  margin-block: 4px 10px;
}

.urlRow {
  align-items: flex-end;
  gap: 10px;
}

.urlInput {
  flex: 1 1 320px;
}

.urlResetButton {
  flex: 0 0 auto;
}

.mirrorNodesBar {
  align-items: center;
  background-color: var(--secondary-card-bg-color);
  border-radius: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: space-between;
  margin-block: 8px 12px;
  padding-block: 8px;
  padding-inline: 12px;
}

.mirrorNodesMeta {
  color: var(--secondary-text-color);
  font-size: 13px;
  margin-block: 0;
}

.mirrorRefreshButton {
  flex: 0 0 auto;
}

.introRuleAddRow {
  align-items: flex-end;
  gap: 10px;
}

.introRuleInput {
  flex: 1 1 220px;
}

.introRuleSecondsInput {
  flex: 0 1 160px;
}

.introRuleAddButton {
  flex: 0 0 auto;
}

.introRuleList {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-block-start: 10px;
}

.introRuleItem {
  align-items: center;
  background-color: var(--secondary-card-bg-color);
  border-radius: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: space-between;
  padding-block: 8px;
  padding-inline: 12px;
}

.introRuleSummary {
  font-size: 14px;
  font-weight: 500;
}

.introRuleActions {
  align-items: center;
  display: flex;
  gap: 10px;
}

.modelManagerCard {
  background-color: var(--secondary-card-bg-color);
  border-radius: 10px;
  margin-block-start: 12px;
  padding-block: 14px;
  padding-inline: 16px;
}

.modelManagerHeader {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: space-between;
  margin-block-end: 8px;
}

.modelManagerTitle {
  font-size: 15px;
  font-weight: 600;
}

.modelStatusBadge {
  background-color: var(--card-bg-color);
  border-radius: 999px;
  color: var(--secondary-text-color);
  font-size: 12px;
  font-weight: 600;
  padding-block: 3px;
  padding-inline: 10px;
}

.modelStatusBadge.installed {
  background-color: #00c853;
  color: #fff;
}

.modelStatusBadge.notInstalled {
  background-color: var(--side-nav-hover-color);
  color: var(--primary-text-color);
}

.modelMeta {
  color: var(--secondary-text-color);
  font-size: 13px;
  margin-block: 0 10px;
}

.modelUpdateBanner {
  align-items: center;
  background-color: var(--card-bg-color);
  border-inline-start: 3px solid var(--accent-color);
  border-radius: 8px;
  display: flex;
  flex-wrap: wrap;
  font-size: 13px;
  gap: 10px;
  justify-content: space-between;
  margin-block: 8px 10px;
  padding-block: 8px;
  padding-inline: 12px;
}

.modelProgressWrapper {
  margin-block: 10px;
}

.modelProgressHeader {
  display: flex;
  font-size: 12px;
  justify-content: space-between;
  margin-block-end: 4px;
}

.modelProgressTrack {
  background-color: var(--card-bg-color);
  border-radius: 999px;
  block-size: 8px;
  inline-size: 100%;
  overflow: hidden;
}

.modelProgressFill {
  background-color: var(--accent-color);
  block-size: 100%;
  transition: inline-size 0.2s ease;
}

.mirrorUrlInput {
  flex: 1 1 320px;
}

.modelActionsRow {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-block-start: 10px;
}
</style>
