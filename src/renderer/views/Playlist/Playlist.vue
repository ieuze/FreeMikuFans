<template>
  <div
    :class="{
      [listType]: true,
      playlistInEditMode,
      draggingPlaylist: isVideoDragging,
      hasNoPlaylistDescription: !playlistDescription,
      oneOrFewer: shownVideoCount < 2
    }"
    class="playlistPage"
  >
    <FtLoader
      v-if="isLoading"
      :fullscreen="true"
    />
    <template
      v-else
    >
      <div
        class="playlistInfoContainer"
        :class="{
          promptOpen,
        }"
      >
        <PlaylistInfo
          :id="playlistId"
          :first-video-id="firstVideoId"
          :first-video-playlist-item-id="firstVideoPlaylistItemId"
          :playlist-thumbnail="playlistThumbnail"
          :title="playlistTitle"
          :channel-name="channelName"
          :channel-thumbnail="channelThumbnail"
          :channel-id="channelId"
          :last-updated="lastUpdated"
          :description="playlistDescription"
          :video-count="shownVideoCount"
          :videos="shownPlaylistItems"
          :sorted-videos="sortedPlaylistItems"
          :view-count="viewCount"
          :total-playlist-duration="totalPlaylistDuration"
          :is-duration-approximate="isDurationApproximate"
          :info-source="infoSource"
          :is-unviewable="isUnviewable"
          :more-video-data-available="moreVideoDataAvailable"
          :search-video-mode-allowed="isUserPlaylistRequested && shownVideoCount > 1"
          :search-query-text="searchQueryTextRequested"
          :theme="listType === 'list' ? 'base' : 'top-bar'"
          class="playlistInfo"
          @dragstart.prevent
          @enter-edit-mode="playlistInEditMode = true"
          @exit-edit-mode="playlistInEditMode = false"
          @search-video-query-change="handleVideoSearchQueryChange"
          @prompt-open="promptOpen = true"
          @prompt-close="promptOpen = false"
        />
      </div>

      <FtCard
        class="playlistItemsCard"
      >
        <template
          v-if="shownPlaylistItems.length > 0"
        >
          <FtSelect
            v-if="isUserPlaylistRequested && shownPlaylistItems.length > 1"
            class="sortSelect"
            :value="sortOrder"
            :select-names="sortBySelectNames"
            :select-values="SORT_BY_SELECT_VALUES"
            :placeholder="t('Global.Sort By')"
            :icon="sortOrderIcon"
            @change="updateUserPlaylistSortOrder"
          />
          <div
            v-if="visiblePlaylistItems.length > 0"
            @dragstart="startPlaylistDrag"
            @dragenter="previewPlaylistDrag"
            @dragover="acceptPlaylistDrag"
            @drop="dropPlaylistDrag"
          >
            <FtElementList
              v-if="listType === 'grid'"
              :data="visiblePlaylistItems"
              display="grid"
              :playlist-id="playlistId"
              :playlist-type="infoSource"
              :show-video-with-last-viewed-playlist="true"
              :use-channels-hidden-preference="false"
              :hide-forbidden-titles="false"
              :always-show-add-to-playlist-button="true"
              :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
              :can-move-video-up="canMoveVideos"
              :can-move-video-down="canMoveVideos"
              :playlist-items-length="shownPlaylistItems.length"
              :can-remove-from-playlist="isUserPlaylistRequested"
              :dragged-video="draggedVideo"
              :is-video-dragging="isVideoDragging"
              :video-dragging-possible="videoDraggingPossible"
              @move-video-up="moveVideoUp"
              @move-video-down="moveVideoDown"
              @move-video-to-the-top="moveVideoToTheTop"
              @move-video-to-the-bottom="moveVideoToTheBottom"
              @remove-from-playlist="removeVideoFromPlaylist"
            />
            <TransitionGroup
              v-else
              name="playlistItem"
              tag="span"
              class="playlistItems"
            >
              <FtListVideoNumbered
                v-for="(item, index) in visiblePlaylistItems"
                :key="`${item.videoId}-${item.playlistItemId || index}`"
                class="playlistItem"
                :data="item"
                :data-playlist-drag-index="index"
                :playlist-id="playlistId"
                :playlist-type="infoSource"
                :playlist-index="playlistInVideoSearchMode ? shownPlaylistItems.findIndex(i => i === item) : index"
                :playlist-item-id="item.playlistItemId"
                appearance="result"
                :always-show-add-to-playlist-button="true"
                :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
                :can-move-video-up="index > 0 && canMoveVideos"
                :can-move-video-down="index < shownPlaylistItems.length - 1 && canMoveVideos"
                :can-remove-from-playlist="isUserPlaylistRequested"
                :video-index="playlistInVideoSearchMode ? shownPlaylistItems.findIndex(i => i === item) : index"
                :initial-visible-state="index < 10"
                :dragged-video="draggedVideo"
                :is-sort-order-custom="isSortOrderCustom"
                :is-video-dragging="isVideoDragging"
                @move-video-up="moveVideoUp"
                @move-video-down="moveVideoDown"
                @move-video-to-the-top="moveVideoToTheTop"
                @move-video-to-the-bottom="moveVideoToTheBottom"
                @remove-from-playlist="removeVideoFromPlaylist"
              />
            </TransitionGroup>
            <FtAutoLoadNextPageWrapper
              v-if="moreVideoDataAvailable && !isLoadingMore"
              @load-next-page="getNextPage"
            >
              <FtFlexBox>
                <FtButton
                  :label="t('Subscriptions.Load More Videos')"
                  background-color="var(--primary-color)"
                  text-color="var(--text-with-main-color)"
                  @click="getNextPage"
                />
              </FtFlexBox>
            </FtAutoLoadNextPageWrapper>
            <div
              v-if="isLoadingMore"
              class="loadNextPageWrapper"
            >
              <FtLoader />
            </div>
          </div>
          <FtFlexBox
            v-else
          >
            <p class="message">
              {{ t("User Playlists['Empty Search Message']") }}
            </p>
          </FtFlexBox>
        </template>
        <FtFlexBox
          v-else-if="isUnviewable"
        >
          <p class="message">
            {{ t("User Playlists['This playlist is private or does not exist.']") }}
          </p>
        </FtFlexBox>
        <FtFlexBox
          v-else
        >
          <p class="message">
            {{ t("User Playlists['This playlist currently has no videos.']") }}
          </p>
        </FtFlexBox>
      </FtCard>
    </template>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isNavigationFailure, NavigationFailureType, onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'

