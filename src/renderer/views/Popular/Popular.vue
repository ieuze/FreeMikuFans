<template>
  <div>
    <FtCard class="card">
      <h2>
        <FontAwesomeIcon
          :icon="['fas', 'users']"
          class="headingIcon"
        />
        {{ $t("Most Popular") }}
      </h2>
      <FtFlexBox
        class="popularTabs"
        role="tablist"
        :aria-label="$t('Most Popular')"
      >
        <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
        <div
          ref="popularTab"
          class="tab"
          role="tab"
          :aria-selected="currentTab === 'popular'"
          aria-controls="popularPanel"
          :tabindex="currentTab === 'popular' ? 0 : -1"
          :class="{ selectedTab: currentTab === 'popular' }"
          @click="changeTab('popular')"
          @keydown.space.enter.prevent="changeTab('popular')"
          @keydown.left.right="focusTab('recommended', $event)"
        >
          <FontAwesomeIcon
            :icon="['fas', 'users']"
            class="headingIcon"
          />
          {{ $t("Most Popular") }}
        </div>
        <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
        <div
          ref="recommendedTab"
          class="tab"
          role="tab"
          :aria-selected="currentTab === 'recommended'"
          aria-controls="popularPanel"
          :tabindex="currentTab === 'recommended' ? 0 : -1"
          :class="{ selectedTab: currentTab === 'recommended' }"
          @click="changeTab('recommended')"
          @keydown.space.enter.prevent="changeTab('recommended')"
          @keydown.left.right="focusTab('popular', $event)"
        >
          <FontAwesomeIcon
            :icon="['fas', 'thumbs-up']"
            class="headingIcon"
          />
          {{ $t("Popular.Recommended") }}
        </div>
      </FtFlexBox>

      <div
        id="popularPanel"
        role="tabpanel"
      >
        <template v-if="currentTab === 'popular'">
          <FtLoader v-if="isPopularLoading" />
          <template v-else>
            <FtElementList
              :data="popularResults"
            />
            <FtLoader v-if="isPopularLoadingMore" />
            <FtAutoLoadNextPageWrapper
              v-else-if="popularHasMore && popularResults.length > 0"
              @load-next-page="fetchPopularInfo(false)"
            >
              <FtFlexBox class="loadMoreContainer">
                <FtButton
                  :label="$t('Subscriptions.Load More Videos')"
                  background-color="var(--primary-color)"
                  text-color="var(--text-with-main-color)"
                  @click="fetchPopularInfo(false)"
                />
              </FtFlexBox>
            </FtAutoLoadNextPageWrapper>
          </template>
        </template>

        <template v-else>
          <div class="recommendedActions">
            <FtButton
              :icon="['fas', 'rotate-right']"
              :label="$t('Popular.Refresh Recommendations')"
              :disabled="isRecommendedLoading"
              @click="fetchRecommendedInfo"
            />
          </div>
          <FtLoader v-if="isRecommendedLoading" />
          <FtElementList
            v-else
            :data="recommendedResults"
          />
        </template>
      </div>
    </FtCard>
    <FtRefreshWidget
      :disable-refresh="isCurrentTabLoading"
      :last-refresh-timestamp="activeRefreshTimestamp"
      :title="activeTabTitle"
      @click="refreshCurrentTab"
    />
  </div>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtRefreshWidget from '../../components/FtRefreshWidget/FtRefreshWidget.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import store from '../../store/index'

import { getBilibiliHomeRcmd, getBilibiliPopular } from '../../helpers/api/bilibili'
import { copyToClipboard, getRelativeTimeFromDate, showToast } from '../../helpers/utils'
import { KeyboardShortcuts } from '../../../constants'

const { t } = useI18n()

/** @type {import('vue').Ref<'popular' | 'recommended'>} */
const currentTab = ref('popular')

const isPopularLoading = ref(false)
const isPopularLoadingMore = ref(false)
const popularPage = ref(1)
const popularHasMore = ref(true)

const isRecommendedLoading = ref(false)
const recommendedResults = shallowRef([])
/** @type {import('vue').Ref<Date | null>} */
const lastRecommendedRefreshTimestamp = ref(null)

/** @type {import('vue').ComputedRef<Array | null>} */
const popularCache = computed(() => {
  return store.getters.getPopularCache
})

const popularResults = shallowRef(Array.isArray(popularCache.value) ? popularCache.value : [])

if (popularResults.value.length > 0) {
  popularPage.value = Math.max(2, Math.ceil(popularResults.value.length / 20) + 1)
}

const isCurrentTabLoading = computed(() => {
  return currentTab.value === 'popular' ? isPopularLoading.value : isRecommendedLoading.value
})

