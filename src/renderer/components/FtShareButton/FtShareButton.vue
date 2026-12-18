<template>
  <FtIconButton
    ref="iconButton"
    :title="shareTitle"
    theme="secondary"
    :size="size"
    :icon="['fas', 'share-alt']"
    :dropdown-modal-on-mobile="true"
    dropdown-position-x="left"
    :dropdown-position-y="dropdownPositionY"
    :force-dropdown="true"
  >
    <FtFlexBox>
      <FtToggleSwitch
        v-if="isVideo"
        :label="t('Share.Include Timestamp')"
        :compact="true"
        :default-value="includeTimestamp"
        @change="updateIncludeTimestamp"
      />
    </FtFlexBox>
    <div class="shareLinks">
      <div
        id="bilibiliShareHeader"
        class="header"
      >
        {{ shareTitle }}
      </div>

      <div class="buttons">
        <FtButton
          class="action"
          aria-describedby="bilibiliShareHeader"
          :icon="['fas', 'copy']"
          :label="t('Share.Copy Bilibili Link')"
          @click="copyBilibili"
        />
        <FtButton
          class="action"
          aria-describedby="bilibiliShareHeader"
          :icon="['fas', 'globe']"
          :label="t('Share.Open in Bilibili')"
          @click="openBilibili"
        />
        <template v-if="isVideo">
          <FtButton
            class="action"
            aria-describedby="bilibiliShareHeader"
            background-color="var(--accent-color-active)"
            :icon="['fas', 'copy']"
            :label="t('Share.Copy Embed')"
            @click="copyBilibiliEmbed"
          />
          <FtButton
            class="action"
            aria-describedby="bilibiliShareHeader"
            background-color="var(--accent-color-active)"
            :icon="['fas', 'globe']"
            :label="t('Share.Open Embed')"
            @click="openBilibiliEmbed"
          />
        </template>
      </div>
    </div>
  </FtIconButton>
</template>

<script setup>
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import { copyToClipboard, openExternalLink } from '../../helpers/utils'

const { t } = useI18n()

const props = defineProps({
  shareTargetType: {
    /**
     * Allows to render the dropdown conditionally
     * 'Channel' and 'Playlist' will exclude embed links
     * 'Video' (default) keeps the video sharing behaviour
     */
    type: String,
    default: 'Video'
  },
  id: {
    type: String,
    required: true
  },
  playlistId: {
    type: String,
    default: ''
  },
  getTimestamp: {
    type: Function,
    default: null
  },
  dropdownPositionY: {
    type: String,
    default: 'bottom'
  },
  size: {
    type: Number,
    default: 20
  },
  page: {
    type: Number,
    default: 1
  }
})

const includeTimestamp = ref(false)
const iconButton = useTemplateRef('iconButton')

const isChannel = computed(() => {
  return props.shareTargetType === 'Channel'
})

const isPlaylist = computed(() => {
  return props.shareTargetType === 'Playlist'
})

const isVideo = computed(() => {
  return props.shareTargetType === 'Video'
})

const shareTitle = computed(() => {
  if (isChannel.value) {
    return t('Share.Share Channel')
  }
  if (isPlaylist.value) {
    return t('Share.Share Playlist')
  }
  return t('Share.Share Video')
})

const bilibiliPlaylistUrl = computed(() => {
  const id = props.id || props.playlistId || ''
  if (id.startsWith('season:')) {
    const [, mid, sid] = id.split(':')
    if (mid && sid) {
      return `https://space.bilibili.com/${mid}/channel/collectiondetail?sid=${sid}`
    }
  }
  if (id.startsWith('series:')) {
    const [, mid, sid] = id.split(':')
    if (mid && sid) {
      return `https://space.bilibili.com/${mid}/channel/seriesdetail?sid=${sid}`
    }
  }
  return 'https://www.bilibili.com/'
})

const bilibiliURL = computed(() => {
  if (isChannel.value) {
    return `https://space.bilibili.com/${props.id}`
  }
  if (isPlaylist.value) {
    return bilibiliPlaylistUrl.value
  }
  let videoUrl = `https://www.bilibili.com/video/${props.id}`
  if (props.page > 1) {
    videoUrl += `?p=${props.page}`
  }
  return videoUrl
})

const bilibiliEmbedURL = computed(() => {
  const pageNum = props.page > 1 ? props.page : 1
  return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(props.id)}&p=${pageNum}`
})

if (isVideo.value && !props.getTimestamp) {
  console.error('Error in props validation: A Video FtShareButton requires a valid get-timestamp function.')
}

function openBilibili() {
  openExternalLink(getFinalUrl(bilibiliURL.value))
  iconButton.value?.hideDropdown()
}

function copyBilibili() {
  copyToClipboard(getFinalUrl(bilibiliURL.value), { messageOnSuccess: t('Share.Bilibili URL copied to clipboard') })
  iconButton.value?.hideDropdown()
}

function openBilibiliEmbed() {
  openExternalLink(getFinalUrl(bilibiliEmbedURL.value))
  iconButton.value?.hideDropdown()
}

function copyBilibiliEmbed() {
  copyToClipboard(getFinalUrl(bilibiliEmbedURL.value), { messageOnSuccess: t('Share.Bilibili Embed URL copied to clipboard') })
  iconButton.value?.hideDropdown()
}

function updateIncludeTimestamp() {
  includeTimestamp.value = !includeTimestamp.value
}

function getFinalUrl(url) {
  if (!isVideo.value || !includeTimestamp.value || !props.getTimestamp) {
    return url
  }
  const ts = props.getTimestamp()
  if (ts == null) {
    return url
  }
  return url.includes('?') ? `${url}&t=${ts}` : `${url}?t=${ts}`
}
</script>
<style scoped src="./FtShareButton.css" />