import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import PlaylistInfo from '../../components/PlaylistInfo/PlaylistInfo.vue'
import FtListVideoNumbered from '../../components/FtListVideoNumbered/FtListVideoNumbered.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'

import store from '../../store/index'
import { DRAG_SCROLL, getVerticalScrollSpeed, useDragScroll, usePlaylistReorder } from '../../composables/playlistDrag'

import {
  fixUrl,
  getBilibiliSeasonPlaylist,
  getBilibiliSeriesPlaylist,
} from '../../helpers/api/bilibili'
import {
  copyToClipboard,
  debounce,
  getIconForSortPreference,
  showToast,
  deepCopy,
  throttle,
} from '../../helpers/utils'
import { getSortedPlaylistItems, videoDurationPresent, videoDurationWithFallback, SORT_BY_VALUES } from '../../helpers/playlists'
import { MOBILE_WIDTH_THRESHOLD, PLAYLIST_HEIGHT_FORCE_LIST_THRESHOLD } from '../../../constants'

const { locale, t } = useI18n()
const route = useRoute()
const router = useRouter()

const isLoading = ref(true)
const playlistTitle = ref('')
const playlistDescription = ref('')
const firstVideoId = ref('')
const firstVideoPlaylistItemId = ref('')
const playlistThumbnail = ref('')
const viewCount = ref(0)
const videoCount = ref(0)
/** @type {import('vue').Ref<string | undefined>} */
const lastUpdated = ref(undefined)
const channelName = ref('')
const channelThumbnail = ref('')
const channelId = ref('')
const infoSource = ref('user')
const isUnviewable = ref(false)
const playlistItems = ref([])
/** @type {import('vue').Ref<any[] | null>} */
const tempShownPlaylistItems = shallowRef(null)
const dragOrder = computed({
  get: () => tempShownPlaylistItems.value ?? playlistItems.value,
  set: order => { tempShownPlaylistItems.value = order }
})
const { draggedItem: draggedVideo, draggedIndex, startReorder, previewReorder, finishReorder } = usePlaylistReorder(dragOrder)
const isVideoDragging = computed(() => draggedVideo.value !== null)
const userPlaylistVisibleLimit = ref(100)
const remotePage = ref(1)
const hasMoreRemoteVideos = ref(false)
const isLoadingMore = ref(false)
const playlistInEditMode = ref(false)
const forceListView = ref(false)
let alreadyShownNotice = false
const videoSearchQuery = ref('')
const promptOpen = ref(false)
/** @type {import('vue').Ref<string[]>} */
const toBeDeletedPlaylistItemIds = ref([])
/** @type {import('vue').Ref<string[]>} */
const videosWithPlaylistToUnset = ref([])
/** @type {AbortController | null} */
let undoToastAbortController = null