const activeTabTitle = computed(() => {
  return currentTab.value === 'popular' ? t('Most Popular') : t('Popular.Recommended')
})

const activeRefreshTimestamp = computed(() => {
  if (currentTab.value === 'popular') {
    const ts = store.getters.getLastPopularRefreshTimestamp
    return ts ? getRelativeTimeFromDate(ts, true) : ''
  }
  return lastRecommendedRefreshTimestamp.value
    ? getRelativeTimeFromDate(lastRecommendedRefreshTimestamp.value, true)
    : ''
})

const popularTab = useTemplateRef('popularTab')
const recommendedTab = useTemplateRef('recommendedTab')

onMounted(() => {
  document.addEventListener('keydown', keyboardShortcutHandler)

  if (popularResults.value.length === 0) {
    fetchPopularInfo(true)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', keyboardShortcutHandler)
})

/**
 * @param {boolean} reset
 */
async function fetchPopularInfo(reset = true) {
  if (reset) {
    popularPage.value = 1
    popularHasMore.value = true
    isPopularLoading.value = true
  } else {
    if (isPopularLoadingMore.value || !popularHasMore.value) {
      return
    }
    isPopularLoadingMore.value = true
  }

  try {
    const data = await getBilibiliPopular(popularPage.value, 20)
    const items = Array.isArray(data?.videos) ? data.videos : []

    if (reset) {
      popularResults.value = items
      store.commit('setLastPopularRefreshTimestamp', new Date())
    } else {
      const existingIds = new Set(popularResults.value.map((video) => video.videoId))
      const uniqueItems = items.filter((video) => !existingIds.has(video.videoId))
      popularResults.value = popularResults.value.concat(uniqueItems)
    }

    popularHasMore.value = Boolean(data?.hasMore) && items.length > 0
    popularPage.value += 1
    store.commit('setPopularCache', popularResults.value)
  } catch (err) {
    console.error(err)
    const errorMessage = t('Video.Bilibili Error')
    showToast(`${errorMessage}: ${err}`, 10000, () => {
      copyToClipboard(err)
    })
  } finally {
    isPopularLoading.value = false
    isPopularLoadingMore.value = false
  }
}

async function fetchRecommendedInfo() {
  isRecommendedLoading.value = true

  try {
    const items = await getBilibiliHomeRcmd()
    recommendedResults.value = Array.isArray(items) ? items : []
    lastRecommendedRefreshTimestamp.value = new Date()
  } catch (err) {
    console.error(err)
    const errorMessage = t('Video.Bilibili Error')
    showToast(`${errorMessage}: ${err}`, 10000, () => {
      copyToClipboard(err)
    })
  } finally {
    isRecommendedLoading.value = false
  }
}

/**
 * @param {'popular' | 'recommended'} tab
 */
function changeTab(tab) {
  if (tab === currentTab.value) {
    return
  }

  currentTab.value = tab

  if (tab === 'recommended' && recommendedResults.value.length === 0) {
    fetchRecommendedInfo()
  } else if (tab === 'popular' && popularResults.value.length === 0) {
    fetchPopularInfo(true)
  }
}

/**
 * @param {'popular' | 'recommended'} targetTab
 * @param {KeyboardEvent} event
 */
function focusTab(targetTab, event) {
  if (event.altKey) {
    return
  }

  event.preventDefault()
  store.dispatch('showOutlines')

  if (targetTab === 'popular') {
    popularTab.value?.focus()
  } else {
    recommendedTab.value?.focus()
  }
}

function refreshCurrentTab() {
  if (currentTab.value === 'popular') {
    fetchPopularInfo(true)
  } else {
    fetchRecommendedInfo()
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
        refreshCurrentTab()
      }
      break
  }
}
</script>

<style scoped src="./Popular.css" />
<style scoped>
.popularTabs {
  inline-size: 100%;
  display: grid;
  grid-template-columns: 1fr 1fr;
  margin-block: -3px 10px;
  color: var(--tertiary-text-color);
}

.tab {
  text-align: center;
  padding: 15px;
  font-size: 1.1em;
  cursor: pointer;
  align-self: flex-end;
}

.tab:hover {
  font-weight: bold;
}

.selectedTab {
  border-block-end: 3px solid var(--primary-color);
  color: var(--primary-text-color);
  font-weight: bold;
  box-sizing: border-box;
  margin-block-end: -3px;
}

.recommendedActions {
  display: flex;
  justify-content: flex-end;
  margin-block-end: 12px;
}

.loadMoreContainer {
  margin-block-start: 16px;
}
</style>
