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
    <template
      v-if="useSponsorBlock"
    >
      <FtFlexBox
        class="settingsFlexStart500px"
      >
        <FtToggleSwitch
          :label="t('Settings.SponsorBlock Settings.Notify when sponsor segment is skipped')"
          :default-value="sponsorBlockShowSkippedToast"
          @change="handleUpdateSponsorBlockShowSkippedToast"
        />
      </FtFlexBox>
      <FtFlexBox>
        <FtInput
          ref="sponsorBlockUrlInput"
          :placeholder="t('Settings.SponsorBlock Settings[\'SponsorBlock API Url (Default is https://bsbsb.top)\']')"
          :show-action-button="false"
          :show-label="true"
          :value="sponsorBlockUrl"
          @blur="handleUpdateSponsorBlockUrl"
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
    </template>
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref, useTemplateRef, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsSection from './FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from './FtToggleSwitch/FtToggleSwitch.vue'
import FtInput from './FtInput/FtInput.vue'
import FtFlexBox from './ft-flex-box/ft-flex-box.vue'
import FtSponsorBlockCategory from './FtSponsorBlockCategory/FtSponsorBlockCategory.vue'
import FtInputTags from './FtInputTags/FtInputTags.vue'

import store from '../store/index'

import { showToast } from '../helpers/utils'
import { checkBilibiliChannelId, findChannelTagInfo } from '../helpers/channels.js'

const { t } = useI18n()

const DEFAULT_SPONSORBLOCK_URL = 'https://bsbsb.top'

const CATEGORIES = [
  'sponsor',
  'self-promotion',
  'interaction',
  'intro',
  'outro',
  'recap',
  'music offtopic',
  'filler'
]

const sponsorBlockExcludedChannelsDisabled = ref(false)

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorBlock = computed(() => store.getters.getUseSponsorBlock)

/** @type {import('vue').ComputedRef<string>} */
const sponsorBlockUrl = computed(() => store.getters.getSponsorBlockUrl || DEFAULT_SPONSORBLOCK_URL)

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockShowSkippedToast = computed(() => store.getters.getSponsorBlockShowSkippedToast)

const sponsorBlockUrlInputRef = useTemplateRef('sponsorBlockUrlInput')

/** @type {import('vue').ComputedRef<any[]>} */
const sponsorBlockExcludedChannels = computed(() => JSON.parse(store.getters.getSponsorBlockExcludedChannels))

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockShowExcludedChannels = computed(() => store.getters.getSponsorBlockShowExcludedChannels)

onMounted(() => {
  verifySponsorBlockExcludedChannels()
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
 * @param {string} value
 */
function handleUpdateSponsorBlockUrl(value) {
  const cleanValue = cleanupUrl(value.trim()) || DEFAULT_SPONSORBLOCK_URL
  store.dispatch('updateSponsorBlockUrl', cleanValue)

  if (cleanValue !== value) {
    sponsorBlockUrlInputRef.value?.setText(cleanValue)
  }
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
