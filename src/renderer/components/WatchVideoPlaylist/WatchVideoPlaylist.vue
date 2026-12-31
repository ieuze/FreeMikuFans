<template>
  <FtCard
    ref="playlistPanel"
    class="relative"
    :class="{ isCollapsed }"
  >
    <!-- announce playlist moves to screen reader users -->
    <div
      class="moveAnnouncement"
      role="status"
    >
      {{ moveAnnouncement }}
    </div>
    <FtLoader
      v-if="isLoading"
    />
    <div
      v-else
      ref="playlistContent"
    >
      <div class="playlistHeader">
        <h3
          class="playlistTitle"
          :title="playlistTitle"
        >
          <RouterLink
            v-if="hasPlaylistPageLink"
            class="playlistTitleLink"
            dir="auto"
            :to="playlistPageLinkTo"
          >
            {{ playlistTitle }}
          </RouterLink>
          <span
            v-else
            class="playlistTitleLink"
            dir="auto"
          >
            {{ playlistTitle }}
          </span>
        </h3>
        <button
          class="playlistButton playlistCollapseButton"
          :aria-label="isCollapsed ? t('Video.Expand Playlist') : t('Video.Collapse Playlist')"
          :aria-expanded="!isCollapsed"
          :title="isCollapsed ? t('Video.Expand Playlist') : t('Video.Collapse Playlist')"
          @click="toggleCollapse"
        >
          <FontAwesomeIcon
            class="playlistIcon"
            :icon="['fas', isCollapsed ? 'angle-down' : 'angle-up']"
          />
        </button>
      </div>
      <template
        v-if="!isCollapsed && channelName !== ''"
      >
        <RouterLink
          v-if="channelId"
          class="channelName"
          dir="auto"
          :to="`/channel/${channelId}`"
        >
          {{ channelName }} -
        </RouterLink>
        <bdi
          v-else
          class="channelName"
        >
          {{ channelName }} -
        </bdi>
      </template>
      <span
        class="playlistIndex"
        :class="{ isCollapsed }"
      >
        <label for="playlistProgressBar">
          {{ displayedVideoIndex }} / {{ playlistVideoCount }}
        </label>

        <!-- eslint-disable vuejs-accessibility/mouse-events-have-key-events, vuejs-accessibility/click-events-have-key-events -->
        <div
          v-if="!isCollapsed && !shuffleEnabled && !reversePlaylist"
          class="playlistProgressBarContainer"
          @mouseenter="showProgressBarPreview = true"
          @mouseleave="showProgressBarPreview = false"
          @mousemove="updateProgressBarPreview"
        >
          <div
            ref="playlistProgressBar"
            class="playlistProgressBar"
            :class="{ expanded: showProgressBarPreview }"
            @click="handleProgressBarClick"
          >
            <div
              class="playlistProgressBarFill"
              :style="{ width: (playlistVideoCount > 0 ? (displayedVideoIndex / playlistVideoCount) * 100 : 0) + '%' }"
            />
            <div
              v-if="showProgressBarPreview"
              class="progressBarPreview"
              :style="{ left: previewPosition + '%', transform: `translateX(${ previewTransformXPercentage }%)` }"
            >
              <div class="previewTooltip">
                <img
                  v-if="previewVideoThumbnail"
                  :src="previewVideoThumbnail"
                  alt=""
                  decoding="async"
                  loading="lazy"
                  class="previewThumbnail"
                >
                <div class="previewText">
                  {{ previewVideoIndex }} / {{ playlistVideoCount }}
                </div>
                <div
                  class="previewVideoTitle"
                  dir="auto"
                >{{ previewVideoTitle }}</div>
              </div>
            </div>
          </div>
        </div>
      </span>
      <div
        v-show="!isCollapsed"
        class="playlistButtons"
      >
        <button
          class="playlistButton"
          :class="{ playlistButtonActive: loopEnabled }"
          :aria-label="t('Video.Loop Playlist')"
          :aria-pressed="loopEnabled"
          :title="t('Video.Loop Playlist')"
          @click="toggleLoop"
        >
          <FontAwesomeIcon
            class="playlistIcon"
            :icon="['fas', 'retweet']"
          />
        </button>
        <button
          class="playlistButton"
          :class="{ playlistButtonActive: shuffleEnabled }"
          :aria-label="t('Video.Shuffle Playlist')"
          :aria-pressed="shuffleEnabled"
          :title="t('Video.Shuffle Playlist')"
          @click="toggleShuffle"
        >
          <FontAwesomeIcon
            class="playlistIcon"
            :icon="['fas', 'random']"
          />
        </button>
        <button
          class="playlistButton"
          :class="{ playlistButtonActive: reversePlaylist }"
          :aria-label="t('Video.Reverse Playlist')"
          :aria-pressed="reversePlaylist"
          :title="t('Video.Reverse Playlist')"
          @click="toggleReversePlaylist"
        >
          <FontAwesomeIcon
            class="playlistIcon"
            :icon="['fas', 'exchange-alt']"
          />
        </button>
      </div>
      <div
        v-if="!isLoading"
        v-show="!isCollapsed"
        ref="playlistItemsWrapper"
        class="playlistItemsWrapper"
        :class="{ isDragging: !!draggedItem, dragOutside }"
      >
        <FtListVideoNumbered
          v-for="(item, index) in playlistItems"
          :key="item.playlistItemId || (item.page ? `${item.videoId}_p${item.page}` : item.videoId)"
          ref="playlistItem"
          v-memo="[
            item, index, dragStartIndexes?.get(item) ?? index, playlistId, playlistType, reversePlaylist, shuffleEnabled, loopEnabled,
            reversePlaylist ? playlistItems.length : 0,
            currentVideoIndexZeroBased === index,
            index < currentVideoIndexZeroBased + 4 && index > currentVideoIndexZeroBased - 4,
            canReorder, index === playlistItems.length - 1,
            dragImageReady && draggedItem === item
          ]"
          class="playlistItem"
          :data="item"
          :playlist-id="itemPlaylistId"
          :playlist-type="itemPlaylistType"
          :playlist-index="reversePlaylist ? playlistItems.length - index - 1 : index"
          :playlist-item-id="item.playlistItemId"
          :playlist-reverse="reversePlaylist"
          :playlist-shuffle="shuffleEnabled"
          :playlist-loop="loopEnabled"
          :video-index="dragStartIndexes?.get(item) ?? index"
          :is-current-video="currentVideoIndexZeroBased === index"
          appearance="watchPlaylistItem"
          :data-index="index"
          :initial-visible-state="index < (currentVideoIndexZeroBased + 4) && index > (currentVideoIndexZeroBased - 4)"
          :whole-row-draggable="canReorder"
          :can-move-video-up="canReorder && index > 0"
          :can-move-video-down="canReorder && index < playlistItems.length - 1"
          :is-video-dragging="dragImageReady && draggedItem === item"
          :dragged-video="item"
          @dragstart="startDrag"
          @move-video-to-the-top="movePlaylistItemToTop"
          @move-video-to-the-bottom="movePlaylistItemToBottom"
          @pause-player="pausePlayer"
        />
        <p
          v-if="playlistUnavailableVideoCount > 0"
        >
          {{ t('Video.Playlist.Unavailable videos are hidden', { count: playlistUnavailableVideoCount }, playlistUnavailableVideoCount) }}
        </p>
      </div>
    </div>
  </FtCard>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import FtLoader from '../FtLoader/FtLoader.vue'
