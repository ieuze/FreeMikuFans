<template>
  <div
    class="ft-list-video ft-list-item"
    :class="{
      [appearance]: true,
      list: listType === 'list',
      grid: listType === 'grid'
    }"
  >
    <div
      class="videoThumbnail"
    >
      <RouterLink
        class="thumbnailLink"
        :to="playlistPageLinkTo"
        tabindex="-1"
        aria-hidden="true"
      >
        <img
          alt=""
          :src="thumbnailForDisplay"
          class="thumbnailImage"
          :class="{ blur: blurThumbnails }"
          decoding="async"
          loading="lazy"
        >
      </RouterLink>
      <div
        class="videoCountContainer"
      >
        <div class="background" />
        <div class="inner">
          <div>{{ videoCount }}</div>
          <div>
            <FontAwesomeIcon :icon="['fas', playlistTypeIcon]" />
          </div>
        </div>
      </div>
    </div>
    <div class="info">
      <RouterLink
        class="title"
        :to="playlistPageLinkTo"
      >
        <h3
          class="h3Title"
          dir="auto"
        >
          {{ titleForDisplay }}
        </h3>
      </RouterLink>
      <div class="infoLine">
        <RouterLink
          v-if="channelId && enableChannelLinks"
          class="channelName"
          dir="auto"
          :to="`/channel/${channelId}`"
        >
          {{ channelName }}
        </RouterLink>
        <bdi
          v-else-if="channelName"
          class="channelName"
        >
          {{ channelName }}
        </bdi>
      </div>
      <FtIconButton
        v-if="externalPlayer !== '' && !isUserPlaylist"
        :title="t('Video.External Player.OpenInTemplate', { externalPlayer })"
        :icon="['fas', 'external-link-alt']"
        class="externalPlayerButton"
        theme="base-no-default"
        :size="16"
        :use-shadow="false"
        @click="handleExternalPlayer"
      />
      <span
        v-if="isUserPlaylist"
        class="playlistIcons"
      >
        <FtIconButton
          :title="markedAsQuickBookmarkTarget ? t('User Playlists.Quick Bookmark Enabled') : t('User Playlists.Enable Quick Bookmark With This Playlist')"
          :icon="markedAsQuickBookmarkTarget ? ['fas', 'bookmark'] : ['far', 'bookmark']"
          :disabled="markedAsQuickBookmarkTarget"
          :theme="markedAsQuickBookmarkTarget ? 'secondary' : 'base-no-default'"
          :size="16"
          @disabled-click="handleQuickBookmarkEnabledDisabledClick"
          @click="enableQuickBookmarkForThisPlaylist"
        />
      </span>
    </div>
  </div>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtIconButton from '../FtIconButton/FtIconButton.vue'

import store from '../../store/index'

import { resizeBiliImage } from '../../helpers/api/bilibili'
import { showToast } from '../../helpers/utils'
import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'

const props = defineProps({
  data: {
    type: Object,
    required: true
  },
  appearance: {
    type: String,
    required: true
  },
  searchQueryText: {
    type: String,
    default: ''
  },
})

const { t } = useI18n()

/** @type {import('vue').ComputedRef<'grid' | 'list'>} */
const listType = computed(() => store.getters.getListType)

const isUserPlaylist = computed(() => props.data._id != null)

const playlistId = computed(() => {
  if (isUserPlaylist.value) {
    return props.data._id
  }
  return props.data.playlistId ?? props.data.id ?? ''
})

const title = computed(() => {
  if (isUserPlaylist.value) {
    return props.data.playlistName ?? ''
  }
  return props.data.title ?? props.data.name ?? ''
})

const titleForDisplay = computed(() => {
  if (typeof title.value !== 'string') {
    return ''
  }
  if (title.value.length <= 255) {
    return title.value
  }

  return `${title.value.slice(0, 255)}...`
})

const channelId = computed(() => {
  if (isUserPlaylist.value) {
    return ''
  }
  const id = props.data.authorId ?? props.data.channelId ?? null
  return id != null ? String(id) : null
})

const channelName = computed(() => {
  if (isUserPlaylist.value) {
    return ''
  }
  return props.data.author ?? props.data.channelName ?? ''
})

