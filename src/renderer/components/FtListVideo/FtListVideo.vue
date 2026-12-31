<template>
  <div
    ref="cardRef"
    class="ft-list-video ft-list-item"
    :class="{
      list: effectiveListTypeIsList,
      grid: !effectiveListTypeIsList,
      [appearance]: true,
      watched: addWatchedStyle
    }"
  >
    <div
      v-if="showGrabBar"
      class="grabBar"
      :class="{
        grabBarDisabled: !grabBarEnabled,
      }"
    >
      <FontAwesomeIcon
        :icon="['fas', 'fa-bars']"
      />
    </div>
    <div
      ref="thumbnailElement"
      class="videoThumbnail"
      draggable="true"
      @dragstart="onDragStart"
    >
      <RouterLink
        class="thumbnailLink"
        tabindex="-1"
        :to="watchVideoRouterLink"
        @click.capture="handleWatchPageLinkClick"
      >
        <img
          :src="thumbnail"
          class="thumbnailImage"
          :class="{ blur: blurThumbnails || shouldBlurForSponsorLabel }"
          decoding="async"
          loading="lazy"
          alt=""
        >
      </RouterLink>
      <div
        v-if="sponsorLabelText"
        class="sponsorLabelBadge"
        :class="[
          sponsorLabelColorClass,
          { belowWatched: addWatchedStyle }
        ]"
        :title="t('Video.Full Video Label Tooltip', { category: sponsorLabelText })"
        data-sponsor-video-label="true"
      >
        <FontAwesomeIcon
          :icon="['fas', 'tag']"
          aria-hidden="true"
        />
        <span>{{ sponsorLabelText }}</span>
      </div>
      <div
        v-if="isLive || isUpcoming || isStation || (displayDuration !== '' && displayDuration !== '0:00')"
        class="videoDuration"
        :class="{
          live: (isLive || isStation),
          upcoming: isUpcoming
        }"
      >
        <template v-if="isLive">
          <FontAwesomeIcon
            :icon="['fa', 'tower-broadcast']"
            class="liveIcon"
          />
          {{ t("Video.Live") }}
        </template>
        <template v-else-if="isUpcoming">
          {{ t("Video.Upcoming") }}
        </template>
        <template v-else-if="isStation">
          <FontAwesomeIcon
            :icon="['fa', 'tower-broadcast']"
            class="liveIcon"
          />
          {{ t("Video.Station") }}
        </template>
        <template v-else>
          <FontAwesomeIcon
            v-if="isMusic"
            :icon="['fa', 'music']"
            class="musicIcon"
          />
          {{ displayDuration }}
        </template>
      </div>
      <FtIconButton
        v-if="externalPlayer !== '' && !externalPlayerIsDefaultViewingMode"
        :title="t('Video.External Player.OpenInTemplate', { externalPlayer })"
        :icon="['fas', 'external-link-alt']"
        class="externalPlayerIcon"
        theme="base"
        :padding="appearance === 'watchPlaylistItem' ? 6 : 7"
        :size="appearance === 'watchPlaylistItem' ? 12 : 16"
        draggable="true"
        @click="handleExternalPlayer"
        @dragstart="onDragStart"
      />
      <span
        class="playlistIcons"
        draggable="true"
        @dragstart="onDragStart"
      >
        <FtIconButton
          v-if="showPlaylists"
          :title="t('User Playlists.Add to Playlist')"
          :icon="['fas', 'plus']"
          class="addToPlaylistIcon"
          :class="alwaysShowAddToPlaylistButton ? 'alwaysVisible' : ''"
          :padding="playlistIconPadding"
          :size="playlistIconSize"
          @click="togglePlaylistPrompt"
        />
        <FtIconButton
          v-if="showPlaylists && isQuickBookmarkEnabled && quickBookmarkButtonEnabled"
          :title="quickBookmarkIconText"
          :icon="isInQuickBookmarkPlaylist ? ['fas', 'check'] : ['fas', 'bookmark']"
          class="quickBookmarkVideoIcon"
          :class="{
            bookmarked: isInQuickBookmarkPlaylist,
            alwaysVisible: alwaysShowAddToPlaylistButton,
          }"
          :theme="quickBookmarkIconTheme"
          :padding="playlistIconPadding"
          :size="playlistIconSize"
          @click="toggleQuickBookmarked"
        />
        <FtIconButton
          v-if="inUserPlaylist && canMoveVideoUp && !allowRowDrag"
          :title="t('User Playlists.Move Video Up')"
          :icon="effectiveListTypeIsList ? ['fas', 'arrow-up'] : ['fas', 'arrow-left']"
          class="upArrowIcon"
          :padding="playlistIconPadding"
          :size="playlistIconSize"
          @click="moveVideoUp"
        />
        <FtIconButton
          v-if="inUserPlaylist && canMoveVideoDown && !allowRowDrag"
          :title="t('User Playlists.Move Video Down')"
          :icon="effectiveListTypeIsList ? ['fas', 'arrow-down'] : ['fas', 'arrow-right']"
          class="downArrowIcon"
          :padding="playlistIconPadding"
          :size="playlistIconSize"
          @click="moveVideoDown"
        />
        <FtIconButton
          v-if="inUserPlaylist && canRemoveFromPlaylist"
          :title="t('User Playlists.Remove from Playlist')"
          :icon="['fas', 'trash']"
          class="trashIcon"
          :padding="playlistIconPadding"
          :size="playlistIconSize"
          @click="removeFromPlaylist"
        />
      </span>
      <div
        v-if="addWatchedStyle"
        class="videoWatched"
      >
        {{ t("Video.Watched") }}
      </div>
      <div
        v-if="historyEntryExists"
        class="watchedProgressBar"
        :style="{ inlineSize: progressPercentage + '%' }"
      />
    </div>
    <div
      class="info"
      draggable="true"
      @dragstart="onDragStart"
    >
      <RouterLink
        class="title"
        :to="watchVideoRouterLink"
        @click.capture="handleWatchPageLinkClick"
      >
        <h3
          class="h3Title"
          dir="auto"
        >
          {{ displayTitle }}
        </h3>
      </RouterLink>
      <div class="infoLine">
        <RouterLink
          v-if="!disableChannelLinks && channelId !== null"
          class="channelName"
          dir="auto"
          :to="`/channel/${channelId}`"
        >
          {{ channelName }}
        </RouterLink>
        <bdi v-else-if="channelName !== null">
          {{ channelName }}
        </bdi>
        <span
          v-if="!isLive && !isUpcoming && !isPremium && !isStation && !hideViews && viewCount != null"
          class="viewCount"
        >
          <template v-if="channelId !== null || channelName !== null"> • </template>
          {{ t('Global.Counts.View Count', { count: formattedViewCount }, viewCount) }}
        </span>
        <span
          v-if="uploadedTime !== '' && !isLive && !isStation"
          class="uploadedTime"
        > • {{ uploadedTime }}</span>
        <span
          v-if="(isLive || isStation) && !hideViews"
          class="viewCount"
        > • {{ t('Global.Counts.Watching Count', { count: parsedViewCount }, viewCount) }}</span>
      </div>
      <div
        v-if="is4k || hasCaptions || is8k || isNew || isVr180 || isVr360 || is3D"
        class="videoTagLine"
      >
        <div
          v-if="isNew"
          class="videoTag"
          :aria-label="t('Search Listing.Label.New')"
          role="img"
        >
          {{ t('Search Listing.Label.New') }}
        </div>
        <div
          v-if="is4k"
          class="videoTag"
          :aria-label="t('Search Listing.Label.4K')"
          role="img"
        >
          {{ t('Search Listing.Label.4K') }}
        </div>
        <div
          v-if="is8k"
          class="videoTag"
          :aria-label="t('Search Listing.Label.8K')"
          role="img"
        >
          {{ t('Search Listing.Label.8K') }}
        </div>
        <div
          v-if="isVr180"
          class="videoTag"
          :aria-label="t('Search Listing.Label.VR180')"
          role="img"
        >
          {{ t('Search Listing.Label.VR180') }}
        </div>
        <div
          v-if="isVr360"
          class="videoTag"
          :aria-label="t('Search Listing.Label.360 Video')"
          role="img"
        >
          {{ t('Search Listing.Label.360 Video') }}
        </div>
        <div
          v-if="is3D"
          class="videoTag"
          :aria-label="t('Search Listing.Label.3D')"
          role="img"
        >
          {{ t('Search Listing.Label.3D') }}
        </div>
        <div
          v-if="hasCaptions"
          class="videoTag"
          :aria-label="t('Search Listing.Label.Closed Captions')"
          role="img"
        >
          {{ t('Search Listing.Label.Subtitles') }}
        </div>
      </div>
      <div class="buttonStack">
        <FtIconButton
          ref="optionsButton"
          class="optionsButton"
          :icon="['fas', 'ellipsis-v']"
          :title="t('Video.More Options')"
          theme="base-no-default"
          :size="16"
          :use-shadow="false"
          dropdown-position-x="left"
          :dropdown-options="dropdownOptions"
          @click="handleOptionsClick"
        />
      </div>
      <p
        v-if="description && effectiveListTypeIsList && appearance === 'result'"
        v-safer-html="description"
        class="description"
        dir="auto"
      />
      <div
        v-if="effectiveListTypeIsList"
        class="restArea"
      >
        &nbsp;
      </div>
    </div>
  </div>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import FtIconButton from '../FtIconButton/FtIconButton.vue'