import FtCard from '../ft-card/ft-card.vue'
import FtListVideoNumbered from '../FtListVideoNumbered/FtListVideoNumbered.vue'

import store from '../../store/index'
import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'
import { usePlaylistDrag } from '../../composables/playlistDrag'

import { copyToClipboard, deepCopy, showToast } from '../../helpers/utils'
import { getBilibiliSeasonPlaylist, getBilibiliSeriesPlaylist, resizeBiliImage } from '../../helpers/api/bilibili'
import { getSortedPlaylistItems, SORT_BY_VALUES } from '../../helpers/playlists'

const MAX_REMOTE_PLAYLIST_PAGES = 20

const props = defineProps({
  playlistId: {
    type: String,
    default: '',
  },
  playlistType: {
    type: String,
    default: null
  },
  videoId: {
    type: String,
    required: true,
  },
  page: {
    type: Number,
    default: 1,
  },
  playlistItemId: {
    type: String,
    default: null,
  },
  watchViewLoading: {
    type: Boolean,
    required: true,
  },
  virtualPlaylist: {
    type: Object,
    default: null,
  },
})

const emit = defineEmits(['pause-player', 'dragging-change'])

const { locale, t } = useI18n()
const router = useRouter()

const isLoading = ref(false)
const isCollapsed = ref(false)
const shuffleEnabled = ref(false)
const loopEnabled = ref(false)
const reversePlaylist = ref(false)
const channelId = ref('')
const channelName = ref('')
const playlistTitle = ref('')
const playlistTotalVideoCount = ref(0)
const playlistItems = shallowRef([])
const randomizedPlaylistItems = shallowRef([])

