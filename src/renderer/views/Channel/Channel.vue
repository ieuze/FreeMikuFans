<template>
  <div>
    <FtLoader
      v-if="isLoading && !errorMessage"
      :fullscreen="true"
    />
    <ChannelDetails
      v-else
      :id="id"
      :name="channelName"
      :banner-url="bannerUrl"
      :has-error-message="!!errorMessage"
      :thumbnail-url="thumbnailUrl"
      :sub-count="subCount"
      :show-share-menu="showShareMenu"
      :show-search-bar="showSearchBar"
      :is-subscribed="isSubscribed"
      :visible-tabs="tabInfoValues"
      :current-tab="currentTab"
      :query="lastSearchQuery"
      class="card channelDetails"
      @change-tab="changeTab"
      @search="newSearchWithStatePersist"
      @subscribed="handleSubscription"
    />
    <FtCard
      v-if="!isLoading && !errorMessage"
      class="card"
    >
      <ChannelAbout
        v-if="currentTab === 'about'"
        id="aboutPanel"
        :description="description"
        :videos="videoCount"
        :subscribers="subCount"
        :official-title="officialTitle"
        :external-links="channelAboutLinks"
      />
      <div class="select-container">
        <FtSelect
          v-show="currentTab === 'videos' && (showFetchMoreButton || filteredVideos.length > 1)"
          :value="videoSortBy"
          :select-names="videoSelectNames"
          :select-values="VIDEO_SELECT_VALUES"
          :placeholder="$t('Global.Sort By')"
          :icon="getIconForSortPreference(videoSortBy)"
          @change="videoSortBy = $event"
        />
      </div>
      <FtLoader
        v-if="isCurrentTabLoading"
      />
      <div
        v-if="currentTab !== 'about' && !isCurrentTabLoading"
        class="elementList"
      >
        <FtElementList
          v-show="currentTab === 'videos'"
          id="videoPanel"
          :data="filteredVideos"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="videosTab"
        />
        <FtFlexBox
          v-if="currentTab === 'videos' && latestVideos.length === 0 && showFetchMoreButton"
        >
          <p class="message">
            {{ $t("Channel.Videos.This channel has videos but none could be displayed, try fetching more") }}
          </p>
        </FtFlexBox>
        <FtElementList
          v-if="!hideChannelPlaylists && currentTab === 'playlists'"
          id="playlistPanel"
          :data="latestPlaylists"
          data-type="playlist"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="playlistsTab"
        />
        <FtFlexBox
          v-if="!hideChannelPlaylists && currentTab === 'playlists' && latestPlaylists.length === 0"
        >
          <p class="message">
            {{ $t("Channel.Playlists.This channel does not currently have any playlists") }}
          </p>
        </FtFlexBox>
        <FtElementList
          v-show="currentTab === 'search'"
          :data="searchResults"
          :use-channels-hidden-preference="false"
        />
        <FtFlexBox
          v-if="currentTab === 'search' && !isSearchTabLoading && searchResults.length === 0"
        >
          <p class="message">
            {{ $t("Channel.Your search results have returned 0 results") }}
          </p>
        </FtFlexBox>
        <FtAutoLoadNextPageWrapper
          v-if="showFetchMoreButton && !isFetchMoreLoading"
          @load-next-page="handleFetchMore"
        >
          <div
            class="getNextPage"
            role="button"
            tabindex="0"
            @click="handleFetchMore"
            @keydown.enter.space.prevent="handleFetchMore"
          >
            <FontAwesomeIcon :icon="['fas', 'search']" /> {{ $t("Search Filters.Fetch more results") }}
          </div>
        </FtAutoLoadNextPageWrapper>
      </div>
    </FtCard>
    <FtCard
      v-if="errorMessage"
      class="card"
    >
      <p>
        {{ errorMessage }}
      </p>
    </FtCard>
  </div>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import autolinker from 'autolinker'
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from 'vue-router'

import ChannelAbout from '../../components/ChannelAbout/ChannelAbout.vue'
import ChannelDetails from '../../components/ChannelDetails/ChannelDetails.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'

import store from '../../store/index'

