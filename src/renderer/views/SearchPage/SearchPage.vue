<template>
  <div>
    <FtLoader
      v-if="isLoading"
      :fullscreen="true"
    />
    <FtCard
      v-else
      class="card"
    >
      <h2>
        <FontAwesomeIcon
          :icon="['fas', 'search']"
          class="headingIcon"
        />
        {{ t("Search Filters.Search Results") }}
      </h2>
      <FtElementList
        v-if="standardResults.length > 0"
        :data="standardResults"
      />
      <div
        v-if="bangumiResults.length > 0"
        class="bangumiList"
      >
        <div
          v-for="item in bangumiResults"
          :key="item.id || item.seasonId || item.mediaId || item.title"
          class="bangumiCard"
        >
          <div class="bangumiCoverWrapper">
            <img
              v-if="item.cover || item.videoThumbnails?.[0]?.url"
              class="bangumiCover"
              :src="fixUrl(item.cover || item.videoThumbnails[0].url)"
              alt=""
              loading="lazy"
            >
            <FontAwesomeIcon
              v-else
              :icon="['fas', 'tv']"
              class="bangumiCoverPlaceholder"
            />
          </div>
          <div class="bangumiInfo">
            <h3
              class="bangumiTitle"
              dir="auto"
            >
              {{ item.title }}
            </h3>
            <p
              v-if="getBangumiMeta(item).length > 0"
              class="bangumiMeta"
              dir="auto"
            >
              {{ getBangumiMeta(item).join(' • ') }}
            </p>
            <p
              v-if="item.description"
              class="bangumiDescription"
              dir="auto"
            >
              {{ item.description }}
            </p>
            <div class="bangumiActions">
              <FtButton
                :icon="['fas', 'external-link-alt']"
                :label="t('Share.Open in Bilibili')"
                @click="openBangumi(item)"
              />
            </div>
          </div>
        </div>
      </div>
      <FtFlexBox
        v-if="shownResults.length === 0"
      >
        <p class="message">
          {{ t("Search Filters.No results found") }}
        </p>
      </FtFlexBox>
      <FtAutoLoadNextPageWrapper
        v-if="!isNextPageLoading && hasMoreResults"
        :enabled="lastSearchHasSomeValidResults"
        @load-next-page="nextPage"
      >
        <div
          class="getNextPage"
          role="button"
          tabindex="0"
          @click="nextPage"
          @keydown.enter.space.prevent="nextPage"
        >
          <FontAwesomeIcon :icon="['fas', 'search']" /> {{ t("Search Filters.Fetch more results") }}
        </div>
      </FtAutoLoadNextPageWrapper>
    </FtCard>
  </div>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtButton from '../../components/FtButton/FtButton.vue'

import store from '../../store'

import {
  copyToClipboard,
  openExternalLink,
  searchFiltersMatch,
  showToast,
} from '../../helpers/utils'
import { fixUrl, searchBilibili } from '../../helpers/api/bilibili'
import { SEARCH_CHAR_LIMIT } from '../../../constants'

const { t } = useI18n()
const route = useRoute()

const isLoading = ref(false)
const isNextPageLoading = ref(false)
const searchSettings = ref({
  prioritize: 'totalrank',
  type: 'video',
  duration: '0',
})
const searchPage = ref(1)
const hasMoreResults = ref(false)
const shownResults = shallowRef([])
const lastSearchHasSomeValidResults = ref(true)

const query = ref('')
const processedQuery = computed(() => query.value.trim())

/** @type {import('vue').ComputedRef<any[]>} */
const sessionSearchHistory = computed(() => store.getters.getSessionSearchHistory)

/** @type {import('vue').ComputedRef<boolean>} */
const rememberSearchHistory = computed(() => store.getters.getRememberSearchHistory)

const standardResults = computed(() => {
  return shownResults.value.filter((item) => item?.type !== 'bangumi')
})

const bangumiResults = computed(() => {
  return shownResults.value.filter((item) => item?.type === 'bangumi')
})

/**
 * @param {import('vue-router').LocationQuery} routeQuery
 */
function buildSearchSettings(routeQuery) {
  return {
    prioritize: routeQuery.prioritize || routeQuery.sortBy || 'totalrank',
    type: routeQuery.type || 'video',
    duration: routeQuery.duration || '0',
  }
}

watch(route, () => {
  if (!route.path.startsWith('/search/') || route.params.query == null) {
    return
  }

  const query_ = String(route.params.query).trim()
  const nextSettings = buildSearchSettings(route.query)

  const payload = {
    query: query_,
    searchSettings: nextSettings
  }

  query.value = query_

  store.commit('setAppTitle', processedQuery.value)
  checkSearchCache(payload)
}, { deep: true })

onMounted(() => {
  query.value = String(route.params.query ?? '')
  store.commit('setAppTitle', processedQuery.value)

  searchSettings.value = buildSearchSettings(route.query)

  const payload = {
    query: processedQuery.value,
    searchSettings: searchSettings.value
  }

  checkSearchCache(payload)
})

function updateSearchHistoryEntry() {
  const persistentSearchHistoryPayload = {
    _id: processedQuery.value,
    lastUpdatedAt: Date.now()
  }

  store.dispatch('updateSearchHistoryEntry', persistentSearchHistoryPayload)
}