const moveAnnouncement = ref('')

const showProgressBarPreview = ref(false)
const previewPosition = ref(0)
const previewVideoIndex = ref(1)
const windowWidth = ref(window.innerWidth)
let savedScrollTop = 0
let lastScrolledKey = null
let prevVideoBeforeDeletion = null
let getPlaylistInfoRun = false

const isVirtualPlaylist = computed(() => Boolean(props.virtualPlaylist && Array.isArray(props.virtualPlaylist.items)))

const effectivePlaylistType = computed(() => {
  if (isVirtualPlaylist.value) {
    return props.virtualPlaylist.type || props.playlistType || ''
  }
  return props.playlistType || ''
})

const effectivePlaylistId = computed(() => {
  if (isVirtualPlaylist.value) {
    return props.virtualPlaylist.id || props.playlistId || ''
  }
  return props.playlistId || ''
})

const isUserPlaylist = computed(() => effectivePlaylistType.value === 'user')
const isBiliPages = computed(() => effectivePlaylistType.value === 'bili_pages')

const itemPlaylistId = computed(() => {
  if (isBiliPages.value) { return null }
  return effectivePlaylistId.value || null
})

const itemPlaylistType = computed(() => {
  if (isBiliPages.value) { return null }
  return effectivePlaylistType.value || null
})

const hasPlaylistPageLink = computed(() => {
  return !isBiliPages.value && Boolean(effectivePlaylistId.value)
})

/** @type {import('vue').ComputedRef<boolean>} */
const userPlaylistsReady = computed(() => store.getters.getPlaylistsReady)

const selectedUserPlaylist = computed(() => {
  if (!isUserPlaylist.value || effectivePlaylistId.value === '') { return null }

  return store.getters.getPlaylist(effectivePlaylistId.value)
})

/** @type {import('vue').ComputedRef<number | undefined>} */
const selectedUserPlaylistVideoCount = computed(() => selectedUserPlaylist.value?.videos?.length)

/** @type {import('vue').ComputedRef<number | undefined>} */
const selectedUserPlaylistLastUpdatedAt = computed(() => selectedUserPlaylist.value?.lastUpdatedAt)

const currentVideoIndexZeroBased = computed(() => {
  return findIndexOfCurrentVideoInPlaylist(playlistItems.value)
})

const currentVideoIndexOneBased = computed(() => currentVideoIndexZeroBased.value + 1)

const currentVideo = computed(() => playlistItems.value[currentVideoIndexZeroBased.value])

const playlistVideoCount = computed(() => playlistItems.value.length)

const playlistUnavailableVideoCount = computed(() => Math.max(0, playlistTotalVideoCount.value - playlistVideoCount.value))

const videoIndexInPlaylistItems = computed(() => {
  const items = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value
  return findIndexOfCurrentVideoInPlaylist(items)
})

const videoIsLastPlaylistItem = computed(() => {
  return videoIndexInPlaylistItems.value === (playlistItems.value.length - 1)
})

const videoIsNotPlaylistItem = computed(() => videoIndexInPlaylistItems.value === -1)

const playlistPageLinkTo = computed(() => ({
  path: `/playlist/${effectivePlaylistId.value}`,
  query: {
    playlistType: isUserPlaylist.value ? 'user' : effectivePlaylistType.value,
  }
}))