import {
  copyToClipboard,
  showToast,
  getIconForSortPreference,
  removeFromArrayIfExists
} from '../../helpers/utils'
import {
  fixUrl,
  getBilibiliChannelInfo,
  getBilibiliChannelVideos,
  getBilibiliChannelCollections,
  searchBilibiliChannelVideos
} from '../../helpers/api/bilibili'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

let skipRouteChangeWatcherOnce = false
let autoRefreshOnSortByChangeEnabled = false

const isLoading = ref(true)
const isVideosLoading = ref(false)
const isPlaylistsLoading = ref(false)
const isSearchTabLoading = ref(false)
const isFetchMoreLoading = ref(false)
const currentTab = ref('videos')

const isCurrentTabLoading = computed(() => {
  switch (currentTab.value) {
    case 'videos':
      return isVideosLoading.value
    case 'playlists':
      return isPlaylistsLoading.value
    case 'search':
      return isSearchTabLoading.value
    default:
      return false
  }
})

const id = ref('')
const channelName = ref('')
const bannerUrl = ref(null)
const thumbnailUrl = ref('')
const subCount = ref(null)
const description = ref('')
const videoCount = ref(null)
const officialTitle = ref('')
/** @type {import('vue').ShallowRef<{ title: string, url: string, displayUrl: string, iconUrl: string, openExternal?: boolean }[]>} */
const channelAboutLinks = shallowRef([])

const errorMessage = ref('')
const showSearchBar = ref(true)
const showShareMenu = ref(true)

const VIDEO_SELECT_VALUES = ['newest', 'popular']
const videoSelectNames = computed(() => [
  t('Channel.Videos.Sort Types.Newest'),
  t('Channel.Videos.Sort Types.Most Popular'),
])

const channelTabs = shallowRef([
  'videos',
  'playlists',
  'about'
])

const activeProfile = computed(() => store.getters.getActiveProfile)

const subscriptionInfo = computed(() => {
  return activeProfile.value.subscriptions.find((channel) => {
    return channel.id === id.value
  }) ?? null
})

const isSubscribed = computed(() => subscriptionInfo.value !== null)

