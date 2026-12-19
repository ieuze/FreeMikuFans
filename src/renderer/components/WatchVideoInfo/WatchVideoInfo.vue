<template>
  <FtCard class="watchVideoInfo">
    <div>
      <h1
        class="videoTitle"
        dir="auto"
      >
        {{ title }}
      </h1>
      <div
        v-if="sponsorLabelText"
        class="videoBadges"
      >
        <span
          class="sponsorCategoryPill"
          :class="sponsorLabelColorClass"
          :title="t('Video.Full Video Label Tooltip', { category: sponsorLabelText })"
          data-sponsor-video-label="true"
        >
          <FontAwesomeIcon
            :icon="['fas', 'tag']"
            aria-hidden="true"
          />
          <span>{{ sponsorLabelText }}</span>
        </span>
      </div>
    </div>
    <div class="videoMetrics">
      <div class="datePublishedAndViewCount">
        {{ publishedString }} {{ dateString }}
        <template
          v-if="!hideVideoViews && parsedViewCount"
        >
          <span class="seperator">• </span><span class="videoViews">{{ parsedViewCount }}</span>
        </template>
        <template
          v-if="!hideVideoViews && parsedDanmakuCount"
        >
          <span class="seperator">• </span><span class="biliStatItem">{{ parsedDanmakuCount }}</span>
        </template>
      </div>
      <div
        v-if="!hideVideoLikesAndDislikes"
        class="likeBarContainer"
      >
        <div
          class="biliStatsRow"
        >
          <span
            v-if="parsedLikeCount !== null"
            class="likeCount"
          >
            <FontAwesomeIcon :icon="['fas', 'thumbs-up']" />
            {{ parsedLikeCount }}
          </span>
          <span
            v-if="parsedCoinCount"
            class="biliStatItem"
          >
            {{ parsedCoinCount }}
          </span>
          <span
            v-if="parsedFavoriteCount"
            class="biliStatItem"
          >
            <FontAwesomeIcon :icon="['fas', 'bookmark']" />
            {{ parsedFavoriteCount }}
          </span>
        </div>
      </div>
    </div>
    <div class="videoButtons">
      <div
        class="profileRow"
      >
        <div
          v-if="!hideUploader"
        >
          <component
            :is="enableChannelLinks ? 'RouterLink' : 'div'"
            :to="`/channel/${channelId}`"
          >
            <img
              :src="displayChannelThumbnail"
              :class="enableChannelLinks ? '' : 'initialCursor'"
              class="channelThumbnail"
              decoding="async"
              loading="lazy"
              alt=""
            >
          </component>
        </div>
        <div>
          <div
            v-if="!hideUploader"
          >
            <component
              :is="enableChannelLinks ? 'RouterLink' : 'span'"
              :to="`/channel/${channelId}`"
              :class="enableChannelLinks ? '' : 'initialCursor'"
              class="channelName"
              dir="auto"
            >
              {{ channelName }}
            </component>
          </div>
          <FtSubscribeButton
            v-if="!hideUnsubscribeButton"
            :channel-id="channelId"
            :channel-name="channelName"
            :channel-thumbnail="channelThumbnail"
            :subscription-count-text="subscriptionCountText"
          />
        </div>
      </div>
      <div class="videoOptions">
        <span class="videoOptionsMobileRow">
          <FtIconButton
            v-if="showPlaylists"
            :title="t('User Playlists.Add to Playlist')"
            :icon="['fas', 'plus']"
            theme="base"
            @click="togglePlaylistPrompt"
          />
          <FtIconButton
            v-if="showPlaylists && isQuickBookmarkEnabled"
            :title="quickBookmarkIconText"
            :icon="isInQuickBookmarkPlaylist ? ['fas', 'check'] : ['fas', 'bookmark']"
            class="quickBookmarkVideoIcon"
            :class="{
              bookmarked: isInQuickBookmarkPlaylist,
            }"
            :theme="quickBookmarkIconTheme"
            @click="toggleQuickBookmarked"
          />
          <FtIconButton
            v-if="canSaveWatchedProgress && watchedProgressSavingInSemiAutoMode"
            :title="t('Video.Save Watched Progress')"
            :icon="['fas', 'bars-progress']"
            @click="saveWatchedProgressManually"
          />
        </span>
        <span class="videoOptionsMobileRow">
          <FtIconButton
            v-if="USING_ELECTRON && externalPlayer !== ''"
            :title="t('Video.External Player.OpenInTemplate', { externalPlayer })"
            :icon="['fas', 'external-link-alt']"
            theme="secondary"
            @click="handleExternalPlayer"
          />
          <FtIconButton
            :title="t('Change Format.Change Media Formats')"
            theme="secondary"
            :icon="['fas', 'file-video']"
            :dropdown-options="formatTypeOptions"
            @click="changeFormat"
          />
          <FtIconButton
            :title="t('Video.Reload Page')"
            :icon="['fas', 'rotate-right']"
            theme="secondary"
            @click="reloadPlayer"
          />
          <FtShareButton
            v-if="!hideSharingActions"
            :id="id"
            :page="page"
            :get-timestamp="getTimestamp"
            :playlist-id="playlistId"
          />
        </span>
      </div>
    </div>
  </FtCard>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtCard from '../ft-card/ft-card.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtShareButton from '../FtShareButton/FtShareButton.vue'