/** @type {import('vue').ComputedRef<string>} */
const userPlaylistSortOrder = computed(() => store.getters.getUserPlaylistSortOrder)

const sortOrder = computed(() => isUserPlaylist.value ? userPlaylistSortOrder.value : SORT_BY_VALUES.Custom)
const canReorder = computed(() => isUserPlaylist.value && sortOrder.value === SORT_BY_VALUES.Custom &&
  !shuffleEnabled.value && (!props.watchViewLoading || !!draggedItem.value) && playlistItems.value.length > 1)

const playlistItemsWrapper = useTemplateRef('playlistItemsWrapper')
const playlistContent = useTemplateRef('playlistContent')
const playlistPanel = useTemplateRef('playlistPanel')
const {
  draggedItem,
  dragImageReady,
  dragOutside,
  startDrag,
  cancelDrag
} = usePlaylistDrag({
  items: playlistItems,
  listRef: playlistItemsWrapper,
  contentRef: playlistContent,
  getPanelBounds: () => playlistPanel.value.getBounds(),
  canReorder,
  onMove(items, item, position) {
    saveOrder(items)
    announceMove(item, position)
  },
  onDraggingChange(dragging) {
    dragStartIndexes.value = dragging ? new Map(playlistItems.value.map((item, index) => [item, index])) : null
    emit('dragging-change', dragging)
  }
})

const dragStartIndexes = shallowRef(null)
const displayedVideoIndex = computed(previous => draggedItem.value ? previous : currentVideoIndexOneBased.value)

const previewTransformXPercentage = computed(() => {
  if (windowWidth.value > 1050) {
    return previewPosition.value <= 50 ? -50 : -100
  }

  return previewPosition.value <= 50 ? 0 : -100
})

const previewVideoTitle = computed(() => {
  const index = previewVideoIndex.value - 1

  if (index >= 0 && index < playlistItems.value.length) {
    return playlistItems.value[index].title || ''
  }
  return ''
})

const previewVideoThumbnail = computed(() => {
  const index = previewVideoIndex.value - 1

  if (index >= 0 && index < playlistItems.value.length) {
    const video = playlistItems.value[index]
    const rawUrl = video?.videoThumbnails?.[0]?.url
    return rawUrl ? resizeBiliImage(rawUrl, { width: 336, height: 190 }) : thumbnailPlaceholder
  }

  return null
})

watch(userPlaylistsReady, () => {
  getPlaylistInfoWithDelay()
})

watch(selectedUserPlaylistVideoCount, () => {
  if (selectedUserPlaylist.value) {
    parseUserPlaylist(selectedUserPlaylist.value)
    shufflePlaylistItems()
  }
})

watch(selectedUserPlaylistLastUpdatedAt, () => {
  if (selectedUserPlaylist.value) {
    parseUserPlaylist(selectedUserPlaylist.value)
  }
})

watch(sortOrder, () => {
  if (selectedUserPlaylist.value) { parseUserPlaylist(selectedUserPlaylist.value) }
})

watch(canReorder, allowed => {
  if (!allowed) { cancelDrag() }
})

watch(() => props.virtualPlaylist, (newVirtual) => {
  if (newVirtual && Array.isArray(newVirtual.items)) {
    loadVirtualPlaylist(newVirtual)
    if (!isCollapsed.value) {
      nextTick(scrollToCurrentVideo)
    }
  }
})

watch([() => props.videoId, () => props.page], ([newId, newPage], [oldId, oldPage]) => {
  if (!isCollapsed.value) {
    nextTick(scrollToCurrentVideo)
  }

  if (shuffleEnabled.value) {
    const newVideoIndex = randomizedPlaylistItems.value.findIndex((item) => {
      return isBiliPages.value
        ? item.page === newPage
        : item.videoId === newId
    })

    const oldVideoIndex = randomizedPlaylistItems.value.findIndex((item) => {
      return isBiliPages.value
        ? item.page === oldPage
        : item.videoId === oldId
    })

    if ((newVideoIndex - 1) !== oldVideoIndex) {
      shufflePlaylistItems()
    }
  }
})

watch(() => props.playlistItemId, () => {
  prevVideoBeforeDeletion = null
})