/**
 * @param {string | undefined} rawId
 * @returns {{ kind: 'bili_season' | 'bili_series', mid: string, collectionId: string } | null}
 */
function parseBilibiliPlaylistId(rawId) {
  if (typeof rawId !== 'string') {
    return null
  }

  const seasonMatch = /^season:(\d+):(\d+)$/.exec(rawId)
  if (seasonMatch) {
    return { kind: 'bili_season', mid: seasonMatch[1], collectionId: seasonMatch[2] }
  }

  const seriesMatch = /^series:(\d+):(\d+)$/.exec(rawId)
  if (seriesMatch) {
    return { kind: 'bili_series', mid: seriesMatch[1], collectionId: seriesMatch[2] }
  }

  return null
}

/**
 * @param {any} video
 */
function normalizePlaylistVideo(video) {
  if (!video || typeof video !== 'object') {
    return video
  }

  if (Array.isArray(video.videoThumbnails) && video.videoThumbnails.length > 0) {
    const thumbUrl = video.videoThumbnails[0]?.url
    if (typeof thumbUrl === 'string' && thumbUrl.length > 0) {
      return {
        ...video,
        videoThumbnails: [{ ...video.videoThumbnails[0], url: fixUrl(thumbUrl) }],
      }
    }
  }

  return video
}

/** @type {import('vue').ComputedRef<string>} */
const userPlaylistSortOrder = computed(() => store.getters.getUserPlaylistSortOrder)

const sortOrder = computed(() => isUserPlaylistRequested.value ? userPlaylistSortOrder.value : SORT_BY_VALUES.Custom)

const playlistId = computed(() => route.params.id)

const parsedRemotePlaylist = computed(() => parseBilibiliPlaylistId(playlistId.value))

/** @type {import('vue').ComputedRef<'grid' | 'list'>} */
const listType = computed(() => isUserPlaylistRequested.value && !forceListView.value ? store.getters.getListType : 'list')

/** @type {import('vue').ComputedRef<boolean>} */
const userPlaylistsReady = computed(() => store.getters.getPlaylistsReady)

const isUserPlaylistRequested = computed(() => {
  if (route.query.playlistType === 'user') {
    return true
  }

  if (parsedRemotePlaylist.value !== null) {
    return false
  }

  return Boolean(playlistId.value && store.getters.getPlaylist(playlistId.value))
})

const selectedUserPlaylist = computed(() => {
  const playlistId_ = playlistId.value

  if (
    !isUserPlaylistRequested.value ||
    playlistId_ == null ||
    playlistId_ === ''
  ) {
    return null
  }

  return store.getters.getPlaylist(playlistId_)
})

/** @type {import('vue').ComputedRef<number | undefined>} */
const selectedUserPlaylistLastUpdatedAt = computed(() => selectedUserPlaylist.value?.lastUpdatedAt)

/** @type {import('vue').ComputedRef<any[]>} */
const selectedUserPlaylistVideos = computed(() => selectedUserPlaylist.value?.videos ?? [])

const selectedUserPlaylistVideoCount = computed(() => selectedUserPlaylistVideos.value.length)

const moreVideoDataAvailable = computed(() => {
  if (isUserPlaylistRequested.value) {
    return userPlaylistVisibleLimit.value < sometimesFilteredUserPlaylistItems.value.length
  }

  return hasMoreRemoteVideos.value
})

const processedVideoSearchQuery = computed(() => videoSearchQuery.value.trim().toLowerCase())

const playlistInVideoSearchMode = computed(() => processedVideoSearchQuery.value !== '')

/** @type {import('vue').ComputedRef<string>} */
const searchQueryTextRequested = computed(() => route.query.searchQueryText ?? '')
const searchQueryTextPresent = computed(() => {
  const searchQueryText = searchQueryTextRequested.value
  return typeof searchQueryText === 'string' && searchQueryText !== ''
})

/** @type {import('vue').ComputedRef<string | undefined>} */
const quickBookmarkPlaylistId = computed(() => store.getters.getQuickBookmarkTargetPlaylistId)

const quickBookmarkButtonEnabled = computed(() => {
  if (selectedUserPlaylist.value == null) { return true }

  return selectedUserPlaylist.value?._id !== quickBookmarkPlaylistId.value
})

const sometimesFilteredUserPlaylistItems = computed(() => {
  if (!isUserPlaylistRequested.value || processedVideoSearchQuery.value === '') {
    return sortedPlaylistItems.value
  }

  const processedVideoSearchQuery_ = processedVideoSearchQuery.value

  return sortedPlaylistItems.value.filter((v) => {
    return (typeof v.title === 'string' && v.title.toLowerCase().includes(processedVideoSearchQuery_)) ||
      (typeof v.author === 'string' && v.author.toLowerCase().includes(processedVideoSearchQuery_))
  })
})

