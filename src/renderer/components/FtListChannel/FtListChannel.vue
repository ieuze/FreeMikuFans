<template>
  <div
    class="ft-list-channel ft-list-item"
    :class="{
      list: listType === 'list',
      grid: listType === 'grid',
      [appearance]: true
    }"
  >
    <div class="channelThumbnail">
      <component
        :is="enableChannelLinks ? 'router-link' : 'div'"
        :to="`/channel/${id}`"
        class="channelThumbnailLink"
        tabindex="-1"
        aria-hidden="true"
      >
        <img
          v-if="displayThumbnail"
          :src="displayThumbnail"
          class="channelImage"
          decoding="async"
          loading="lazy"
          alt=""
        >
        <FontAwesomeIcon
          v-else
          class="channelImage"
          :icon="['fas', 'circle-user']"
        />
      </component>
    </div>
    <div class="infoAndSubscribe">
      <div class="info">
        <component
          :is="enableChannelLinks ? 'router-link' : 'span'"
          class="title"
          :to="`/channel/${id}`"
        >
          <h3
            class="h3Title"
            dir="auto"
          >
            {{ name }}
          </h3>
        </component>
        <div class="infoLine">
          <span
            v-if="subscriberCount !== null && !hideChannelSubscriptions"
            class="subscriberCount"
          >
            {{ $t('Global.Counts.Subscriber Count', { count: formattedSubscriberCount }, subscriberCount) }}
          </span>
          <span
            v-if="videoCount !== null"
            class="videoCount"
          >
            <template v-if="subscriberCount !== null && !hideChannelSubscriptions"> • </template>
            {{ $t('Global.Counts.Video Count', { count: formattedVideoCount }, videoCount) }}
          </span>
        </div>
        <p
          v-if="description && listType !== 'grid'"
          v-safer-html="description"
          class="description"
          dir="auto"
        />
      </div>
      <FtSubscribeButton
        v-if="!hideUnsubscribeButton"
        class="channelSubscribeButton"
        :channel-id="id"
        :channel-name="name || id"
        :channel-thumbnail="thumbnail || null"
      />
    </div>
  </div>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed } from 'vue'

import FtSubscribeButton from '../FtSubscribeButton/FtSubscribeButton.vue'
import { vSaferHtml } from '../../directives/vSaferHtml'

import store from '../../store/index'

import { fixUrl, resizeBiliImage } from '../../helpers/api/bilibili'
import { formatNumber, formatSubscriberCount } from '../../helpers/utils'

const props = defineProps({
  data: {
    type: Object,
    required: true
  },
  appearance: {
    type: String,
    required: true
  }
})

/** @type {import('vue').ComputedRef<'grid' | 'list'>} */
const listType = computed(() => {
  return store.getters.getListType
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelSubscriptions = computed(() => {
  return store.getters.getHideChannelSubscriptions
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideUnsubscribeButton = computed(() => {
  return store.getters.getHideUnsubscribeButton
})

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

const id = computed(() => {
  const rawId = props.data.authorId ?? props.data.id ?? props.data.mid ?? ''
  return rawId !== '' ? String(rawId) : ''
})

const name = computed(() => {
  return props.data.author ?? props.data.name ?? props.data.uname ?? ''
})

const thumbnail = computed(() => {
  const rawThumb = props.data.thumbnail ??
    props.data.authorThumbnail ??
    props.data.authorThumbnails?.[0]?.url ??
    props.data.upic ??
    ''
  return typeof rawThumb === 'string' && rawThumb.length > 0 ? fixUrl(rawThumb) : ''
})

const displayThumbnail = computed(() => {
  return thumbnail.value ? resizeBiliImage(thumbnail.value, { width: 96, height: 96 }) : ''
})

/** @type {import('vue').ComputedRef<number | null>} */
const subscriberCount = computed(() => {
  const rawCount = props.data.subscribers ?? props.data.subCount ?? props.data.fans ?? null
  return typeof rawCount === 'number' ? rawCount : null
})

/** @type {import('vue').ComputedRef<number | null>} */
const videoCount = computed(() => {
  const rawCount = props.data.videoCount ?? props.data.videos ?? null
  return typeof rawCount === 'number' ? rawCount : null
})

const description = computed(() => {
  return props.data.description ?? props.data.descriptionShort ?? props.data.usign ?? props.data.sign ?? ''
})

const formattedSubscriberCount = computed(() => {
  if (subscriberCount.value !== null) {
    return formatSubscriberCount(subscriberCount.value)
  }

  return ''
})

const formattedVideoCount = computed(() => {
  if (videoCount.value !== null) {
    return formatNumber(videoCount.value)
  }

  return ''
})
</script>

<style scoped lang="scss" src="./FtListChannel.scss" />