watch(() => props.watchViewLoading, (newVal, oldVal) => {
  if (oldVal && !newVal) {
    nextTick(scrollToCurrentVideo)
  }
})

watch(isLoading, (newVal, oldVal) => {
  if (oldVal && !newVal) {
    nextTick(scrollToCurrentVideo)
  }
})

watch(() => props.playlistId, (newId, oldId) => {
  cancelDrag()
  if (newId === oldId) { return }
  if (isVirtualPlaylist.value) { return }
  if (selectedUserPlaylist.value != null) {
    parseUserPlaylist(selectedUserPlaylist.value)
  } else if (newId) {
    getPlaylistInformationBilibili()
  }
})

onMounted(() => {
  if (isVirtualPlaylist.value) {
    loadVirtualPlaylist(props.virtualPlaylist)
  } else {
    const cachedPlaylist = store.getters.getCachedPlaylist

    if (cachedPlaylist?.id === props.playlistId) {
      loadCachedPlaylistInformation(cachedPlaylist)
    } else {
      getPlaylistInfoWithDelay()
    }
  }

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('previoustrack', playPreviousVideo)
    navigator.mediaSession.setActionHandler('nexttrack', playNextVideo)
  }

  window.addEventListener('resize', calculateWindowWidth)
})

onBeforeUnmount(() => {
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('previoustrack', null)
    navigator.mediaSession.setActionHandler('nexttrack', null)
  }

  window.removeEventListener('resize', calculateWindowWidth)
})

/**
 * @param {any[]} videoList
 */
function findIndexOfCurrentVideoInPlaylist(videoList) {
  if (isBiliPages.value) {
    const pageIdx = videoList.findIndex((item) => Number(item.page) === Number(props.page))
    return pageIdx
  }

  const playlistItemId = props.playlistItemId
  const videoId = props.videoId
  const prevVideoBeforeDeletionPlaylistItemId = prevVideoBeforeDeletion?.playlistItemId
  const prevVideoBeforeDeletionPlaylistVideoId = prevVideoBeforeDeletion?.videoId

  return videoList.findIndex((item) => {
    if (item.playlistItemId && (playlistItemId || prevVideoBeforeDeletionPlaylistItemId)) {
      return item.playlistItemId === playlistItemId || item.playlistItemId === prevVideoBeforeDeletionPlaylistItemId
    } else if (item.videoId) {
      return item.videoId === videoId || item.videoId === prevVideoBeforeDeletionPlaylistVideoId
    } else if (item.id) {
      return item.id === videoId || item.id === prevVideoBeforeDeletionPlaylistVideoId
    }

    return false
  })
}

/**
 * @param {object} virtual
 */
function loadVirtualPlaylist(virtual) {
  getPlaylistInfoRun = true
  playlistTitle.value = virtual.title || (virtual.type === 'bili_pages' ? t('Video.Parts') : t('Video.Collection'))
  channelName.value = virtual.channelName || ''
  channelId.value = virtual.channelId || ''

  const items = Array.isArray(virtual.items) ? virtual.items.slice() : []
  playlistTotalVideoCount.value = items.length
  playlistItems.value = reversePlaylist.value ? items.toReversed() : items

  if (shuffleEnabled.value) {
    shufflePlaylistItems()
  }

  isLoading.value = false
}

function getPlaylistInfoWithDelay() {
  if (getPlaylistInfoRun) { return }

  if (isVirtualPlaylist.value) {
    loadVirtualPlaylist(props.virtualPlaylist)
    return
  }

  isLoading.value = true
  if (isUserPlaylist.value && !userPlaylistsReady.value) { return }

  getPlaylistInfoRun = true

  if (selectedUserPlaylist.value != null) {
    parseUserPlaylist(selectedUserPlaylist.value)
  } else if (props.playlistId) {
    getPlaylistInformationBilibili()
  } else {
    isLoading.value = false
  }
}

function getCurrentScrollKey() {
  return isBiliPages.value ? `${props.videoId}_p${props.page}` : props.videoId
}

function movePlaylistItemToTop(videoId, playlistItemId) {
  movePlaylistItem(videoId, playlistItemId, 'top')
}