const isSortOrderCustom = computed(() => sortOrder.value === SORT_BY_VALUES.Custom)

const sortedPlaylistItems = computed(() => {
  if (
    sortOrder.value === SORT_BY_VALUES.VideoDurationAscending ||
    sortOrder.value === SORT_BY_VALUES.VideoDurationDescending
  ) {
    const playlistItemsWithDuration = getPlaylistItemsWithDuration()
    return getSortedPlaylistItems(playlistItemsWithDuration, sortOrder.value, locale.value)
  }
  return getSortedPlaylistItems(shownPlaylistItems.value, sortOrder.value, locale.value)
})

const visiblePlaylistItems = computed(() => {
  if (!isUserPlaylistRequested.value) {
    return sortedPlaylistItems.value
  }

  if (userPlaylistVisibleLimit.value < sometimesFilteredUserPlaylistItems.value.length) {
    return sometimesFilteredUserPlaylistItems.value.slice(0, userPlaylistVisibleLimit.value)
  } else {
    return sometimesFilteredUserPlaylistItems.value
  }
})

const sortOrderIcon = computed(() => getIconForSortPreference(sortOrder.value))

const SORT_BY_SELECT_VALUES = Object.values(SORT_BY_VALUES)

const sortBySelectNames = computed(() => {
  return SORT_BY_SELECT_VALUES.map((k) => {
    switch (k) {
      case SORT_BY_VALUES.Custom:
        return t('Playlist.Sort By.Custom')
      case SORT_BY_VALUES.DateAddedNewest:
        return t('Playlist.Sort By.DateAddedNewest')
      case SORT_BY_VALUES.DateAddedOldest:
        return t('Playlist.Sort By.DateAddedOldest')
      case SORT_BY_VALUES.PublishedNewest:
        return t('Playlist.Sort By.PublishedNewest')
      case SORT_BY_VALUES.PublishedOldest:
        return t('Playlist.Sort By.PublishedOldest')
      case SORT_BY_VALUES.VideoTitleAscending:
        return t('Playlist.Sort By.VideoTitleAscending')
      case SORT_BY_VALUES.VideoTitleDescending:
        return t('Playlist.Sort By.VideoTitleDescending')
      case SORT_BY_VALUES.AuthorAscending:
        return t('Playlist.Sort By.AuthorAscending')
      case SORT_BY_VALUES.AuthorDescending:
        return t('Playlist.Sort By.AuthorDescending')
      case SORT_BY_VALUES.VideoDurationAscending:
        return t('Playlist.Sort By.VideoDurationAscending')
      case SORT_BY_VALUES.VideoDurationDescending:
        return t('Playlist.Sort By.VideoDurationDescending')
      default:
        console.error(`Unknown sort: ${k}`)
        return k
    }
  })
})

/**
 * @param {string} value
 */
function updateUserPlaylistSortOrder(value) {
  store.dispatch('updateUserPlaylistSortOrder', value)
}

/** @type {import('vue').ComputedRef<number>} */
const totalPlaylistDuration = computed(() => {
  return shownPlaylistItems.value.reduce((acc, video) => {
    return typeof video.lengthSeconds === 'number' ? acc + video.lengthSeconds : acc
  }, 0)
})

const isDurationApproximate = computed(() => {
  return shownPlaylistItems.value.some((video) => typeof video.lengthSeconds !== 'number')
})

const noPlaylistItemsPendingDeletion = computed(() => toBeDeletedPlaylistItemIds.value.length === 0)

const shownPlaylistItems = computed(() => {
  if (tempShownPlaylistItems.value != null || noPlaylistItemsPendingDeletion.value) { return dragOrder.value }

  const toBeDeletedPlaylistItemIds_ = toBeDeletedPlaylistItemIds.value
  return playlistItems.value.filter((v) => !toBeDeletedPlaylistItemIds_.includes(v.playlistItemId))
})

const shownPlaylistItemCount = computed(() => shownPlaylistItems.value)

const shownVideoCount = computed(() => isUserPlaylistRequested.value ? shownPlaylistItemCount.value.length : videoCount.value)

function getPlaylistInfo() {
  isLoading.value = true

  if (isUserPlaylistRequested.value) {
    if (!userPlaylistsReady.value) { return }

    if (selectedUserPlaylist.value != null) {
      parseUserPlaylist(selectedUserPlaylist.value)
    } else {
      isUnviewable.value = true
      isLoading.value = false
      showToast(t('User Playlists.SinglePlaylistView.Toast.This playlist does not exist'))
    }
  } else {
    getPlaylistBilibili()
  }
}