import { vSaferHtml } from '../../directives/vSaferHtml.js'

import store from '../../store/index'

import { fixUrl, resizeBiliImage } from '../../helpers/api/bilibili.js'
import { translateSponsorBlockCategory } from '../../helpers/player/utils.js'
import { fetchBsbVideoLabel } from '../../helpers/sponsorblock.js'
import {
  copyToClipboard,
  formatDurationAsTimestamp,
  formatNumber,
  getRelativeTimeFromDate,
  isNumberRounded,
  openExternalLink,
  showToast,
  toDistractionFreeTitle
} from '../../helpers/utils.js'
import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'

const props = defineProps({
  allowRowDrag: { type: Boolean, default: false },
  data: {
    type: Object,
    required: true
  },
  playlistId: {
    type: String,
    default: null
  },
  playlistType: {
    type: String,
    default: null
  },
  playlistItemId: {
    type: String,
    default: null
  },
  playlistIndex: {
    type: Number,
    default: null
  },
  playlistReverse: {
    type: Boolean,
    default: false
  },
  playlistShuffle: {
    type: Boolean,
    default: false
  },
  playlistLoop: {
    type: Boolean,
    default: false
  },
  forceListType: {
    type: String,
    default: null
  },
  appearance: {
    type: String,
    required: true
  },
  showVideoWithLastViewedPlaylist: {
    type: Boolean,
    default: false
  },
  alwaysShowAddToPlaylistButton: {
    type: Boolean,
    default: false,
  },
  quickBookmarkButtonEnabled: {
    type: Boolean,
    default: true,
  },
  canMoveVideoUp: {
    type: Boolean,
    default: false,
  },
  canMoveVideoDown: {
    type: Boolean,
    default: false,
  },
  canRemoveFromPlaylist: {
    type: Boolean,
    default: false,
  },
  layout: {
    type: String,
    default: 'list',
  },
  showGrabBar: {
    type: Boolean,
    default: false,
  },
  grabBarEnabled: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits([
  'move-video-down',
  'move-video-up',
  'move-video-to-the-top',
  'move-video-to-the-bottom',
  'pause-player',
  'remove-from-playlist'
])

const { locale, t } = useI18n()
const route = useRoute()

const id = ref('')
const title = ref('')
const channelName = ref(null)
const channelId = ref(null)
const collaborators = ref([])
const viewCount = ref(0)
const parsedViewCount = ref('')
const uploadedTime = ref('')
const lengthSeconds = ref(0)
const duration = ref('')
const description = ref('')
const published = ref(undefined)
const isLive = ref(false)
const is4k = ref(false)
const is8k = ref(false)
const isNew = ref(false)
const isVr180 = ref(false)
const isVr360 = ref(false)
const is3D = ref(false)
const hasCaptions = ref(false)
const isUpcoming = ref(false)
const isStation = ref(false)
const isMusic = ref(false)
const isPremium = ref(false)
const hideViews = ref(false)

const historyEntry = computed(() => store.getters.getHistoryCacheById[id.value])

const historyEntryExists = computed(() => historyEntry.value !== undefined)

const watchProgress = computed(() => {
  if (!historyEntryExists.value || !watchedProgressSavingEnabled.value) {
    return 0
  }

  return historyEntry.value.watchProgress
})

/** @type {import('vue').ComputedRef<'grid' | 'list'>} */
const listType = computed(() => store.getters.getListType)

const effectiveListTypeIsList = computed(() => {
  return (listType.value === 'list' || props.forceListType === 'list') &&
    props.forceListType !== 'grid'
})

/** @type {import('vue').ComputedRef<'' | 'start' | 'middle' | 'end' | 'hidden' | 'blur'>} */
const thumbnailPreference = computed(() => store.getters.getThumbnailPreference)

/** @type {import('vue').ComputedRef<boolean>} */
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)

const showPlaylists = computed(() => !store.getters.getHidePlaylists)

const inHistory = computed(() => {
  // When in the history page, showing relative dates isn't very useful.
  // We want to show the exact date instead
  return route.name === 'history'
})

const inSubscriptions = computed(() => route.name === 'subscriptions' || route.name === 'default')

const inUserPlaylist = computed(() => playlistTypeFinal.value === 'user' || selectedUserPlaylist.value != null)

/** @type {import('vue').ComputedRef<any>} */
const selectedUserPlaylist = computed(() => {
  if (playlistIdFinal.value == null || playlistIdFinal.value === '') { return null }

  return store.getters.getPlaylist(playlistIdFinal.value)
})

const progressPercentage = computed(() => {
  if (typeof lengthSeconds.value !== 'number' || lengthSeconds.value === 0) {
    return 0
  }

  const percentage = (Math.ceil(watchProgress.value) / lengthSeconds.value) * 100
  return Math.min(percentage, 100)
})

/** @type {import('vue').ComputedRef<Set<string>>} */
const hiddenChannelsIdSet = computed(() => store.getters.getChannelsHiddenIdSet)

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorBlock = computed(() => store.getters.getUseSponsorBlock)

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorSkipperNet = computed(() => Boolean(store.getters.getUseSponsorSkipperNet))

/** @type {import('vue').ComputedRef<string>} */
const sponsorBlockVideoLabelMode = computed(() => store.getters.getSponsorBlockVideoLabelMode || 'overlay')

/** @type {import('vue').ComputedRef<string>} */
const sponsorBlockUrl = computed(() => store.getters.getSponsorBlockUrl || '')

/** @type {import('vue').ComputedRef<any[]>} */
const sponsorBlockExcludedChannels = computed(() => JSON.parse(store.getters.getSponsorBlockExcludedChannels))

const cardRef = useTemplateRef('cardRef')
const isCardVisible = ref(false)
const videoSponsorLabel = ref(null)
let sponsorLabelFetchGeneration = 0
/** @type {IntersectionObserver | null} */
let visibilityObserver = null

const sponsorLabelText = computed(() => {
  if (!useSponsorBlock.value || sponsorBlockVideoLabelMode.value === 'disabled') { return '' }
  const category = videoSponsorLabel.value?.category
  return category ? translateSponsorBlockCategory(category) : ''
})

const shouldBlurForSponsorLabel = computed(() => {
  return sponsorBlockVideoLabelMode.value === 'blur' && Boolean(sponsorLabelText.value)
})

const sponsorLabelColorClass = computed(() => {
  const raw = videoSponsorLabel.value?.category || ''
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

async function maybeLoadSponsorVideoLabel() {
  const generation = ++sponsorLabelFetchGeneration
  const videoId = id.value

  if (
    !isCardVisible.value ||
    !useSponsorBlock.value ||
    sponsorBlockVideoLabelMode.value === 'disabled' ||
    !videoId ||
    !/^BV1/i.test(videoId)
  ) {
    videoSponsorLabel.value = null
    return
  }

  try {
    const label = await fetchBsbVideoLabel(videoId, {
      baseUrl: sponsorBlockUrl.value || undefined
    })
    if (generation !== sponsorLabelFetchGeneration) { return }
    videoSponsorLabel.value = label || null
  } catch {
    if (generation !== sponsorLabelFetchGeneration) { return }
    videoSponsorLabel.value = null
  }
}

onMounted(() => {
  if (typeof IntersectionObserver !== 'undefined' && cardRef.value) {
    visibilityObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        isCardVisible.value = true
        visibilityObserver?.disconnect()
        visibilityObserver = null
      }
    }, { rootMargin: '120px' })
    visibilityObserver.observe(cardRef.value)
  } else {
    isCardVisible.value = true
  }
})