function movePlaylistItemToBottom(videoId, playlistItemId) {
  movePlaylistItem(videoId, playlistItemId, 'bottom')
}

function movePlaylistItem(videoId, playlistItemId, position) {
  cancelDrag()

  const sourceIndex = playlistItems.value.findIndex(item => item.videoId === videoId && item.playlistItemId === playlistItemId)
  if (sourceIndex < 0) { return }

  const targetIndex = position === 'top' ? 0 : playlistItems.value.length - 1

  if (targetIndex === sourceIndex) { return }

  const items = playlistItems.value.slice()
  const item = items.splice(sourceIndex, 1)[0]
  items.splice(targetIndex, 0, item)
  playlistItems.value = items

  saveOrder(items)
  announceMove(item, targetIndex + 1)
}

async function announceMove(item, position) {
  moveAnnouncement.value = ''
  await nextTick()
  moveAnnouncement.value = t('User Playlists.Video Moved', { title: item.title, position, total: playlistItems.value.length })
}

function saveOrder(items) {
  store.dispatch('updatePlaylist', deepCopy({
    ...toRaw(selectedUserPlaylist.value),
    videos: (reversePlaylist.value ? items.toReversed() : items).map(toRaw)
  }))
}

function saveScrollState() {
  if (playlistItemsWrapper.value) {
    savedScrollTop = playlistItemsWrapper.value.scrollTop
    lastScrolledKey = getCurrentScrollKey()
  }
}

function restoreScrollState() {
  if (lastScrolledKey !== getCurrentScrollKey()) {
    scrollToCurrentVideo()
  } else if (playlistItemsWrapper.value) {
    playlistItemsWrapper.value.scrollTop = savedScrollTop
  }
}

watch(isCollapsed, (collapsed) => {
  if (collapsed) {
    saveScrollState()
  } else {
    nextTick(restoreScrollState)
  }
})

function toggleCollapse() {
  isCollapsed.value = !isCollapsed.value
}

function toggleLoop() {
  if (loopEnabled.value) {
    loopEnabled.value = false
    showToast(t('Loop is now disabled'))
  } else {
    loopEnabled.value = true
    showToast(t('Loop is now enabled'))
  }
}

function toggleShuffle() {
  cancelDrag()
  if (shuffleEnabled.value) {
    shuffleEnabled.value = false
    showToast(t('Shuffle is now disabled'))
  } else {
    shuffleEnabled.value = true
    showToast(t('Shuffle is now enabled'))
    shufflePlaylistItems()
  }
}

function toggleReversePlaylist() {
  cancelDrag()
  isLoading.value = true
  showToast(t('The playlist has been reversed'))

  reversePlaylist.value = !reversePlaylist.value
  playlistItems.value = playlistItems.value.toReversed()

  nextTick(() => {
    isLoading.value = false
  })
}

/**
 * @param {object} targetPlaylistItem
 */
function buildNavigationTarget(targetPlaylistItem) {
  const query = {}

  if (isBiliPages.value) {
    query.p = String(targetPlaylistItem.page || 1)
  } else {
    if (effectivePlaylistId.value) {
      query.playlistId = effectivePlaylistId.value
    }
    if (effectivePlaylistType.value) {
      query.playlistType = effectivePlaylistType.value
    }
    if (targetPlaylistItem.playlistItemId) {
      query.playlistItemId = targetPlaylistItem.playlistItemId
    }
    if (targetPlaylistItem.page && targetPlaylistItem.page > 1) {
      query.p = String(targetPlaylistItem.page)
    }
  }

  return {
    path: `/watch/${targetPlaylistItem.videoId}`,
    query
  }
}