import FtSubscribeButton from '../FtSubscribeButton/FtSubscribeButton.vue'

import store from '../../store'

import { resizeBiliImage } from '../../helpers/api/bilibili'
import { translateSponsorBlockCategory } from '../../helpers/player/utils'
import { formatNumber, showToast, getLocalesWithFallback } from '../../helpers/utils'

const props = defineProps({
  id: {
    type: String,
    required: true
  },
  page: {
    type: Number,
    default: 1
  },
  title: {
    type: String,
    required: true
  },
  description: {
    type: String,
    default: ''
  },
  channelId: {
    type: String,
    required: true
  },
  channelName: {
    type: String,
    required: true
  },
  channelThumbnail: {
    type: String,
    required: true
  },
  published: {
    type: Number,
    required: true
  },
  viewCount: {
    type: Number,
    default: null
  },
  danmakuCount: {
    type: Number,
    default: null
  },
  subscriptionCountText: {
    type: String,
    default: ''
  },
  likeCount: {
    type: Number,
    default: null
  },
  coinCount: {
    type: Number,
    default: null
  },
  favoriteCount: {
    type: Number,
    default: null
  },
  getTimestamp: {
    type: Function,
    required: true
  },
  playlistId: {
    type: String,
    default: null
  },
  /** @type {import('vue').PropType<() => { index: number, reverse: boolean, shuffle: boolean, loop: boolean }>} */
  getPlaylistState: {
    type: Function,
    required: true
  },
  lengthSeconds: {
    type: Number,
    required: true
  },
  videoThumbnail: {
    type: String,
    required: true
  },
  inUserPlaylist: {
    type: Boolean,
    required: true
  },
  canSaveWatchedProgress: {
    type: Boolean,
    required: true
  },
  hasLegacyFormats: {
    type: Boolean,
    default: false
  },
  videoSponsorLabel: {
    type: Object,
    default: null
  },
})

const emit = defineEmits([
  'change-format',
  'pause-player',
  'save-watched-progress',
  'reload-player',
])

const USING_ELECTRON = process.env.IS_ELECTRON

const { locale, t } = useI18n()

/** @type {import('vue').ComputedRef<boolean>} */
const hideSharingActions = computed(() => store.getters.getHideSharingActions)

/** @type {import('vue').ComputedRef<boolean>} */
const hideUnsubscribeButton = computed(() => store.getters.getHideUnsubscribeButton)

/** @type {import('vue').ComputedRef<boolean>} */
const hideUploader = computed(() => store.getters.getHideUploader)

