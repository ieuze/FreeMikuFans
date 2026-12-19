<template>
  <div
    class="sponsorBlockCategory"
    :data-settings-search-context="translatedCategoryName"
  >
    <div
      :id="id"
      class="sponsorTitle"
    >
      {{ translatedCategoryName }}
    </div>
    <FtSelect
      :describe-by-id="id"
      :placeholder="$t('Settings.SponsorBlock Settings.Category Color')"
      :value="sponsorBlockValues.color"
      :select-names="colorNames"
      :select-values="COLOR_VALUES"
      :icon="['fas', 'palette']"
      :class="'sec' + sponsorBlockValues.color"
      icon-color="rgb(var(--accent-color-rgb))"
      @change="updateColor"
    />
    <FtSelect
      :describe-by-id="id"
      :placeholder="$t('Settings.SponsorBlock Settings.Skip Options.Skip Option')"
      :value="sponsorBlockValues.skip"
      :select-names="skipNames"
      :select-values="SKIP_VALUES"
      :icon="['fas', 'forward']"
      @change="updateSkipOption"
    />
  </div>
</template>

<script setup>
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSelect from '../FtSelect/FtSelect.vue'

import store from '../../store/index'

import { colors } from '../../helpers/colors'
import { useColorTranslations } from '../../composables/colors'

const props = defineProps({
  categoryName: {
    type: String,
    required: true
  }
})

const { t } = useI18n()

const SKIP_VALUES = [
  'autoSkip',
  'promptToSkip',
  'fastForward',
  'mute',
  'showInSeekBar',
  'doNothing'
]

const skipNames = computed(() => [
  t('Settings.SponsorBlock Settings.Skip Options.Auto Skip'),
  t('Settings.SponsorBlock Settings.Skip Options.Prompt To Skip'),
  t('Settings.SponsorBlock Settings.Skip Options.Fast Forward'),
  t('Settings.SponsorBlock Settings.Skip Options.Mute'),
  t('Settings.SponsorBlock Settings.Skip Options.Show In Seek Bar'),
  t('Settings.SponsorBlock Settings.Skip Options.Do Nothing')
])

const COLOR_VALUES = colors.map(color => color.name)
const colorNames = useColorTranslations()

const id = useId()

const DEFAULT_CATEGORY_VALUE = { color: 'Green', skip: 'doNothing' }

/** @type {import('vue').ComputedRef<{ color: string, skip: string }>} */
const sponsorBlockValues = computed(() => {
  switch (props.categoryName) {
    case 'sponsor':
      return store.getters.getSponsorBlockSponsor || DEFAULT_CATEGORY_VALUE
    case 'self-promotion':
      return store.getters.getSponsorBlockSelfPromo || DEFAULT_CATEGORY_VALUE
    case 'interaction':
      return store.getters.getSponsorBlockInteraction || DEFAULT_CATEGORY_VALUE
    case 'intro':
      return store.getters.getSponsorBlockIntro || DEFAULT_CATEGORY_VALUE
    case 'outro':
      return store.getters.getSponsorBlockOutro || DEFAULT_CATEGORY_VALUE
    case 'recap':
      return store.getters.getSponsorBlockRecap || DEFAULT_CATEGORY_VALUE
    case 'music offtopic':
      return store.getters.getSponsorBlockMusicOffTopic || DEFAULT_CATEGORY_VALUE
    case 'filler':
      return store.getters.getSponsorBlockFiller || DEFAULT_CATEGORY_VALUE
    case 'poi_highlight':
      return store.getters.getSponsorBlockPoiHighlight || DEFAULT_CATEGORY_VALUE
    case 'padding':
      return store.getters.getSponsorBlockPadding || DEFAULT_CATEGORY_VALUE
    case 'jumpscare':
      return store.getters.getSponsorBlockJumpscare || DEFAULT_CATEGORY_VALUE
    case 'exclusive_access':
      return store.getters.getSponsorBlockExclusiveAccess || DEFAULT_CATEGORY_VALUE
    case 'aigc':
      return store.getters.getSponsorBlockAigc || DEFAULT_CATEGORY_VALUE
    default:
      return DEFAULT_CATEGORY_VALUE
  }
})

const translatedCategoryName = computed(() => {
  switch (props.categoryName) {
    case 'sponsor':
      return t('Video.Sponsor Block category.sponsor')
    case 'self-promotion':
      return t('Video.Sponsor Block category.self-promotion')
    case 'interaction':
      return t('Video.Sponsor Block category.interaction')
    case 'intro':
      return t('Video.Sponsor Block category.intro')
    case 'outro':
      return t('Video.Sponsor Block category.outro')
    case 'recap':
      return t('Video.Sponsor Block category.recap')
    case 'music offtopic':
      return t('Video.Sponsor Block category.music offtopic')
    case 'filler':
      return t('Video.Sponsor Block category.filler')
    case 'poi_highlight':
      return t('Video.Sponsor Block category.poi_highlight')
    case 'padding':
      return t('Video.Sponsor Block category.padding')
    case 'jumpscare':
      return t('Video.Sponsor Block category.jumpscare')
    case 'exclusive_access':
      return t('Video.Sponsor Block category.exclusive_access')
    case 'aigc':
      return t('Video.Sponsor Block category.aigc')
    default:
      return ''
  }
})

/**
 * @param {string} color
 */
function updateColor(color) {
  updateSponsorCategory({
    color,
    skip: sponsorBlockValues.value.skip
  })
}

/**
 * @param {string} skipOption
 */
function updateSkipOption(skipOption) {
  updateSponsorCategory({
    color: sponsorBlockValues.value.color,
    skip: skipOption
  })
}

/**
 * @param {{ color: string, skip: string }} payload
 */
function updateSponsorCategory(payload) {
  switch (props.categoryName) {
    case 'sponsor':
      store.dispatch('updateSponsorBlockSponsor', payload)
      break
    case 'self-promotion':
      store.dispatch('updateSponsorBlockSelfPromo', payload)
      break
    case 'interaction':
      store.dispatch('updateSponsorBlockInteraction', payload)
      break
    case 'intro':
      store.dispatch('updateSponsorBlockIntro', payload)
      break
    case 'outro':
      store.dispatch('updateSponsorBlockOutro', payload)
      break
    case 'recap':
      store.dispatch('updateSponsorBlockRecap', payload)
      break
    case 'music offtopic':
      store.dispatch('updateSponsorBlockMusicOffTopic', payload)
      break
    case 'filler':
      store.dispatch('updateSponsorBlockFiller', payload)
      break
    case 'poi_highlight':
      store.dispatch('updateSponsorBlockPoiHighlight', payload)
      break
    case 'padding':
      store.dispatch('updateSponsorBlockPadding', payload)
      break
    case 'jumpscare':
      store.dispatch('updateSponsorBlockJumpscare', payload)
      break
    case 'exclusive_access':
      store.dispatch('updateSponsorBlockExclusiveAccess', payload)
      break
    case 'aigc':
      store.dispatch('updateSponsorBlockAigc', payload)
      break
  }
}
</script>

<style scoped src="./FtSponsorBlockCategory.css" />
