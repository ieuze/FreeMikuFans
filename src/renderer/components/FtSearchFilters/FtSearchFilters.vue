<template>
  <FtPrompt
    theme="slim"
    @click="hideSearchFilters"
  >
    <template #label="{ labelId }">
      <div class="titleContainer">
        <h2
          :id="labelId"
          class="center"
        >
          {{ title }}
        </h2>
        <button
          class="clearFilterButton"
          :title="$t('Search Filters.Clear Filters')"
          :style="{visibility: (searchFilterValueChanged ? 'visible' : 'hidden')}"
          @click="clearFilters"
        >
          <FontAwesomeIcon
            class="clearFilterIcon"
            :icon="['fas', 'filter-circle-xmark']"
          />
        </button>
      </div>
    </template>

    <FtFlexBox class="radioFlexBox">
      <FtRadioButton
        v-model="typeValue"
        :title="$t('Search Filters.Type.Type')"
        :labels="typeLabels"
        :values="TYPE_VALUES"
        class="searchRadio"
      />
      <FtRadioButton
        v-model="prioritizeValue"
        :title="$t('Search Filters.Prioritize.Prioritize')"
        :labels="prioritizeLabels"
        :values="PRIORITIZE_VALUES"
        class="searchRadio"
      />
      <FtRadioButton
        v-model="durationValue"
        :title="$t('Search Filters.Duration.Duration')"
        :labels="durationLabels"
        :values="DURATION_VALUES"
        class="searchRadio"
      />
    </FtFlexBox>
    <div class="searchFilterCloseButtonContainer">
      <FtButton
        :label="$t('Close')"
        background-color="null"
        text-color="null"
        @click="hideSearchFilters"
      />
    </div>
  </FtPrompt>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtRadioButton from '../FtRadioButton/FtRadioButton.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtButton from '../FtButton/FtButton.vue'

import store from '../../store/index'

const { t } = useI18n()

const TYPE_VALUES = [
  'video',
  'bili_user',
  'media_bangumi',
  'media_ft'
]

const PRIORITIZE_VALUES = [
  'totalrank',
  'click',
  'pubdate',
  'dm',
  'stow'
]

const DURATION_VALUES = [
  '0',
  '1',
  '2',
  '3',
  '4'
]

const title = computed(() => t('Search Filters.Search Filters'))

const typeLabels = computed(() => [
  t('Search Filters.Type.Videos'),
  t('Search Filters.Type.Channels'),
  t('Search Filters.Type.Anime'),
  t('Search Filters.Type.Movies')
])

const prioritizeLabels = computed(() => [
  t('Search Filters.Prioritize.Most Relevant'),
  t('Search Filters.Prioritize.Most Views'),
  t('Search Filters.Prioritize.Upload Date'),
  t('Search Filters.Prioritize.Most Danmaku'),
  t('Search Filters.Prioritize.Most Favorited')
])

const durationLabels = computed(() => [
  t('Search Filters.Duration.All Durations'),
  t('Search Filters.Duration.< 10 minutes'),
  t('Search Filters.Duration.10 - 30 minutes'),
  t('Search Filters.Duration.30 - 60 minutes'),
  t('Search Filters.Duration.> 60 minutes')
])

const searchSettings = store.getters.getSearchSettings

/** @type {import('vue').Ref<'video' | 'bili_user' | 'media_bangumi' | 'media_ft'>} */
const typeValue = ref(TYPE_VALUES.includes(searchSettings.type) ? searchSettings.type : TYPE_VALUES[0])

/** @type {import('vue').Ref<'totalrank' | 'click' | 'pubdate' | 'dm' | 'stow'>} */
const prioritizeValue = ref(PRIORITIZE_VALUES.includes(searchSettings.prioritize) ? searchSettings.prioritize : PRIORITIZE_VALUES[0])

/** @type {import('vue').Ref<'0' | '1' | '2' | '3' | '4'>} */
const durationValue = ref(DURATION_VALUES.includes(searchSettings.duration) ? searchSettings.duration : DURATION_VALUES[0])

watch(typeValue, (value) => {
  if (value !== 'video') {
    prioritizeValue.value = PRIORITIZE_VALUES[0]
    durationValue.value = DURATION_VALUES[0]
  }

  store.commit('setSearchType', value)
})

watch(prioritizeValue, (value) => {
  if (value !== PRIORITIZE_VALUES[0] && typeValue.value !== 'video') {
    typeValue.value = 'video'
  }

  store.commit('setSearchPrioritize', value)
})

watch(durationValue, (value) => {
  if (value !== DURATION_VALUES[0] && typeValue.value !== 'video') {
    typeValue.value = 'video'
  }

  store.commit('setSearchDuration', value)
})

const searchFilterValueChanged = computed(() => {
  return prioritizeValue.value !== PRIORITIZE_VALUES[0] ||
    typeValue.value !== TYPE_VALUES[0] ||
    durationValue.value !== DURATION_VALUES[0]
})

watch(searchFilterValueChanged, (value) => {
  store.commit('setSearchFilterValueChanged', value)
})

function hideSearchFilters() {
  store.dispatch('hideSearchFilters')
}

function clearFilters() {
  prioritizeValue.value = PRIORITIZE_VALUES[0]
  typeValue.value = TYPE_VALUES[0]
  durationValue.value = DURATION_VALUES[0]
}
</script>

<style scoped src="./FtSearchFilters.css" />