const getPlaylistInfoDebounce = debounce(getPlaylistInfo, 100)

function resetState() {
  isLoading.value = true
  playlistTitle.value = ''
  playlistDescription.value = ''
  firstVideoId.value = ''
  firstVideoPlaylistItemId.value = ''
  playlistThumbnail.value = ''
  viewCount.value = 0
  videoCount.value = 0
  lastUpdated.value = undefined
  channelName.value = ''
  channelThumbnail.value = ''
  channelId.value = ''
  infoSource.value = 'user'
  isUnviewable.value = false
  playlistItems.value = []
  remotePage.value = 1
  hasMoreRemoteVideos.value = false
  updatePageTitle()
}

async function getPlaylistBilibili() {
  const parsed = parsedRemotePlaylist.value
  if (parsed === null) {
    isUnviewable.value = true
    isLoading.value = false
    updatePageTitle()
    return
  }

  const expectedId = playlistId.value
  remotePage.value = 1
  hasMoreRemoteVideos.value = false

  try {
    const result = parsed.kind === 'bili_season'
      ? await getBilibiliSeasonPlaylist(parsed.mid, parsed.collectionId, 1)
      : await getBilibiliSeriesPlaylist(parsed.mid, parsed.collectionId, 1)

    if (expectedId !== playlistId.value) {
      return
    }

    const videos = Array.isArray(result?.videos)
      ? result.videos.map(normalizePlaylistVideo)
      : []

    playlistTitle.value = result?.title ?? ''
    playlistDescription.value = result?.description ?? ''
    firstVideoId.value = videos[0]?.videoId ?? ''
    firstVideoPlaylistItemId.value = ''
    playlistThumbnail.value = result?.thumbnail
      ? fixUrl(result.thumbnail)
      : (videos[0]?.videoThumbnails?.[0]?.url ?? '')
    viewCount.value = 0
    videoCount.value = typeof result?.videoCount === 'number' ? result.videoCount : videos.length
    lastUpdated.value = undefined
    channelName.value = result?.author ?? ''
    channelThumbnail.value = result?.authorThumbnail ? fixUrl(result.authorThumbnail) : ''
    channelId.value = result?.authorId ? String(result.authorId) : parsed.mid
    infoSource.value = parsed.kind
    isUnviewable.value = false

    playlistItems.value = videos
    hasMoreRemoteVideos.value = Boolean(result?.hasMore)

    updatePageTitle()
    isLoading.value = false
  } catch (err) {
    if (expectedId !== playlistId.value) {
      return
    }

    console.error(err)
    showToast(`${t('Video.Bilibili Error')}: ${err}`, 10000, () => {
      copyToClipboard(String(err))
    })
    isUnviewable.value = true
    updatePageTitle()
    isLoading.value = false
  }
}

function parseUserPlaylist(playlist) {
  playlistTitle.value = playlist.playlistName
  playlistDescription.value = playlist.description ?? ''

  if (playlist.videos.length > 0) {
    firstVideoId.value = playlist.videos[0].videoId
    firstVideoPlaylistItemId.value = playlist.videos[0].playlistItemId ?? ''
    const firstThumb = playlist.videos[0].videoThumbnails?.[0]?.url
    playlistThumbnail.value = firstThumb ? fixUrl(firstThumb) : ''
  } else {
    firstVideoId.value = ''
    firstVideoPlaylistItemId.value = ''
    playlistThumbnail.value = ''
  }

  const dateString = new Date(playlist.lastUpdatedAt)
  lastUpdated.value = dateString.toLocaleDateString(locale.value, { year: 'numeric', month: 'short', day: 'numeric' })
  viewCount.value = 0
  channelName.value = ''
  channelThumbnail.value = ''
  channelId.value = ''
  infoSource.value = 'user'
  isUnviewable.value = false

  playlistItems.value = playlist.videos

  updatePageTitle()

  isLoading.value = false
}

// react to route changes...
watch(playlistId, () => {
  resetState()
  getPlaylistInfoDebounce()
})

watch(userPlaylistsReady, () => {
  // Fetch from local store when playlist data ready
  if (!isUserPlaylistRequested.value) { return }

  getPlaylistInfoDebounce()
})

// Fetch from local store when current user playlist changed
watch(selectedUserPlaylist, () => {
  if (!isUserPlaylistRequested.value) { return }

  getPlaylistInfoDebounce()
})

// Re-fetch from local store when current user playlist updated
watch(selectedUserPlaylistLastUpdatedAt, () => {
  if (!isUserPlaylistRequested.value) { return }

  getPlaylistInfoDebounce()
})