onBeforeUnmount(() => {
  sponsorLabelFetchGeneration++
  if (visibilityObserver) {
    visibilityObserver.disconnect()
    visibilityObserver = null
  }
})

watch(
  [id, isCardVisible, useSponsorBlock, sponsorBlockVideoLabelMode, sponsorBlockUrl],
  () => {
    maybeLoadSponsorVideoLabel()
  }
)

/** @type {import('vue').ComputedRef<boolean>} */
const hideSharingActions = computed(() => store.getters.getHideSharingActions)

const dropdownOptions = computed(() => {
  const options = [
    {
      label: historyEntryExists.value
        ? t('Video.Remove From History')
        : t('Video.Mark As Watched'),
      value: 'history'
    },
  ]
  if (inUserPlaylist.value) {
    if (props.canMoveVideoUp || props.canMoveVideoDown) {
      options.push({
        type: 'divider'
      })
    }
    if (props.canMoveVideoUp) {
      options.push({
        label: t('User Playlists.Move Video to the Top'),
        value: 'moveVideoTop'
      })
    }
    if (props.canMoveVideoDown) {
      options.push({
        label: t('User Playlists.Move Video to the Bottom'),
        value: 'moveVideoBottom'
      })
    }
  }
  if (!hideSharingActions.value) {
    options.push(
      {
        type: 'divider'
      },
      {
        label: t('Share.Copy Bilibili Link'),
        value: 'copyBilibili'
      },
      {
        label: t('Share.Open in Bilibili'),
        value: 'openBilibili'
      },
    )
  }

  if (channelId.value !== null) {
    if (!inSubscriptions.value) {
      const channelShouldBeHidden = hiddenChannelsIdSet.value.has(channelId.value)

      options.push(
        {
          type: 'divider'
        },

        channelShouldBeHidden
          ? {
              label: t('Video.Unhide Channel'),
              value: 'unhideChannel'
            }
          : {
              label: t('Video.Hide Channel'),
              value: 'hideChannel'
            }
      )
    }

    if (useSponsorBlock.value || useSponsorSkipperNet.value) {
      const isSponsorBlockChannelExcluded = sponsorBlockExcludedChannels.value.some(c => c.name === channelId.value)

      options.push(
        {
          type: 'divider'
        },

        isSponsorBlockChannelExcluded
          ? {
              label: t('Video.Enable SponsorBlock on Channel'),
              value: 'enableSponsorBlockOnChannel'
            }
          : {
              label: t('Video.Disable SponsorBlock on Channel'),
              value: 'disableSponsorBlockOnChannel'
            }
      )
    }
  }

  return options
})

