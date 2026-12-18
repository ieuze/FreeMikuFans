<template>
  <FtCard>
    <div
      class="bannerContainer"
      :class="{
        default: !displayBannerUrl
      }"
      :style="displayBannerUrl ? { '--banner-url': `url('${displayBannerUrl}')` } : {}"
    />

    <div
      class="infoContainer"
    >
      <div
        class="info"
        :class="{ infoHasError: hasErrorMessage }"
      >
        <div
          class="thumbnailContainer"
        >
          <img
            v-if="displayThumbnailUrl"
            class="thumbnail"
            :src="displayThumbnailUrl"
            decoding="async"
            alt=""
          >
          <FontAwesomeIcon
            v-else
            class="thumbnail"
            :icon="['fas', 'circle-user']"
          />
          <div
            class="lineContainer"
          >
            <h1
              class="name"
              dir="auto"
            >
              {{ name }}
            </h1>

            <p
              v-if="subCount !== null && !hideChannelSubscriptions"
              class="subCount"
            >
              {{ $t('Global.Counts.Subscriber Count', { count: formattedSubCount }, subCount) }}
            </p>
          </div>
        </div>

        <div class="infoActionsContainer">
          <FtShareButton
            v-if="!hideSharingActions && showShareMenu"
            :id="id"
            share-target-type="Channel"
            class="shareIcon"
          />

          <FtSubscribeButton
            v-if="!hideUnsubscribeButton && (!hasErrorMessage || isSubscribed)"
            :channel-id="id"
            :channel-name="name || id"
            :channel-thumbnail="normalizedThumbnailUrl || null"
            @subscribed="subscribed"
          />
        </div>
      </div>

      <FtFlexBox
        v-if="!hasErrorMessage"
        class="infoTabs"
      >
        <div
          class="tabs"
          role="tablist"
          :aria-label="$t('Channel.Channel Tabs')"
        >
          <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
          <div
            v-if="visibleTabs.includes('videos')"
            id="videosTab"
            class="tab"
            :class="{ selectedTab: currentTab === 'videos' }"
            role="tab"
            :aria-selected="currentTab === 'videos'"
            aria-controls="videoPanel"
            :tabindex="(currentTab === 'videos' || currentTab === 'search') ? 0 : -1"
            @click="changeTab('videos')"
            @keydown.left.right="focusTab('videos', $event)"
            @keydown.enter.space.prevent="changeTab('videos')"
          >
            {{ $t("Channel.Videos.Videos") }}
          </div>
          <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
          <div
            v-if="visibleTabs.includes('playlists')"
            id="playlistsTab"
            class="tab"
            role="tab"
            :aria-selected="currentTab === 'playlists'"
            aria-controls="playlistPanel"
            :tabindex="currentTab === 'playlists' ? 0 : -1"
            :class="{ selectedTab: currentTab === 'playlists' }"
            @click="changeTab('playlists')"
            @keydown.left.right="focusTab('playlists', $event)"
            @keydown.enter.space.prevent="changeTab('playlists')"
          >
            {{ $t("Channel.Playlists.Playlists") }}
          </div>
          <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
          <div
            id="aboutTab"
            class="tab"
            role="tab"
            :aria-selected="currentTab === 'about'"
            aria-controls="aboutPanel"
            :tabindex="currentTab === 'about' ? 0 : -1"
            :class="{ selectedTab: currentTab === 'about' }"
            @click="changeTab('about')"
            @keydown.left.right="focusTab('about', $event)"
            @keydown.enter.space.prevent="changeTab('about')"
          >
            {{ $t("Channel.About.About") }}
          </div>
        </div>

        <FtInput
          v-if="showSearchBar"
          ref="searchBar"
          :placeholder="$t('Channel.Search Channel')"
          :action-button-label="$t('Search Bar.Search')"
          :value="query"
          :show-clear-text-button="true"
          class="channelSearch"
          :maxlength="255"
          @click="search"
        />
      </FtFlexBox>
    </div>
  </FtCard>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import FtCard from '../ft-card/ft-card.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtShareButton from '../FtShareButton/FtShareButton.vue'
import FtSubscribeButton from '../FtSubscribeButton/FtSubscribeButton.vue'
import FtInput from '../FtInput/FtInput.vue'

import store from '../../store/index'

import { fixUrl, resizeBiliImage } from '../../helpers/api/bilibili'
import { ctrlFHandler, formatSubscriberCount } from '../../helpers/utils'

const props = defineProps({
  id: {
    type: String,
    required: true
  },
  name: {
    type: String,
    default: null
  },
  bannerUrl: {
    type: String,
    default: null
  },
  hasErrorMessage: {
    type: Boolean,
    default: false
  },
  thumbnailUrl: {
    type: String,
    default: null
  },
  subCount: {
    type: Number,
    default: null
  },
  showShareMenu: {
    type: Boolean,
    default: true
  },
  showSearchBar: {
    type: Boolean,
    default: true
  },
  isSubscribed: {
    type: Boolean,
    default: false
  },
  visibleTabs: {
    type: Array,
    default: () => ([])
  },
  currentTab: {
    type: String,
    default: 'videos'
  },
  query: {
    type: String,
    default: ''
  },
})

const emit = defineEmits(['change-tab', 'search', 'subscribed'])

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelSubscriptions = computed(() => {
  return store.getters.getHideChannelSubscriptions
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideSharingActions = computed(() => {
  return store.getters.getHideSharingActions
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideUnsubscribeButton = computed(() => {
  return store.getters.getHideUnsubscribeButton
})

const displayBannerUrl = computed(() => {
  return props.bannerUrl ? resizeBiliImage(props.bannerUrl, { width: 1280, height: 320 }) : ''
})

const normalizedThumbnailUrl = computed(() => {
  return props.thumbnailUrl ? fixUrl(props.thumbnailUrl) : ''
})

const displayThumbnailUrl = computed(() => {
  return normalizedThumbnailUrl.value ? resizeBiliImage(normalizedThumbnailUrl.value, { width: 192, height: 192 }) : ''
})

const formattedSubCount = computed(() => {
  if (hideChannelSubscriptions.value || props.subCount === null) {
    return null
  }
  return formatSubscriberCount(props.subCount)
})

function subscribed() {
  emit('subscribed')
}

/**
 * @param {string} tab
 */
function changeTab(tab) {
  emit('change-tab', tab)
}

/**
 * @param {string} currentTab
 * @param {KeyboardEvent} event
 */
function focusTab(currentTab, event) {
  if (event.altKey) {
    return
  }

  event.preventDefault()

  const visibleTabs = props.visibleTabs
  if (visibleTabs.length === 0) {
    return
  }

  const index = visibleTabs.indexOf(currentTab)

  // focus left or right tab with wrap around
  const tab = (event.key === 'ArrowLeft')
    ? visibleTabs[(index > 0 ? index : visibleTabs.length) - 1]
    : visibleTabs[(index + 1) % visibleTabs.length]

  document.getElementById(`${tab}Tab`)?.focus()
  store.dispatch('showOutlines')
}

/**
 * @param {string} query
 */
function search(query) {
  emit('search', query)
}

const searchBar = useTemplateRef('searchBar')

/**
 * @param {KeyboardEvent} event
 */
function keyboardShortcutHandler(event) {
  ctrlFHandler(event, searchBar.value)
}

onMounted(() => {
  document.addEventListener('keydown', keyboardShortcutHandler)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', keyboardShortcutHandler)
})
</script>

<style scoped src="./ChannelDetails.css" />