const displayChannelThumbnail = computed(() => {
  return props.channelThumbnail ? resizeBiliImage(props.channelThumbnail, { width: 96, height: 96 }) : ''
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideVideoLikesAndDislikes = computed(() => store.getters.getHideVideoLikesAndDislikes)

const parsedLikeCount = computed(() => {
  if (hideVideoLikesAndDislikes.value || props.likeCount == null) {
    return null
  }

  return formatNumber(props.likeCount)
})

const parsedCoinCount = computed(() => {
  if (hideVideoLikesAndDislikes.value || props.coinCount == null) {
    return null
  }

  return t('Video.Counts.Coins', { count: formatNumber(props.coinCount) })
})

const parsedFavoriteCount = computed(() => {
  if (hideVideoLikesAndDislikes.value || props.favoriteCount == null) {
    return null
  }

  return t('Video.Counts.Favorites', { count: formatNumber(props.favoriteCount) })
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideVideoViews = computed(() => store.getters.getHideVideoViews)

const parsedViewCount = computed(() => {
  if (hideVideoViews.value || props.viewCount == null) {
    return null
  }

  return t('Global.Counts.View Count', { count: formatNumber(props.viewCount) }, props.viewCount)
})

const parsedDanmakuCount = computed(() => {
  if (hideVideoViews.value || props.danmakuCount == null) {
    return null
  }

  return t('Video.Counts.Danmaku', { count: formatNumber(props.danmakuCount) })
})

const dateString = computed(() => {
  if (!props.published) { return '' }
  const locales = getLocalesWithFallback(locale.value)
  const formatter = new Intl.DateTimeFormat(locales, { dateStyle: 'medium' })
  const localeDateString = formatter.format(props.published)
  // replace spaces with no break spaces to make the date act as a single entity while wrapping
  return localeDateString.replaceAll(' ', '\u00A0')
})

const publishedString = computed(() => t('Video.Published on'))

const formatTypeOptions = computed(() => {
  const options = [
    {
      label: t('Change Format.Use Dash Formats'),
      value: 'dash'
    },
    {
      label: t('Change Format.Use Audio Formats'),
      value: 'audio'
    }
  ]

  if (props.hasLegacyFormats) {
    options.splice(1, 0, {
      label: t('Change Format.Use Legacy Formats'),
      value: 'legacy'
    })
  }

  return options
})

/**
 * @param {'dash' | 'legacy' | 'audio'} value
 */
function changeFormat(value) {
  emit('change-format', value)
}

function reloadPlayer() {
  emit('reload-player')
}

const watchedProgressSavingInSemiAutoMode = computed(() => {
  return store.getters.getWatchedProgressSavingMode === 'semi-auto'
})

function saveWatchedProgressManually() {
  emit('save-watched-progress')
}

/** @type {import('vue').ComputedRef<boolean>} */
const rememberHistory = computed(() => store.getters.getRememberHistory)

const historyEntryExists = computed(() => store.getters.getHistoryCacheById[props.id] !== undefined)

/** @type {import('vue').ComputedRef<string>} */
const externalPlayer = computed(() => store.getters.getExternalPlayer)

/** @type {import('vue').ComputedRef<number>} */
const defaultPlayback = computed(() => store.getters.getDefaultPlayback)

function buildVideoThumbnails() {
  return props.videoThumbnail ? [{ url: props.videoThumbnail, quality: 'high' }] : []
}

function handleExternalPlayer() {
  emit('pause-player')

  let payload

  // Only play video in non playlist mode when user playlist detected
  if (props.inUserPlaylist) {
    payload = {
      videoId: props.id,
      page: props.page,
      startTime: props.getTimestamp(),
      playbackRate: defaultPlayback.value,
    }
  } else {
    const playlistState = props.getPlaylistState()

    payload = {
      videoId: props.id,
      page: props.page,
      playlistId: props.playlistId,
      startTime: props.getTimestamp(),
      playbackRate: defaultPlayback.value,
      playlistIndex: playlistState.index,
      playlistReverse: playlistState.reverse,
      playlistShuffle: playlistState.shuffle,
      playlistLoop: playlistState.loop
    }
  }

  if (process.env.IS_ELECTRON) {
    window.ftElectron.openInExternalPlayer(payload)
  }

  if (rememberHistory.value) {
    // Marking as watched
    const videoData = {
      videoId: props.id,
      title: props.title,
      author: props.channelName,
      authorId: props.channelId,
      published: props.published,
      description: props.description,
      viewCount: props.viewCount,
      lengthSeconds: props.lengthSeconds,
      videoThumbnails: buildVideoThumbnails(),
      watchProgress: 0,
      timeWatched: Date.now(),
      isLive: false,
      type: 'video'
    }

    store.dispatch('updateHistory', videoData)

    if (!historyEntryExists.value) {
      showToast(t('Video.Video has been marked as watched'))
    }
  }
}

function updateMediaSessionMetadata() {
  if (process.env.IS_ELECTRON || 'mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: props.title,
      artist: props.channelName,
      artwork: props.videoThumbnail
        ? [{ src: resizeBiliImage(props.videoThumbnail, { width: 672, height: 378 }) }]
        : []
    })
  }
}

onMounted(updateMediaSessionMetadata)
watch([() => props.title, () => props.channelName, () => props.videoThumbnail], updateMediaSessionMetadata)

const showPlaylists = computed(() => !store.getters.getHidePlaylists)

function togglePlaylistPrompt() {
  const videoData = {
    videoId: props.id,
    title: props.title,
    author: props.channelName,
    authorId: props.channelId,
    description: props.description,
    viewCount: props.viewCount,
    lengthSeconds: props.lengthSeconds,
    published: props.published,
    videoThumbnails: buildVideoThumbnails(),
    type: 'video',
  }

  store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [videoData] })
}

const quickBookmarkPlaylist = computed(() => store.getters.getQuickBookmarkPlaylist)

const isQuickBookmarkEnabled = computed(() => quickBookmarkPlaylist.value != null)