function getBilibiliVideoUrl() {
  const baseUrl = `https://www.bilibili.com/video/${id.value}`
  if (props.data.page != null && props.data.page > 1) {
    return `${baseUrl}?p=${props.data.page}`
  }
  return baseUrl
}

/**
 * @param {string} option
 */
function handleOptionsClick(option) {
  switch (option) {
    case 'history':
      if (historyEntryExists.value) {
        removeFromWatched()
      } else {
        markAsWatched()
      }
      break
    case 'moveVideoTop':
      moveVideoToTheTop()
      break
    case 'moveVideoBottom':
      moveVideoToTheBottom()
      break
    case 'copyBilibili':
      copyToClipboard(getBilibiliVideoUrl(), { messageOnSuccess: t('Share.Bilibili URL copied to clipboard') })
      break
    case 'openBilibili':
      openExternalLink(getBilibiliVideoUrl())
      break
    case 'hideChannel': {
      const name = collaborators.value.length > 0 ? collaborators.value[0].name : channelName.value
      hideChannel(name, channelId.value)
      break
    }
    case 'unhideChannel': {
      const name = collaborators.value.length > 0 ? collaborators.value[0].name : channelName.value
      unhideChannel(name, channelId.value)
      break
    }
    case 'disableSponsorBlockOnChannel':
      disableSponsorBlockOnChannel(channelName.value, channelId.value)
      break
    case 'enableSponsorBlockOnChannel':
      enableSponsorBlockOnChannel(channelName.value, channelId.value)
      break
  }

  if (props.allowRowDrag && (option === 'moveVideoTop' || option === 'moveVideoBottom')) {
    // wait until Enter has finished being handled before focusing the menu button
    requestAnimationFrame(() => optionsButton.value?.focus())
  }
}