function playNextVideo() {
  if (playlistItems.value.length === 0) { return }

  const videoIndex = videoIndexInPlaylistItems.value
  const targetVideoIndex = (videoIsNotPlaylistItem.value || videoIsLastPlaylistItem.value) ? 0 : videoIndex + 1

  const targetList = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value
  const targetPlaylistItem = targetList[targetVideoIndex]
  if (!targetPlaylistItem) { return }

  const routerPushPayload = buildNavigationTarget(targetPlaylistItem)

  if (shuffleEnabled.value) {
    let doShufflePlaylistItems = false

    if (videoIsLastPlaylistItem.value && !loopEnabled.value) {
      showToast(t('The playlist has ended. Enable loop to continue playing'))
      return
    }
    if (videoIsLastPlaylistItem.value || videoIsNotPlaylistItem.value) {
      doShufflePlaylistItems = true
    }

    router.push(routerPushPayload)

    showToast(t('Playing Next Video'))

    if (doShufflePlaylistItems) {
      shufflePlaylistItems()
    }
  } else {
    const stopDueToLoopDisabled = videoIsLastPlaylistItem.value && !loopEnabled.value

    if (stopDueToLoopDisabled) {
      showToast(t('The playlist has ended. Enable loop to continue playing'))
      return
    }

    router.push(routerPushPayload)
    showToast(t('Playing Next Video'))
  }
}

function playPreviousVideo() {
  if (playlistItems.value.length === 0) { return }

  showToast(t('Playing Previous Video'))

  let videoIndex = videoIndexInPlaylistItems.value

  if (prevVideoBeforeDeletion && !shuffleEnabled.value) {
    videoIndex++
  }

  const targetVideoIndex = (videoIndex === 0 || videoIsNotPlaylistItem.value) ? playlistItems.value.length - 1 : videoIndex - 1

  const targetList = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value
  const targetPlaylistItem = targetList[targetVideoIndex]
  if (!targetPlaylistItem) { return }

  router.push(buildNavigationTarget(targetPlaylistItem))
}

/**
 * @param {string} id
 * @returns {{ kind: 'season' | 'series', mid: string, sid: string } | null}
 */
function parseBilibiliPlaylistId(id) {
  if (!id || typeof id !== 'string') { return null }
  const match = /^(season|series):(\d+):(\d+)$/.exec(id)
  if (!match) { return null }
  return {
    kind: match[1],
    mid: match[2],
    sid: match[3]
  }
}

/**
 * @param {{ id: string, title: string, channelName: string, channelId: string, items: any[], totalVideoCount?: number }} cachedPlaylist
 */
async function loadCachedPlaylistInformation(cachedPlaylist) {
  isLoading.value = true
  getPlaylistInfoRun = true
  store.commit('setCachedPlaylist', null)

  playlistTitle.value = cachedPlaylist.title
  playlistTotalVideoCount.value = cachedPlaylist.totalVideoCount ?? cachedPlaylist.items.length
  channelName.value = cachedPlaylist.channelName || ''
  channelId.value = cachedPlaylist.channelId || ''
  playlistItems.value = cachedPlaylist.items || []

  isLoading.value = false
}

async function getPlaylistInformationBilibili() {
  isLoading.value = true

  try {
    const parsed = parseBilibiliPlaylistId(props.playlistId)
    if (!parsed) {
      playlistItems.value = []
      isLoading.value = false
      return
    }

    const fetcher = parsed.kind === 'season'
      ? getBilibiliSeasonPlaylist
      : getBilibiliSeriesPlaylist

    const videos = []
    let page = 1
    let hasMore = true

    while (hasMore && page <= MAX_REMOTE_PLAYLIST_PAGES) {
      const result = await fetcher(parsed.mid, parsed.sid, page)

      if (page === 1) {
        playlistTitle.value = result.title || t('Video.Collection')
        playlistTotalVideoCount.value = result.videoCount || 0
        channelName.value = result.author || ''
        channelId.value = result.authorId || parsed.mid
      }

      if (Array.isArray(result.videos) && result.videos.length > 0) {
        videos.push(...result.videos)
      }

      hasMore = Boolean(result.hasMore && result.videos?.length > 0)
      page++
    }

    if (playlistTotalVideoCount.value < videos.length) {
      playlistTotalVideoCount.value = videos.length
    }

    playlistItems.value = videos
  } catch (err) {
    console.error(err)
    const errorMessage = t('Video.Bilibili Error')
    showToast(`${errorMessage}: ${err}`, 10000, () => {
      copyToClipboard(String(err))
    })
  } finally {
    isLoading.value = false
  }
}

