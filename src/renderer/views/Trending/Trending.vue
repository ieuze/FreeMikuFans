<template>
  <div>
    <FtCard
      class="card"
    >
      <h2>
        <FontAwesomeIcon
          :icon="['fas', 'fire']"
          class="trendingIcon"
        />
        {{ $t("Trending.Trending") }}
      </h2>
      <FtFlexBox
        class="trendingInfoTabs"
        role="tablist"
        :aria-label="$t('Trending.Trending Tabs')"
      >
        <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
        <div
          v-for="(tab, index) in trendingTabs"
          :key="tab.rid"
          ref="tabElements"
          class="tab"
          role="tab"
          :aria-selected="currentTab === tab.rid"
          aria-controls="trendingPanel"
          :tabindex="currentTab === tab.rid ? 0 : -1"
          :class="{ selectedTab: currentTab === tab.rid }"
          @click="changeTab(tab.rid)"
          @keydown.space.enter.prevent="changeTab(tab.rid)"
          @keydown.left="focusTabByOffset(index, -1, $event)"
          @keydown.right="focusTabByOffset(index, 1, $event)"
        >
          <FontAwesomeIcon
            :icon="tab.icon"
            class="trendingIcon"
          />
          {{ tab.label }}
        </div>
      </FtFlexBox>
      <div
        id="trendingPanel"
        role="tabpanel"
      >
        <FtLoader
          v-if="isCurrentTabLoading"
        />
        <FtElementList
          v-else
          :data="shownResults"
        />
      </div>
    </FtCard>
    <FtRefreshWidget
      :disable-refresh="isCurrentTabLoading"
      :last-refresh-timestamp="lastTrendingRefreshTimestamp"
      :title="$t('Trending.Trending')"
      @click="getTrendingInfo(true)"
    />
  </div>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtCard from '../../components/ft-card/ft-card.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtRefreshWidget from '../../components/FtRefreshWidget/FtRefreshWidget.vue'

import store from '../../store/index'

import { copyToClipboard, getRelativeTimeFromDate, showToast } from '../../helpers/utils'
import { getBilibiliRanking } from '../../helpers/api/bilibili'
import { KeyboardShortcuts } from '../../../constants'

const { t } = useI18n()

const trendingTabs = computed(() => [
  { rid: 0, label: t('Trending.All'), icon: ['fas', 'fire'] },
  { rid: 3, label: t('Trending.Music'), icon: ['fas', 'music'] },
  { rid: 1, label: t('Trending.Anime'), icon: ['fas', 'tv'] },
  { rid: 4, label: t('Trending.Gaming'), icon: ['fas', 'gamepad'] },
  { rid: 36, label: t('Trending.Knowledge'), icon: ['fas', 'graduation-cap'] },
  { rid: 188, label: t('Trending.Tech'), icon: ['fas', 'display'] },
  { rid: 160, label: t('Trending.Life'), icon: ['fas', 'heart'] },
  { rid: 129, label: t('Trending.Dance'), icon: ['fas', 'circle-play'] },
  { rid: 181, label: t('Trending.Movies'), icon: ['fas', 'film'] },
  { rid: 5, label: t('Trending.Entertainment'), icon: ['fas', 'clapperboard'] },
])

/** @type {import('vue').Ref<number>} */
const currentTab = ref(0)
const isLoading = ref({})
const shownResults = shallowRef([])

const isCurrentTabLoading = computed(() => Boolean(isLoading.value[currentTab.value]))

const lastTrendingRefreshTimestamp = computed(() => {
  const ts = store.getters.getLastTrendingRefreshTimestamp?.[currentTab.value]
  return ts ? getRelativeTimeFromDate(ts, true) : ''
})

/** @type {import('vue').ComputedRef<Record<number, any[] | null>>} */
const trendingCache = computed(() => {
  return store.getters.getTrendingCache || {}
})

const initialCacheEntry = trendingCache.value[currentTab.value]
if (initialCacheEntry && initialCacheEntry.length > 0) {
  shownResults.value = initialCacheEntry
} else {
  onMounted(() => {
    getTrendingInfo()
  })
}

async function getTrendingInfo(refresh = false) {
  const targetRid = currentTab.value

  if (refresh) {
    store.commit('clearTrendingCache', targetRid)
  }

  isLoading.value = { ...isLoading.value, [targetRid]: true }

  try {
    const results = await getBilibiliRanking(targetRid)
    const normalizedResults = Array.isArray(results) ? results : []

    store.commit('setTrendingCache', { value: normalizedResults, page: targetRid })
    store.commit('setLastTrendingRefreshTimestamp', { page: targetRid, timestamp: new Date() })

    if (currentTab.value === targetRid) {
      shownResults.value = normalizedResults
      nextTick(() => {
        if (document.activeElement === document.body || document.activeElement?.getAttribute('role') === 'tab') {
          focusTab(targetRid)
        }
      })
    }
  } catch (error) {
    console.error(error)
    const errorMessage = t('Video.Bilibili Error')
    showToast(`${errorMessage}: ${error}`, 10000, () => {
      copyToClipboard(error)
    })
  } finally {
    isLoading.value = { ...isLoading.value, [targetRid]: false }
  }
}

const tabElements = useTemplateRef('tabElements')

/**
 * @param {number} rid
 */
function focusTab(rid) {
  const index = trendingTabs.value.findIndex((tab) => tab.rid === rid)
  if (index !== -1) {
    tabElements.value?.[index]?.focus()
  }
}

/**
 * @param {number} index
 * @param {number} offset
 * @param {KeyboardEvent} event
 */
function focusTabByOffset(index, offset, event) {
  if (event.altKey) {
    return
  }

  event.preventDefault()
  store.dispatch('showOutlines')

  const total = trendingTabs.value.length
  const nextIndex = (index + offset + total) % total
  tabElements.value?.[nextIndex]?.focus()
}

/**
 * @param {number} rid
 */
function changeTab(rid) {
  if (rid === currentTab.value) {
    return
  }

  currentTab.value = rid

  const cacheEntry = trendingCache.value[rid]
  if (cacheEntry && cacheEntry.length > 0) {
    shownResults.value = cacheEntry
  } else {
    shownResults.value = []
    getTrendingInfo()
  }
}

/**
 * @param {KeyboardEvent} event the keyboard event
 */
function keyboardShortcutHandler(event) {
  if (document.activeElement.classList.contains('ft-input')) {
    return
  }

  // Avoid handling events due to user holding a key (not released)
  // https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/repeat
  if (event.repeat) { return }

  switch (event.key.toLowerCase()) {
    case 'f5':
    case KeyboardShortcuts.APP.SITUATIONAL.REFRESH:
      if (!isCurrentTabLoading.value) {
        getTrendingInfo(true)
      }
      break
  }
}

onMounted(() => {
  document.addEventListener('keydown', keyboardShortcutHandler)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', keyboardShortcutHandler)
})
</script>

<style scoped src="./Trending.css" />
<style scoped>
.trendingInfoTabs {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 4px;
}

.tab {
  padding: 10px 14px;
  font-size: 1em;
  white-space: nowrap;
}
</style>