watch(selectedUserPlaylistVideoCount, async () => {
  if (!isUserPlaylistRequested.value) { return }

  // Monitoring `selectedUserPlaylistVideos` makes this function called
  // Even when the same array object is returned
  // So length is monitored instead
  // Assuming in user playlist video cannot be swapped without length change

  // Re-fetch from local store when current user playlist videos updated
  // MUST NOT use `getPlaylistInfoDebounce` as it will cause delay in data update
  // Causing deleted videos to reappear for one frame
  getPlaylistInfo()
})

const historyCacheById = computed(() => store.getters.getHistoryCacheById)

function getPlaylistItemsWithDuration() {
  const modifiedPlaylistItems = deepCopy(shownPlaylistItems.value)
  let anyVideoMissingDuration = false

  modifiedPlaylistItems.forEach(video => {
    if (videoDurationPresent(video)) { return }

    const videoHistory = historyCacheById.value[video.videoId]

    if (typeof videoHistory !== 'undefined') {
      const fetchedLengthSeconds = videoDurationWithFallback(videoHistory)
      video.lengthSeconds = fetchedLengthSeconds

      // if the video duration is 0, it will be the fallback value, so mark it as missing a duration
      if (fetchedLengthSeconds === 0) {
        anyVideoMissingDuration = true
      }
    } else {
      // Mark at least one video have no duration, show notice later
      // Also assign fallback duration here
      anyVideoMissingDuration = true
      video.lengthSeconds = 0
    }
  })

  // Show notice if not already shown before returning playlist items
  if (anyVideoMissingDuration && !alreadyShownNotice) {
    showToast(t('User Playlists.SinglePlaylistView.Toast.This playlist has a video with a duration error'), 5000)
    alreadyShownNotice = true
  }

  return modifiedPlaylistItems
}

function getNextPage() {
  if (infoSource.value === 'user') {
    // Stop users from spamming the load more button, by replacing it with a loading symbol until the newly added items are renderered
    isLoadingMore.value = true

    nextTick(() => {
      if (userPlaylistVisibleLimit.value + 100 < shownVideoCount.value) {
        userPlaylistVisibleLimit.value += 100
      } else {
        userPlaylistVisibleLimit.value = shownVideoCount.value
      }

      isLoadingMore.value = false
    })
  } else {
    getNextPageBilibili()
  }
}

async function getNextPageBilibili() {
  if (!hasMoreRemoteVideos.value || isLoadingMore.value) { return }

  const parsed = parsedRemotePlaylist.value
  if (parsed === null) { return }

  const expectedId = playlistId.value
  const nextPage = remotePage.value + 1
  isLoadingMore.value = true

  try {
    const result = parsed.kind === 'bili_season'
      ? await getBilibiliSeasonPlaylist(parsed.mid, parsed.collectionId, nextPage)
      : await getBilibiliSeriesPlaylist(parsed.mid, parsed.collectionId, nextPage)

    if (expectedId !== playlistId.value) {
      return
    }

    const videos = Array.isArray(result?.videos)
      ? result.videos.map(normalizePlaylistVideo)
      : []

    playlistItems.value = playlistItems.value.concat(videos)
    remotePage.value = nextPage
    hasMoreRemoteVideos.value = Boolean(result?.hasMore)
  } catch (err) {
    console.error(err)
    showToast(`${t('Video.Bilibili Error')}: ${err}`, 10000, () => {
      copyToClipboard(String(err))
    })
    hasMoreRemoteVideos.value = false
  } finally {
    if (expectedId === playlistId.value) {
      isLoadingMore.value = false
    }
  }
}

const canMoveVideos = computed(() => {
  return isUserPlaylistRequested.value && !playlistInVideoSearchMode.value && isSortOrderCustom.value && noPlaylistItemsPendingDeletion.value
})