/** @type {import('vue').ComputedRef<boolean>} */
const isSubscribedInAnyProfile = computed(() => {
  return store.getters.getSubscribedChannelIdSet.has(id.value)
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelPlaylists = computed(() => store.getters.getHideChannelPlaylists)

/** @type {import('vue').ComputedRef<boolean>} */
const hideWatchedSubs = computed(() => store.getters.getHideWatchedSubs)

const tabInfoValues = computed(() => {
  const values = [...channelTabs.value]

  if (hideChannelPlaylists.value) {
    removeFromArrayIfExists(values, 'playlists')
  }

  return values
})

const latestVideos = shallowRef([])
const videoHasNext = ref(false)
const videoNextAid = ref(null)
const videoSortBy = ref('newest')

const latestPlaylists = shallowRef([])
const playlistsHasMore = ref(false)
let playlistsPage = 1
let playlistsLoaded = false

let searchPage = 1
const lastSearchQuery = ref('')
const searchResults = shallowRef([])
const searchHasMore = ref(false)

const filteredVideos = computed(() => {
  if (hideWatchedSubs.value) {
    return filterWatchedArray(latestVideos.value)
  } else {
    return latestVideos.value
  }
})

watch(videoSortBy, () => {
  if (!autoRefreshOnSortByChangeEnabled) { return }

  latestVideos.value = []
  videoHasNext.value = false
  videoNextAid.value = null
  fetchChannelVideos(false)
})

watch(currentTab, (tab) => {
  if (tab === 'playlists' && !playlistsLoaded && !hideChannelPlaylists.value && !isLoading.value && !errorMessage.value) {
    fetchChannelCollections(false)
  }
})

watch(route, () => {
  if (skipRouteChangeWatcherOnce) {
    skipRouteChangeWatcherOnce = false
    return
  }

  const nextId = route.params.id
  if (!nextId) {
    return
  }

  if (nextId === id.value) {
    const requestedTab = route.params.currentTab
    if (requestedTab && requestedTab !== currentTab.value && tabInfoValues.value.includes(requestedTab)) {
      currentTab.value = requestedTab
    }
    return
  }

  resetChannelState(nextId)
  loadChannel()
}, { deep: true })

onMounted(async () => {
  resetChannelState(route.params.id)
  await loadChannel()

  const oldQuery = route.query.searchQueryText ?? ''
  if (oldQuery !== '' && !errorMessage.value) {
    newSearch(oldQuery)
  }
})

/**
 * @param {string} nextId
 */
function resetChannelState(nextId) {
  autoRefreshOnSortByChangeEnabled = false
  isLoading.value = true
  isVideosLoading.value = false
  isPlaylistsLoading.value = false
  isSearchTabLoading.value = false
  isFetchMoreLoading.value = false

  id.value = nextId
  channelName.value = ''
  bannerUrl.value = null
  thumbnailUrl.value = ''
  subCount.value = null
  description.value = ''
  videoCount.value = null
  officialTitle.value = ''
  channelAboutLinks.value = []

  latestVideos.value = []
  videoHasNext.value = false
  videoNextAid.value = null
  videoSortBy.value = 'newest'

  latestPlaylists.value = []
  playlistsHasMore.value = false
  playlistsPage = 1
  playlistsLoaded = false

  searchPage = 1
  lastSearchQuery.value = ''
  searchResults.value = []
  searchHasMore.value = false

  showSearchBar.value = true
  showShareMenu.value = true
  errorMessage.value = ''
  currentTab.value = currentOrFirstTab(route.params.currentTab)
}

async function loadChannel() {
  if (!id.value || id.value === '@@@') {
    showShareMenu.value = false
    setErrorMessage(t('Channel.This channel does not exist'))
    return
  }

  await getChannelInfoBilibili().finally(() => {
    autoRefreshOnSortByChangeEnabled = true
  })
}

/**
 * @param {string | undefined} tab
 */
function currentOrFirstTab(tab) {
  return tabInfoValues.value.includes(tab) ? tab : tabInfoValues.value[0]
}

async function getChannelInfoBilibili() {
  isLoading.value = true
  isVideosLoading.value = true
  const expectedId = id.value
  const expectedSort = videoSortBy.value
  const initialOrder = expectedSort === 'popular' ? 'click' : 'pubdate'

  // Fire channel profile (`card`) and initial uploads (`archive/cursor`) in parallel
  const infoPromise = getBilibiliChannelInfo(expectedId)
  const initialVideosPromise = getBilibiliChannelVideos(expectedId, {
    order: initialOrder,
    cursorAid: null,
  })
    .then(response => ({ ok: true, response }))
    .catch(err => ({ ok: false, err }))

  try {
    const info = await infoPromise
    if (expectedId !== id.value) {
      return
    }

    const name = info.name || subscriptionInfo.value?.name || id.value
    const avatar = info.thumbnail ? fixUrl(info.thumbnail) : (subscriptionInfo.value?.thumbnail ? fixUrl(subscriptionInfo.value.thumbnail) : '')
    const banner = info.banner ? fixUrl(info.banner) : null

    channelName.value = name
    store.commit('setAppTitle', name)
    thumbnailUrl.value = avatar
    bannerUrl.value = banner
    subCount.value = typeof info.subscribers === 'number' ? info.subscribers : null
    description.value = info.description ? autolinker.link(info.description) : ''
    videoCount.value = typeof info.videoCount === 'number' ? info.videoCount : null
    officialTitle.value = info.officialTitle || ''
    channelAboutLinks.value = [
      {
        title: t('Share.Open in Bilibili'),
        url: `https://space.bilibili.com/${id.value}`,
        displayUrl: `space.bilibili.com/${id.value}`,
        iconUrl: '',
        openExternal: true,
      }
    ]
    errorMessage.value = ''

    store.dispatch('updateSubscriptionDetails', {
      channelThumbnailUrl: avatar,
      channelName: name,
      channelId: id.value,
    })

    channelTabs.value = ['videos', 'playlists', 'about']
    currentTab.value = currentOrFirstTab(route.params.currentTab)
    showSearchBar.value = true
    isLoading.value = false

    finalizeInitialChannelVideos(initialVideosPromise, expectedId, expectedSort)

    if (currentTab.value === 'playlists' && !hideChannelPlaylists.value) {
      fetchChannelCollections(false)
    }
  } catch (err) {
    if (expectedId !== id.value) {
      return
    }

    isVideosLoading.value = false
    setErrorMessage(err?.message || String(err))
    console.error(err)
    showToast(`${t('Video.Bilibili Error')}: ${err}`, 10000, () => {
      copyToClipboard(String(err))
    })
  }
}

/**
 * Apply channel videos API response to reactive state and subscription cache.
 * @param {{ videos?: any[], hasNext?: boolean, nextAid?: string | null } | null | undefined} response
 * @param {{ loadMore: boolean, expectedId: string, expectedSort: string }} ctx
 */
function applyChannelVideosResponse(response, { loadMore, expectedId, expectedSort }) {
  const videos = Array.isArray(response?.videos) ? response.videos : []

  if (loadMore) {
    latestVideos.value = latestVideos.value.concat(videos)
  } else {
    latestVideos.value = videos
  }

  videoHasNext.value = Boolean(response?.hasNext)
  videoNextAid.value = response?.nextAid ?? null

  if (isSubscribedInAnyProfile.value && !loadMore && latestVideos.value.length > 0 && expectedSort === 'newest') {
    store.dispatch('updateSubscriptionVideosCacheByChannel', {
      channelId: expectedId,
      videos: latestVideos.value
    })
  }
}

/**
 * Consume the parallel initial `getBilibiliChannelVideos` promise after channel profile resolves.
 * @param {Promise<{ ok: true, response: any } | { ok: false, err: any }>} videosPromise
 * @param {string} expectedId
 * @param {string} expectedSort
 */
async function finalizeInitialChannelVideos(videosPromise, expectedId, expectedSort) {
  try {
    const result = await videosPromise
    if (expectedId !== id.value || expectedSort !== videoSortBy.value) {
      return
    }
    if (result.ok) {
      applyChannelVideosResponse(result.response, { loadMore: false, expectedId, expectedSort })
    } else {
      console.error(result.err)
      showToast(`${t('Video.Bilibili Error')}: ${result.err}`, 10000, () => {
        copyToClipboard(String(result.err))
      })
    }
  } finally {
    if (expectedId === id.value && expectedSort === videoSortBy.value) {
      isVideosLoading.value = false
    }
  }
}

/**
 * @param {boolean} loadMore
 */
async function fetchChannelVideos(loadMore = false) {
  const expectedId = id.value
  const expectedSort = videoSortBy.value

  if (!loadMore) {
    isVideosLoading.value = true
  }

  try {
    const order = expectedSort === 'popular' ? 'click' : 'pubdate'
    const cursorAid = loadMore ? videoNextAid.value : null
    const response = await getBilibiliChannelVideos(expectedId, { order, cursorAid })

    if (expectedId !== id.value || expectedSort !== videoSortBy.value) {
      return
    }

    applyChannelVideosResponse(response, { loadMore, expectedId, expectedSort })
  } catch (err) {
    console.error(err)
    showToast(`${t('Video.Bilibili Error')}: ${err}`, 10000, () => {
      copyToClipboard(String(err))
    })
  } finally {
    if (expectedId === id.value && expectedSort === videoSortBy.value) {
      isVideosLoading.value = false
    }
  }
}

/**
 * @param {boolean} loadMore
 */
async function fetchChannelCollections(loadMore = false) {
  const expectedId = id.value

  if (!loadMore) {
    playlistsPage = 1
    isPlaylistsLoading.value = true
  }

  try {
    const response = await getBilibiliChannelCollections(expectedId, playlistsPage)

    if (expectedId !== id.value) {
      return
    }

    const playlists = Array.isArray(response?.playlists) ? response.playlists : []

    if (loadMore) {
      latestPlaylists.value = latestPlaylists.value.concat(playlists)
    } else {
      latestPlaylists.value = playlists
    }

    playlistsLoaded = true
    playlistsHasMore.value = Boolean(response?.hasMore)
    playlistsPage++
  } catch (err) {
    console.error(err)
    showToast(`${t('Video.Bilibili Error')}: ${err}`, 10000, () => {
      copyToClipboard(String(err))
    })
  } finally {
    if (expectedId === id.value) {
      isPlaylistsLoading.value = false
    }
  }
}

/**
 * @param {boolean} loadMore
 */
async function searchChannelBilibili(loadMore = false) {
  const expectedId = id.value
  const expectedQuery = lastSearchQuery.value

  if (!loadMore) {
    isSearchTabLoading.value = true
  }

  try {
    const response = await searchBilibiliChannelVideos(expectedId, expectedQuery, searchPage)

    if (expectedId !== id.value || expectedQuery !== lastSearchQuery.value) {
      return
    }

    const videos = Array.isArray(response?.videos) ? response.videos : []

    if (loadMore) {
      searchResults.value = searchResults.value.concat(videos)
    } else {
      searchResults.value = videos
    }

    searchHasMore.value = Boolean(response?.hasMore)
    searchPage++
  } catch (err) {
    console.error(err)
    showToast(`${t('Video.Bilibili Error')}: ${err}`, 10000, () => {
      copyToClipboard(String(err))
    })
  } finally {
    if (expectedId === id.value && expectedQuery === lastSearchQuery.value) {
      isSearchTabLoading.value = false
    }
  }
}

/**
 * @param {string} query
 */
function newSearch(query) {
  const trimmed = query.trim()

  if (trimmed === '') {
    lastSearchQuery.value = ''
    searchResults.value = []
    searchHasMore.value = false
    if (currentTab.value === 'search') {
      changeTab('videos')
    }
    return
  }

  lastSearchQuery.value = trimmed
  searchPage = 1
  searchHasMore.value = false
  searchResults.value = []
  changeTab('search')
  searchChannelBilibili(false)
}

/**
 * @param {string} query
 */
function newSearchWithStatePersist(query) {
  saveStateInRouter(query)
  newSearch(query)
}

/**
 * @param {string} query
 */
async function saveStateInRouter(query) {
  skipRouteChangeWatcherOnce = true

  let location

  if (query.trim() === '') {
    location = { path: `/channel/${id.value}` }
  } else {
    location = {
      path: `/channel/${id.value}`,
      query: {
        searchQueryText: query.trim(),
      }
    }
  }

  try {
    await router.replace(location)
  } catch (failure) {
    if (isNavigationFailure(failure, NavigationFailureType.duplicated)) {
      return
    }

    throw failure
  } finally {
    skipRouteChangeWatcherOnce = false
  }
}

/**
 * @param {string} message
 */
function setErrorMessage(message) {
  isLoading.value = false
  errorMessage.value = message
  channelName.value = subscriptionInfo.value?.name || id.value
  thumbnailUrl.value = subscriptionInfo.value?.thumbnail ? fixUrl(subscriptionInfo.value.thumbnail) : ''
  bannerUrl.value = null
  subCount.value = null
}

const showFetchMoreButton = computed(() => {
  switch (currentTab.value) {
    case 'videos':
      return videoHasNext.value && videoNextAid.value != null
    case 'playlists':
      return playlistsHasMore.value
    case 'search':
      return searchHasMore.value
    default:
      return false
  }
})

async function handleFetchMore() {
  if (isFetchMoreLoading.value) { return }

  isFetchMoreLoading.value = true

  try {
    switch (currentTab.value) {
      case 'videos':
        await fetchChannelVideos(true)
        break
      case 'playlists':
        await fetchChannelCollections(true)
        break
      case 'search':
        await searchChannelBilibili(true)
        break
      default:
        console.error(currentTab.value)
    }
  } finally {
    isFetchMoreLoading.value = false
  }
}

/**
 * @param {string} tab
 */
function changeTab(tab) {
  // `newTabNode` can be `null` when `tab` === "search"
  const newTabNode = document.getElementById(`${tab}Tab`)
  currentTab.value = tab

  if (newTabNode != null) {
    newTabNode.focus()
  }
}

function handleSubscription() {
  if (videoSortBy.value === 'newest' && latestVideos.value.length > 0) {
    store.dispatch('updateSubscriptionVideosCacheByChannel', {
      channelId: id.value,
      videos: latestVideos.value
    })
  }
}

/**
 * @param {any[]} videos
 */
function filterWatchedArray(videos) {
  const historyCache = store.getters.getHistoryCacheById
  return videos.filter(video => historyCache[video.videoId] === undefined)
}
</script>

<style scoped src="./Channel.css" />