const videoCount = computed(() => {
  if (isUserPlaylist.value) {
    return props.data.videos?.length ?? 0
  }
  return props.data.videoCount ?? props.data.total ?? props.data.videos?.length ?? 0
})

const playlistTypeIcon = 'fa-list'

const thumbnail = computed(() => {
  if (isUserPlaylist.value) {
    const firstVideoThumb = props.data.videos?.[0]?.videoThumbnails?.[0]?.url
    return firstVideoThumb
      ? resizeBiliImage(firstVideoThumb, { width: 672, height: 378 })
      : thumbnailPlaceholder
  }

  const remoteThumb = props.data.thumbnail ??
    props.data.playlistThumbnail ??
    props.data.cover ??
    props.data.videos?.[0]?.videoThumbnails?.[0]?.url

  return typeof remoteThumb === 'string' && remoteThumb.length > 0
    ? resizeBiliImage(remoteThumb, { width: 672, height: 378 })
    : thumbnailPlaceholder
})

/** @type {import('vue').ComputedRef<boolean>} */
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)

/** @type {import('vue').ComputedRef<'' | 'start' | 'middle' | 'end' | 'hidden' | 'blur'>} */
const thumbnailPreference = computed(() => store.getters.getThumbnailPreference)

/** @type {import('vue').ComputedRef<string>} */
const thumbnailForDisplay = computed(() => {
  return thumbnailPreference.value !== 'hidden' ? thumbnail.value : thumbnailPlaceholder
})

const playlistTypeParam = computed(() => {
  if (isUserPlaylist.value) {
    return 'user'
  }
  if (playlistId.value.startsWith('season:')) {
    return 'bili_season'
  }
  if (playlistId.value.startsWith('series:')) {
    return 'bili_series'
  }
  return ''
})

// For `router-link` attribute `to`
const playlistPageLinkTo = computed(() => ({
  path: `/playlist/${playlistId.value}`,
  query: {
    playlistType: playlistTypeParam.value,
    searchQueryText: props.searchQueryText,
  },
}))

/** @type {import('vue').ComputedRef<string | null>} */
const quickBookmarkPlaylistId = computed(() => store.getters.getQuickBookmarkTargetPlaylistId)

const markedAsQuickBookmarkTarget = computed(() => {
  // Only user playlists can be target
  return isUserPlaylist.value &&
    playlistId.value != null &&
    quickBookmarkPlaylistId.value != null &&
    quickBookmarkPlaylistId.value === playlistId.value
})

function handleQuickBookmarkEnabledDisabledClick() {
  showToast(t('User Playlists.SinglePlaylistView.Toast["This playlist is already being used for quick bookmark."]'))
}

async function enableQuickBookmarkForThisPlaylist() {
  const currentQuickBookmarkTargetPlaylist = store.getters.getQuickBookmarkPlaylist

  store.dispatch('updateQuickBookmarkTargetPlaylistId', playlistId.value)

  if (currentQuickBookmarkTargetPlaylist != null) {
    showToast(
      t('User Playlists.SinglePlaylistView.Toast["This playlist is now used for quick bookmark instead of {oldPlaylistName}. Click here to undo"]', {
        oldPlaylistName: currentQuickBookmarkTargetPlaylist.playlistName,
      }),
      5000,
      () => {
        store.dispatch('updateQuickBookmarkTargetPlaylistId', currentQuickBookmarkTargetPlaylist._id)
        showToast(
          t('User Playlists.SinglePlaylistView.Toast["Reverted to use {oldPlaylistName} for quick bookmark"]', {
            oldPlaylistName: currentQuickBookmarkTargetPlaylist.playlistName,
          }),
          5000,
        )
      },
    )
  } else {
    showToast(t('User Playlists.SinglePlaylistView.Toast.This playlist is now used for quick bookmark'))
  }
}

/** @type {import('vue').ComputedRef<string>} */
const externalPlayer = computed(() => store.getters.getExternalPlayer)

/** @type {import('vue').ComputedRef<number>} */
const defaultPlayback = computed(() => store.getters.getDefaultPlayback)

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

function handleExternalPlayer() {
  if (process.env.IS_ELECTRON) {
    window.ftElectron.openInExternalPlayer({
      playlistId: playlistId.value,
      playbackRate: defaultPlayback.value,
    })
  }
}
</script>

<style scoped lang="scss" src="./FtListPlaylist.scss" />