const resolvedThumbnailUrl = computed(() => {
  const url = props.data?.videoThumbnails?.[0]?.url ?? props.data?.thumbnail
  if (typeof url === 'string' && url.length > 0) {
    return fixUrl(url)
  }
  return ''
})

const isCompactThumbnailCard = computed(() => {
  return props.appearance === 'recommendation' || props.appearance === 'watchPlaylistItem'
})

const thumbnail = computed(() => {
  if (thumbnailPreference.value === 'hidden') {
    return thumbnailPlaceholder
  }

  if (!resolvedThumbnailUrl.value) {
    return thumbnailPlaceholder
  }

  return isCompactThumbnailCard.value
    ? resizeBiliImage(resolvedThumbnailUrl.value, { width: 336, height: 190 })
    : resizeBiliImage(resolvedThumbnailUrl.value, { width: 672, height: 378 })
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideVideoViews = computed(() => store.getters.getHideVideoViews)

const addWatchedStyle = computed(() => historyEntryExists.value && !inHistory.value)

/** @type {import('vue').ComputedRef<string>} */
const externalPlayer = computed(() => store.getters.getExternalPlayer)

/** @type {import('vue').ComputedRef<boolean>} */
const externalPlayerIsDefaultViewingMode = computed(() => {
  return process.env.IS_ELECTRON && externalPlayer.value !== '' && store.getters.getDefaultViewingMode === 'external_player'
})

/** @type {import('vue').ComputedRef<number>} */
const defaultPlayback = computed(() => store.getters.getDefaultPlayback)

const watchedProgressSavingEnabled = computed(() => {
  return ['auto', 'semi-auto'].includes(store.getters.getWatchedProgressSavingMode)
})

/** @type {import('vue').ComputedRef<boolean>} */
const rememberHistory = computed(() => store.getters.getRememberHistory)

/** @type {import('vue').ComputedRef<boolean>} */
const saveVideoHistoryWithLastViewedPlaylist = computed(() => store.getters.getSaveVideoHistoryWithLastViewedPlaylist)

/** @type {import('vue').ComputedRef<boolean>} */
const showDistractionFreeTitles = computed(() => store.getters.getShowDistractionFreeTitles)

/** @type {import('vue').ComputedRef<string>} */
const displayTitle = computed(() => {
  if (showDistractionFreeTitles.value) {
    return toDistractionFreeTitle(title.value)
  } else {
    return title.value
  }
})

const displayDuration = computed(() => duration.value)

/** @type {import('vue').ComputedRef<{ playlistId: string | undefined, playlistType: string | undefined, playlistItemId: string | undefined } | undefined>} */
const playlistIdTypePairFinal = computed(() => {
  if (props.playlistId) {
    return {
      playlistId: props.playlistId,
      playlistType: props.playlistType,
      playlistItemId: props.playlistItemId,
    }
  }

  // Get playlist ID from history ONLY if option enabled
  if (!props.showVideoWithLastViewedPlaylist || !saveVideoHistoryWithLastViewedPlaylist.value) {
    return
  }

  return {
    playlistId: historyEntry.value?.lastViewedPlaylistId,
    playlistType: historyEntry.value?.lastViewedPlaylistType,
    playlistItemId: historyEntry.value?.lastViewedPlaylistItemId,
  }
})

const playlistIdFinal = computed(() => playlistIdTypePairFinal.value?.playlistId)
const playlistTypeFinal = computed(() => playlistIdTypePairFinal.value?.playlistType)
const playlistItemIdFinal = computed(() => playlistIdTypePairFinal.value?.playlistItemId)

const quickBookmarkPlaylist = computed(() => store.getters.getQuickBookmarkPlaylist)

const isQuickBookmarkEnabled = computed(() => quickBookmarkPlaylist.value != null)

/** @type {import('vue').ComputedRef<boolean>} */
const isInQuickBookmarkPlaylist = computed(() => {
  if (!isQuickBookmarkEnabled.value) { return false }

  const id_ = id.value

  return quickBookmarkPlaylist.value.videos.some((video) => {
    return video.videoId === id_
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

const playlistIconPadding = computed(() => props.appearance === 'watchPlaylistItem' ? 5 : 6)
const playlistIconSize = computed(() => props.appearance === 'watchPlaylistItem' ? 14 : 18)

const watchPageLinkQuery = computed(() => {
  const query = {}

  if (props.data.page != null) {
    query.p = props.data.page
  }

  if (playlistIdFinal.value) {
    query.playlistId = playlistIdFinal.value
  }

  if (playlistTypeFinal.value) {
    query.playlistType = playlistTypeFinal.value
  }

  if (playlistItemIdFinal.value) {
    query.playlistItemId = playlistItemIdFinal.value
  }

  return query
})

const watchVideoRouterLink = computed(() => ({
  path: `/watch/${id.value}`,
  query: watchPageLinkQuery.value,
}))

const disableChannelLinks = computed(() => store.getters.getDisableChannelLinks)

/**
 * @param {PointerEvent} event
 */
function handleWatchPageLinkClick(event) {
  if (externalPlayerIsDefaultViewingMode.value) {
    event.preventDefault()
    handleExternalPlayer()
  }
}

function handleExternalPlayer() {
  emit('pause-player')

  const payload = {
    videoId: id.value,
    ...(props.data.page != null && props.data.page > 1 ? { page: props.data.page } : {}),
    playlistId: playlistIdFinal.value,
    startTime: watchProgress.value,
    playbackRate: defaultPlayback.value,
    playlistIndex: props.playlistIndex,
    playlistReverse: props.playlistReverse,
    playlistShuffle: props.playlistShuffle,
    playlistLoop: props.playlistLoop,
  }
  // Only play video in non playlist mode when user playlist detected
  if (inUserPlaylist.value) {
    Object.assign(payload, {
      playlistId: null,
      playlistIndex: null,
      playlistReverse: null,
      playlistShuffle: null,
      playlistLoop: null,
    })
  }

  if (process.env.IS_ELECTRON) {
    window.ftElectron.openInExternalPlayer(payload)
  }

  if (rememberHistory.value) {
    markAsWatched()
  }
}

function parseVideoData() {
  id.value = props.data.videoId ?? ''
  title.value = props.data.title ?? ''

  channelName.value = props.data.author ?? null
  collaborators.value = props.data.collaborators ?? []

  if (props.data.authorId) {
    channelId.value = String(props.data.authorId)
  } else if (collaborators.value.length > 0) {
    channelId.value = String(collaborators.value[0].id)
  } else {
    channelId.value = null
  }

  if ((props.data.lengthSeconds === '' || props.data.lengthSeconds === '0:00' || props.data.lengthSeconds == null) && historyEntryExists.value) {
    lengthSeconds.value = historyEntry.value.lengthSeconds
    duration.value = formatDurationAsTimestamp(historyEntry.value.lengthSeconds)
  } else if (typeof props.data.lengthSeconds === 'number') {
    lengthSeconds.value = props.data.lengthSeconds
    duration.value = formatDurationAsTimestamp(props.data.lengthSeconds)
  } else {
    lengthSeconds.value = 0
    duration.value = ''
  }

  description.value = props.data.description ?? ''
  isStation.value = props.data.isStation === true
  isLive.value = !isStation.value && (props.data.isLive === true || props.data.liveNow === true)
  isUpcoming.value = Boolean(props.data.isUpcoming)
  isMusic.value = props.data.isMusic === true
  is4k.value = Boolean(props.data.is4k)
  is8k.value = Boolean(props.data.is8k)
  isNew.value = Boolean(props.data.isNew)
  isVr180.value = Boolean(props.data.isVr180)
  isVr360.value = Boolean(props.data.isVr360)
  is3D.value = Boolean(props.data.is3d)
  hasCaptions.value = Boolean(props.data.hasCaptions)
  isPremium.value = Boolean(props.data.premium)
  viewCount.value = props.data.viewCount ?? null

  uploadedTime.value = ''
  published.value = undefined
  if (typeof props.data.published === 'number' && props.data.published > 0 && !isLive.value && !isStation.value) {
    published.value = props.data.published

    if (inHistory.value) {
      uploadedTime.value = new Date(props.data.published).toLocaleDateString([locale.value, 'en'])
    } else {
      uploadedTime.value = getRelativeTimeFromDate(props.data.published, false)
    }
  }

  hideViews.value = false
  if (hideVideoViews.value) {
    hideViews.value = true
  } else if (props.data.viewCount !== undefined && props.data.viewCount !== null) {
    parsedViewCount.value = formatNumber(props.data.viewCount)
  } else if (props.data.viewCountText !== undefined) {
    parsedViewCount.value = props.data.viewCountText.replace(' views', '')
  } else {
    hideViews.value = true
  }
}

const formattedViewCount = computed(() => {
  if (isNumberRounded(viewCount.value)) {
    return formatNumber(viewCount.value, { notation: 'compact' })
  } else {
    return parsedViewCount.value
  }
})

function buildVideoThumbnailsPayload() {
  const thumbUrl = resolvedThumbnailUrl.value
  return thumbUrl ? [{ url: thumbUrl }] : []
}

function markAsWatched() {
  const videoData = {
    videoId: id.value,
    title: title.value,
    author: channelName.value,
    authorId: channelId.value,
    videoThumbnails: buildVideoThumbnailsPayload(),
    published: published.value,
    description: description.value,
    viewCount: viewCount.value,
    lengthSeconds: lengthSeconds.value,
    watchProgress: 0,
    timeWatched: Date.now(),
    isLive: false,
    isStation: false,
    isPremiere: false,
    type: 'video'
  }

  store.dispatch('updateHistory', videoData)

  if (!historyEntryExists.value) {
    showToast(t('Video.Video has been marked as watched'))
  }
}

function removeFromWatched() {
  store.dispatch('removeFromHistory', id.value)

  showToast(t('Video.Video has been removed from your history'))
}

function moveVideoToTheTop() {
  emit('move-video-to-the-top', id.value, props.playlistItemId)
}

function moveVideoToTheBottom() {
  emit('move-video-to-the-bottom', id.value, props.playlistItemId)
}

function togglePlaylistPrompt() {
  const videoData = {
    videoId: id.value,
    title: title.value,
    author: channelName.value,
    authorId: channelId.value,
    videoThumbnails: buildVideoThumbnailsPayload(),
    description: description.value,
    viewCount: viewCount.value,
    lengthSeconds: lengthSeconds.value,
    published: published.value,
  }

  store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [videoData] })
}

/**
 * @param {string} channelName
 * @param {string} channelId
 */
function hideChannel(channelName, channelId) {
  const newHiddenChannels = [...JSON.parse(store.getters.getChannelsHidden), { name: channelId, preferredName: channelName }]

  store.dispatch('updateChannelsHidden', JSON.stringify(newHiddenChannels))

  showToast(t('Channel Hidden', { channel: channelName }))
}

/**
 * @param {string} channelName
 * @param {string} channelId
 */
function unhideChannel(channelName, channelId) {
  store.dispatch('updateChannelsHidden', JSON.stringify(JSON.parse(store.getters.getChannelsHidden).filter(c => c.name !== channelId)))

  showToast(t('Channel Unhidden', { channel: channelName }))
}

/**
 * @param {string} channelName
 * @param {string} channelId
 */
function disableSponsorBlockOnChannel(channelName, channelId) {
  const newExcludedChannels = [...sponsorBlockExcludedChannels.value, { name: channelId, preferredName: channelName }]

  store.dispatch('updateSponsorBlockExcludedChannels', JSON.stringify(newExcludedChannels))

  showToast(t('SponsorBlock Disabled on Channel', { channel: channelName }))
}

/**
 * @param {string} channelName
 * @param {string} channelId
 */
function enableSponsorBlockOnChannel(channelName, channelId) {
  store.dispatch('updateSponsorBlockExcludedChannels', JSON.stringify(sponsorBlockExcludedChannels.value.filter(c => c.name !== channelId)))

  showToast(t('SponsorBlock Enabled on Channel', { channel: channelName }))
}

function toggleQuickBookmarked() {
  if (!isQuickBookmarkEnabled.value) {
    // This should be prevented by UI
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
    videoId: id.value,
    title: title.value,
    author: channelName.value,
    authorId: channelId.value,
    videoThumbnails: buildVideoThumbnailsPayload(),
    lengthSeconds: lengthSeconds.value,
    published: published.value,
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
    // Remove all playlist items with same videoId
    videoId: id.value,
  })

  showToast(t('Video.Video has been removed from your saved list'))
}

function moveVideoUp() {
  emit('move-video-up', id.value, props.playlistItemId)
}

function moveVideoDown() {
  emit('move-video-down', id.value, props.playlistItemId)
}

function removeFromPlaylist() {
  emit('remove-from-playlist', id.value, props.playlistItemId)
}

/**
 * @param {DragEvent} event
 */
function onDragStart(event) {
  if (props.allowRowDrag) { return }
  // Prevent drag event except links
  if (event.target.tagName !== 'A') {
    event.preventDefault()
    event.stopPropagation()
  }
}

parseVideoData()
watch(() => props.data, parseVideoData)

const optionsButton = useTemplateRef('optionsButton')
const thumbnailElement = useTemplateRef('thumbnailElement')

defineExpose({
  getThumbnailBounds: () => thumbnailElement.value?.getBoundingClientRect()
})
</script>

<style scoped src="./FtListVideo.scss" lang="scss" />
<style scoped>
.sponsorLabelBadge {
  align-items: center;
  background-color: var(--primary-color, var(--accent-color));
  border-radius: 5px;
  color: var(--text-with-main-color, #fff);
  display: inline-flex;
  font-size: 11px;
  font-weight: 600;
  gap: 4px;
  grid-column: 1;
  grid-row: 1;
  line-height: 1.2;
  margin-block-start: 4px;
  margin-inline-start: 4px;
  opacity: 0.92;
  padding-block: 3px;
  padding-inline: 6px;
  place-self: flex-start start;
  pointer-events: none;
  user-select: none;
  z-index: 2;
}

.sponsorLabelBadge.belowWatched {
  margin-block-start: 26px;
}
</style>