const isInQuickBookmarkPlaylist = computed(() => {
  if (!isQuickBookmarkEnabled.value) { return false }

  const id = props.id

  return quickBookmarkPlaylist.value.videos.some((video) => {
    return video.videoId === id
  })
})

const quickBookmarkIconText = computed(() => {
  if (!isQuickBookmarkEnabled.value) { return '' }

  const translationProperties = {
    playlistName: quickBookmarkPlaylist.value.playlistName,
  }
  return isInQuickBookmarkPlaylist.value
    ? t('User Playlists.Remove from Favorites', translationProperties)
    : t('User Playlists.Add to Favorites', translationProperties)
})

const quickBookmarkIconTheme = computed(() => isInQuickBookmarkPlaylist.value ? 'base favorite' : 'base')

function toggleQuickBookmarked() {
  if (!isQuickBookmarkEnabled.value) {
    return
  }

  if (isInQuickBookmarkPlaylist.value) {
    removeFromQuickBookmarkPlaylist()
  } else {
    addToQuickBookmarkPlaylist()
  }
}

function addToQuickBookmarkPlaylist() {
  const videoData = {
    videoId: props.id,
    title: props.title,
    author: props.channelName,
    authorId: props.channelId,
    lengthSeconds: props.lengthSeconds,
    published: props.published,
    videoThumbnails: buildVideoThumbnails(),
    type: 'video',
  }

  store.dispatch('addVideo', {
    _id: quickBookmarkPlaylist.value._id,
    videoData,
  })

  showToast(t('Video.Video has been saved'))
}

function removeFromQuickBookmarkPlaylist() {
  store.dispatch('removeVideo', {
    _id: quickBookmarkPlaylist.value._id,
    videoId: props.id,
  })

  showToast(t('Video.Video has been removed from your saved list'))
}

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

const sponsorLabelCategory = computed(() => props.videoSponsorLabel?.category || '')

const sponsorLabelText = computed(() => {
  if (!sponsorLabelCategory.value) { return '' }
  return translateSponsorBlockCategory(sponsorLabelCategory.value)
})

const sponsorLabelColorClass = computed(() => {
  const raw = sponsorLabelCategory.value
  if (!raw) { return '' }
  const normalized = raw.startsWith('aigc') ? 'aigc' : raw
  let color
  switch (normalized) {
    case 'sponsor':
      color = store.getters.getSponsorBlockSponsor?.color || 'Green'
      break
    case 'selfpromo':
      color = store.getters.getSponsorBlockSelfPromo?.color || 'Yellow'
      break
    case 'interaction':
      color = store.getters.getSponsorBlockInteraction?.color || 'Pink'
      break
    case 'intro':
      color = store.getters.getSponsorBlockIntro?.color || 'Cyan'
      break
    case 'outro':
      color = store.getters.getSponsorBlockOutro?.color || 'Blue'
      break
    case 'preview':
    case 'recap':
      color = store.getters.getSponsorBlockRecap?.color || 'Indigo'
      break
    case 'music_offtopic':
      color = store.getters.getSponsorBlockMusicOffTopic?.color || 'Orange'
      break
    case 'filler':
      color = store.getters.getSponsorBlockFiller?.color || 'Purple'
      break
    case 'poi_highlight':
      color = store.getters.getSponsorBlockPoiHighlight?.color || 'Pink'
      break
    case 'padding':
      color = store.getters.getSponsorBlockPadding?.color || 'Purple'
      break
    case 'jumpscare':
      color = store.getters.getSponsorBlockJumpscare?.color || 'Red'
      break
    case 'exclusive_access':
      color = store.getters.getSponsorBlockExclusiveAccess?.color || 'Teal'
      break
    case 'aigc':
      color = store.getters.getSponsorBlockAigc?.color || 'DeepPurple'
      break
    default:
      color = 'Green'
  }
  return `main${color}`
})
</script>

<style scoped src="./WatchVideoInfo.css" />
<style scoped>
.biliStatsRow {
  align-items: center;
  color: var(--tertiary-text-color);
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  justify-content: flex-end;
}

.biliStatItem {
  align-items: center;
  display: inline-flex;
  gap: 4px;
  white-space: nowrap;
}

.sponsorCategoryPill {
  align-items: center;
  background-color: var(--primary-color, var(--accent-color));
  border-radius: 999px;
  color: var(--text-with-main-color, #fff);
  display: inline-flex;
  font-size: 12px;
  font-weight: 600;
  gap: 5px;
  line-height: 1.4;
  padding-block: 2px;
  padding-inline: 10px;
  white-space: nowrap;
}
</style>