const videoDraggingPossible = computed(() => {
  return isUserPlaylistRequested.value && isSortOrderCustom.value && shownPlaylistItems.value.length >= 2
})

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoUp(videoId, playlistItemId) {
  const playlistItems_ = playlistItems.value.slice()

  const index = playlistItems_.findIndex((video) => {
    return video.videoId === videoId && video.playlistItemId === playlistItemId
  })

  if (index === -1) {
    return
  }

  if (index === 0) {
    showToast(t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved up."]'))
    return
  }

  [playlistItems_[index], playlistItems_[index - 1]] = [playlistItems_[index - 1], playlistItems_[index]]

  savePlaylistOrder(playlistItems_)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoDown(videoId, playlistItemId) {
  const playlistItems_ = playlistItems.value.slice()

  const index = playlistItems_.findIndex((video) => {
    return video.videoId === videoId && video.playlistItemId === playlistItemId
  })

  if (index === -1) {
    return
  }

  if (index + 1 >= playlistItems_.length) {
    showToast(t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved down."]'))
    return
  }

  [playlistItems_[index], playlistItems_[index + 1]] = [playlistItems_[index + 1], playlistItems_[index]]

  savePlaylistOrder(playlistItems_)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoToTheTop(videoId, playlistItemId) {
  const playlistItems_ = playlistItems.value.slice()

  const index = playlistItems_.findIndex((video) => {
    return video.videoId === videoId && video.playlistItemId === playlistItemId
  })

  if (index === -1) {
    return
  }

  if (index === 0) {
    showToast(t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved up."]'))
    return
  }

  const videoObject = playlistItems_[index]
  playlistItems_.splice(index, 1)
  playlistItems_.unshift(videoObject)

  savePlaylistOrder(playlistItems_)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoToTheBottom(videoId, playlistItemId) {
  const playlistItems_ = playlistItems.value.slice()

  const index = playlistItems_.findIndex((video) => {
    return video.videoId === videoId && video.playlistItemId === playlistItemId
  })

  if (index === -1) {
    return
  }

  if (index === playlistItems_.length - 1) {
    showToast(t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved down."]'))
    return
  }

  const videoObject = playlistItems_[index]
  playlistItems_.splice(index, 1)
  playlistItems_.push(videoObject)

  savePlaylistOrder(playlistItems_)
}

function savePlaylistOrder(items) {
  const playlist = {
    playlistName: playlistTitle.value,
    protected: selectedUserPlaylist.value.protected,
    description: playlistDescription.value,
    videos: deepCopy(items),
    _id: playlistId.value
  }

  try {
    store.dispatch('updatePlaylist', playlist)
    playlistItems.value = items
  } catch (e) {
    showToast(t('User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]'))
    console.error(e)
  }
}

const draggablePlaylistRow = '.draggable[data-playlist-drag-index]'
const pageDragScroll = { ...DRAG_SCROLL, fastEdgeRatio: DRAG_SCROLL.edgeRatio / 2, viewportEdgeSize: 0 }
const setPageScrollSpeed = useDragScroll(offset => window.scrollBy(0, offset))
let headerBottom = 0
let isFastScrolling = false
let reorderOnDrop = false

function startPlaylistDrag(event) {
  if (!event.target.matches(draggablePlaylistRow)) { return }

  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', '_')
  startReorder(visiblePlaylistItems.value[Number(event.target.dataset.playlistDragIndex)])
  headerBottom = document.querySelector('.topNav')?.getBoundingClientRect().bottom ?? 0
  document.addEventListener('dragenter', updatePageDragScroll, true)
  document.addEventListener('dragover', updatePageDragScroll, true)
  document.addEventListener('dragleave', pausePageDragScroll, true)
  document.addEventListener('dragend', finishPlaylistDrag)
}

function updatePageDragScroll(event) {
  const pointerY = event.clientY
  const viewportHeight = window.innerHeight
  const speed = getVerticalScrollSpeed(
    { top: pointerY, bottom: pointerY },
    { top: headerBottom, bottom: viewportHeight },
    pointerY,
    viewportHeight,
    pageDragScroll
  )
  isFastScrolling = Math.abs(speed) === DRAG_SCROLL.fastSpeed
  reorderOnDrop ||= isFastScrolling
  setPageScrollSpeed(speed)
}

function pausePageDragScroll(event) {
  if (event.relatedTarget) { return }

  isFastScrolling = false
  setPageScrollSpeed(0)
}

function stopPageDragScroll() {
  isFastScrolling = false
  reorderOnDrop = false
  setPageScrollSpeed(0)
  document.removeEventListener('dragenter', updatePageDragScroll, true)
  document.removeEventListener('dragover', updatePageDragScroll, true)
  document.removeEventListener('dragleave', pausePageDragScroll, true)
  document.removeEventListener('dragend', finishPlaylistDrag)
}

const previewPlaylistReorder = throttle(index => {
  previewReorder(index)
  reorderOnDrop = false
}, 100)

function previewPlaylistDrag(event) {
  if (!isVideoDragging.value || isFastScrolling) { return }

  const row = event.target.closest(draggablePlaylistRow)
  if (!row) { return }

  const index = Number(row.dataset.playlistDragIndex)
  if (index !== draggedIndex.value) { previewPlaylistReorder(index) }
}

function acceptPlaylistDrag(event) {
  if (event.target.closest(draggablePlaylistRow)) { event.preventDefault() }
}

function dropPlaylistDrag(event) {
  const row = event.target.closest(draggablePlaylistRow)
  if (!row) { return }

  event.preventDefault()

  if (isVideoDragging.value && reorderOnDrop) {
    const index = Number(row.dataset.playlistDragIndex)
    if (index !== draggedIndex.value) { previewReorder(index) }
  }
}

function finishPlaylistDrag() {
  stopPageDragScroll()
  const order = finishReorder(true)
  if (order) { savePlaylistOrder(order) }
  tempShownPlaylistItems.value = null
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function removeVideoFromPlaylist(videoId, playlistItemId) {
  try {
    const foundVideo = playlistItems.value.some((video) => {
      return video.videoId === videoId && video.playlistItemId === playlistItemId
    })

    if (foundVideo) {
      toBeDeletedPlaylistItemIds.value.push(playlistItemId)
      videosWithPlaylistToUnset.value.push(videoId)

      // Only show toast when no existing toast shown
      if (undoToastAbortController == null) {
        undoToastAbortController = new AbortController()

        const timeoutMs = 5000
        const actualRemoveVideosTimeout = setTimeout(() => {
          removeToBeDeletedVideosSometimes()
        }, timeoutMs)

        showToast(
          t('User Playlists.SinglePlaylistView.Toast["Video has been removed. Click here to undo."]'),
          timeoutMs,
          () => {
            clearTimeout(actualRemoveVideosTimeout)
            toBeDeletedPlaylistItemIds.value = []
            videosWithPlaylistToUnset.value = []
            undoToastAbortController = null
          },
          undoToastAbortController.signal,
        )
      }
    }
  } catch (e) {
    showToast(t('User Playlists.SinglePlaylistView.Toast.There was a problem with removing this video'))
    console.error(e)
  }
}

async function removeToBeDeletedVideosSometimes() {
  if (isLoading.value) { return }

  if (toBeDeletedPlaylistItemIds.value.length > 0) {
    await store.dispatch('removeVideos', {
      _id: playlistId.value,
      // Create new non-reactive arrays to avoid Electron erroring about Proxy objects not being clonable
      playlistItemIds: [...toBeDeletedPlaylistItemIds.value],
      videoIds: [...videosWithPlaylistToUnset.value],
    })

    toBeDeletedPlaylistItemIds.value = []
    videosWithPlaylistToUnset.value = []
    undoToastAbortController?.abort()
    undoToastAbortController = null
  }
}

function updatePageTitle() {
  const playlistTitle_ = playlistTitle.value
  const channelName_ = channelName.value

  let titleText = ''

  if (playlistTitle_) {
    titleText = playlistTitle_
  }

  if (channelName_) {
    if (titleText.length > 0) {
      titleText += ` | ${channelName_}`
    } else {
      titleText = channelName_
    }
  }

  store.commit('setAppTitle', titleText)
}

/**
 * @param {string} value
 */
function handleVideoSearchQueryChange(value) {
  videoSearchQuery.value = value

  saveStateInRouter(value)
}

/**
 * @param {string} query
 */
async function saveStateInRouter(query) {
  const routeQuery = {
    playlistType: route.query.playlistType,
  }

  if (query !== '') {
    routeQuery.searchQueryText = query
  }

  try {
    await router.replace({
      path: `/playlist/${playlistId.value}`,
      query: routeQuery,
    })
  } catch (failure) {
    if (isNavigationFailure(failure, NavigationFailureType.duplicated)) {
      return
    }

    throw failure
  }
}

if (isUserPlaylistRequested.value && searchQueryTextPresent.value) {
  handleVideoSearchQueryChange(searchQueryTextRequested.value)
}

function handleResize() {
  forceListView.value = window.innerWidth <= MOBILE_WIDTH_THRESHOLD || window.innerHeight <= PLAYLIST_HEIGHT_FORCE_LIST_THRESHOLD
}

onMounted(() => {
  getPlaylistInfoDebounce()
  handleResize()
  window.addEventListener('resize', handleResize)
})

onBeforeUnmount(() => {
  stopPageDragScroll()
  window.removeEventListener('resize', handleResize)
})

onBeforeRouteLeave((to) => {
  if (!isLoading.value && to.path.startsWith('/watch') && to.query.playlistId === playlistId.value) {
    store.commit('setCachedPlaylist', {
      id: playlistId.value,
      title: playlistTitle.value,
      totalVideoCount: videoCount.value,
      channelName: channelName.value,
      channelId: channelId.value,
      items: sortedPlaylistItems.value,
      playlistType: infoSource.value,
      hasMore: hasMoreRemoteVideos.value,
      nextPage: remotePage.value + 1,
      continuationData: null,
      nextIndex: -1,
    })
  }

  removeToBeDeletedVideosSometimes()
})
</script>

<style scoped src="./Playlist.scss" lang="scss" />