function checkSearchCache(payload) {
  if (payload.query.length > SEARCH_CHAR_LIMIT) {
    console.warn(`Search character limit is: ${SEARCH_CHAR_LIMIT}`)
    showToast(t('Search character limit', { searchCharacterLimit: SEARCH_CHAR_LIMIT }))
    return
  }

  const sameSearch = sessionSearchHistory.value.filter((search) => {
    return search.query === payload.query && searchFiltersMatch(payload.searchSettings, search.searchSettings)
  })

  if (sameSearch.length > 0) {
    replaceShownResults(sameSearch[0])
  } else {
    isLoading.value = true
    searchSettings.value = payload.searchSettings
    performSearchBilibili(payload, { resetSearchPage: true })
  }

  if (rememberSearchHistory.value) {
    updateSearchHistoryEntry()
  }
}

async function performSearchBilibili(payload, options = { resetSearchPage: false }) {
  if (options.resetSearchPage) {
    searchPage.value = 1
    hasMoreResults.value = false
  }

  if (searchPage.value === 1) {
    isLoading.value = true
  }

  try {
    const data = await searchBilibili(payload.query, {
      searchType: payload.searchSettings.type || 'video',
      order: payload.searchSettings.prioritize || 'totalrank',
      duration: payload.searchSettings.duration || '0',
      page: searchPage.value
    })

    const results = Array.isArray(data?.results) ? data.results : []

    if (searchPage.value !== 1) {
      shownResults.value = shownResults.value.concat(results)
    } else {
      shownResults.value = results
    }

    lastSearchHasSomeValidResults.value = results.length > 0
    hasMoreResults.value = Boolean(data?.hasMore) && results.length > 0

    isLoading.value = false

    const fetchedPage = searchPage.value
    searchPage.value += 1

    const historyPayload = {
      query: payload.query,
      data: shownResults.value,
      searchSettings: searchSettings.value,
      searchPage: searchPage.value,
      hasMoreResults: hasMoreResults.value,
      lastSearchHasSomeValidResults: lastSearchHasSomeValidResults.value,
    }

    store.commit('addToSessionSearchHistory', historyPayload)

    updateSubscriptionDetails(results)

    if (fetchedPage > 1 && !hasMoreResults.value && shownResults.value.length > 0) {
      showToast(t('Search Filters.There are no more results for this search'))
    }
  } catch (err) {
    console.error(err)

    const errorMessage = t('Video.Bilibili Error')
    showToast(`${errorMessage}: ${err}`, 10000, () => {
      copyToClipboard(err)
    })

    isLoading.value = false
  }
}

async function nextPage() {
  if (isNextPageLoading.value || !hasMoreResults.value) {
    return
  }

  isNextPageLoading.value = true

  const payload = {
    query: processedQuery.value,
    searchSettings: searchSettings.value
  }

  showToast(t('Search Filters["Fetching results. Please wait"]'))
  await performSearchBilibili(payload)

  isNextPageLoading.value = false
}

function replaceShownResults(history) {
  query.value = history.query
  shownResults.value = history.data
  searchSettings.value = history.searchSettings
  lastSearchHasSomeValidResults.value = Boolean(history.lastSearchHasSomeValidResults)
  hasMoreResults.value = Boolean(history.hasMoreResults)

  if (typeof history.searchPage !== 'undefined') {
    searchPage.value = history.searchPage
  }

  isLoading.value = false
}

/**
 * @param {any} item
 * @returns {string[]}
 */
function getBangumiMeta(item) {
  const parts = []
  if (item.areas) {
    parts.push(item.areas)
  }
  if (item.styles) {
    parts.push(item.styles)
  }
  if (item.score) {
    parts.push(String(item.score))
  }
  return parts
}

/**
 * @param {any} item
 */
function openBangumi(item) {
  const targetUrl = item.url || (item.seasonId ? `https://www.bilibili.com/bangumi/play/ss${item.seasonId}` : 'https://www.bilibili.com/')
  openExternalLink(targetUrl)
}

/**
 * @param {any[]} results
 */
function updateSubscriptionDetails(results) {
  /** @type {Set<string>} */
  const subscribedChannelIds = store.getters.getSubscribedChannelIdSet

  const channels = []

  for (const result of results) {
    const channelId = result?.id ?? result?.authorId
    if (result?.type !== 'channel' || !channelId || !subscribedChannelIds.has(channelId)) {
      continue
    }

    const thumb = result.thumbnail ?? result.authorThumbnails?.[0]?.url
    channels.push({
      channelId,
      channelName: result.name ?? result.author,
      channelThumbnailUrl: thumb ? fixUrl(thumb) : undefined
    })
  }

  if (channels.length === 1) {
    store.dispatch('updateSubscriptionDetails', channels[0])
  } else if (channels.length > 1) {
    store.dispatch('batchUpdateSubscriptionDetails', channels)
  }
}
</script>

<style scoped src="./SearchPage.css" />
<style scoped>
.bangumiList {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 16px;
  margin-block: 12px;
}

.bangumiCard {
  display: flex;
  gap: 14px;
  padding: 12px;
  border-radius: 8px;
  background-color: var(--bg-color);
}

.bangumiCoverWrapper {
  flex: 0 0 110px;
  aspect-ratio: 3 / 4;
  border-radius: 6px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: var(--side-nav-color);
}

.bangumiCover {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.bangumiCoverPlaceholder {
  font-size: 2rem;
  color: var(--tertiary-text-color);
}

.bangumiInfo {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-inline-size: 0;
  gap: 6px;
}

.bangumiTitle {
  margin: 0;
  font-size: 1.05em;
  color: var(--primary-text-color);
}

.bangumiMeta {
  margin: 0;
  font-size: 0.85em;
  color: var(--tertiary-text-color);
}

.bangumiDescription {
  margin: 0;
  font-size: 0.85em;
  color: var(--secondary-text-color);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.bangumiActions {
  margin-block-start: auto;
  padding-block-start: 6px;
}
</style>