function parseUserPlaylist(playlist) {
  cancelDrag()
  playlistTitle.value = playlist.playlistName
  channelName.value = ''
  channelId.value = ''

  const isCurrentVideoInParsedPlaylist = findIndexOfCurrentVideoInPlaylist(playlist.videos) !== -1
  if (!isCurrentVideoInParsedPlaylist) {
    const targetVideoIndex = currentVideoIndexZeroBased.value - 1
    prevVideoBeforeDeletion = targetVideoIndex >= 0 ? playlistItems.value[targetVideoIndex] : null
  }

  playlistItems.value = getSortedPlaylistItems(playlist.videos, sortOrder.value, locale.value, reversePlaylist.value)
  playlistTotalVideoCount.value = playlistItems.value.length

  isLoading.value = false
}

function shufflePlaylistItems() {
  const items = playlistItems.value.slice()

  let cachedCurrentVideos

  if (currentVideo.value != null) {
    cachedCurrentVideos = items.splice(currentVideoIndexZeroBased.value, 1)
  }

  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))

    const temp = items[i]
    items[i] = items[j]
    items[j] = temp
  }

  if (cachedCurrentVideos && cachedCurrentVideos.length > 0) {
    items.unshift(cachedCurrentVideos[0])
  }

  randomizedPlaylistItems.value = items
}

/**
 * @param {number} index
 */
function scrollToVideo(index) {
  const container = playlistItemsWrapper.value

  if (container != null && index >= 0) {
    const currentVideoItemEl = container.children[index]

    if (currentVideoItemEl != null) {
      container.scrollTop = currentVideoItemEl.offsetTop - container.offsetTop
    }
  }
}

function scrollToCurrentVideo() {
  if (isCollapsed.value || draggedItem.value) return
  scrollToVideo(currentVideoIndexZeroBased.value)
}

function pausePlayer() {
  emit('pause-player')
}

const playlistProgressBar = useTemplateRef('playlistProgressBar')

/**
 * @param {MouseEvent} event
 */
function updateProgressBarPreview(event) {
  if (!showProgressBarPreview.value || playlistVideoCount.value === 0) { return }

  const rect = playlistProgressBar.value.getBoundingClientRect()
  const mouseX = event.clientX - rect.left
  const progressBarWidth = rect.width
  const percentage = Math.max(0, Math.min(100, (mouseX / progressBarWidth) * 100))

  previewPosition.value = percentage
  previewVideoIndex.value = Math.max(1, Math.min(playlistVideoCount.value, Math.ceil((percentage / 100) * playlistVideoCount.value)))
}

/**
 * @param {PointerEvent} event
 */
function handleProgressBarClick(event) {
  if (playlistVideoCount.value === 0) { return }

  const rect = event.currentTarget.getBoundingClientRect()
  const clickX = event.clientX - rect.left
  const progressBarWidth = rect.width
  const clickPercentage = clickX / progressBarWidth

  const targetVideoIndex = Math.max(1, Math.min(playlistVideoCount.value, Math.ceil(clickPercentage * playlistVideoCount.value)))
  const targetArrayIndex = targetVideoIndex - 1

  if (targetArrayIndex >= 0 && targetArrayIndex < playlistItems.value.length) {
    scrollToVideo(targetArrayIndex)
  }
}

function calculateWindowWidth() {
  windowWidth.value = window.innerWidth
}

const videoIsLastInPlaylistItems = computed(() => {
  if (shuffleEnabled.value) {
    return videoIndexInPlaylistItems.value === randomizedPlaylistItems.value.length - 1
  } else {
    return videoIndexInPlaylistItems.value === playlistItems.value.length - 1
  }
})

const shouldStopDueToPlaylistEnd = computed(() => {
  return videoIsLastInPlaylistItems.value && !loopEnabled.value
})

defineExpose({
  playNextVideo,
  playPreviousVideo,
  shouldStopDueToPlaylistEnd,
  getState: () => ({
    index: reversePlaylist.value
      ? playlistItems.value.length - currentVideoIndexOneBased.value
      : currentVideoIndexZeroBased.value,
    reverse: reversePlaylist.value,
    shuffle: shuffleEnabled.value,
    loop: loopEnabled.value
  })
})
</script>

<style scoped src="./WatchVideoPlaylist.css" />
