<template>
  <div
    class="about"
  >
    <template
      v-if="officialTitle"
    >
      <p
        class="aboutInfo"
        dir="auto"
      >
        <FontAwesomeIcon
          :icon="['fas', 'user-check']"
        />
        {{ officialTitle }}
      </p>
    </template>
    <template
      v-if="description"
    >
      <h2>{{ $t("Channel.About.Channel Description") }}</h2>
      <div
        v-safer-html="description"
        class="aboutInfo"
        dir="auto"
      />
    </template>
    <template
      v-if="externalLinks.length > 0"
    >
      <h2>{{ $t('Channel.About.Links') }}</h2>
      <ul
        class="aboutLinks"
      >
        <li
          v-for="(link, index) in externalLinks"
          :key="`${link.url}-${index}`"
          class="aboutLink"
        >
          <img
            v-if="link.iconUrl"
            class="aboutLinkIcon"
            :src="link.iconUrl"
            alt=""
            loading="lazy"
          >
          <div class="aboutLinkText">
            <span
              v-if="link.title"
              class="aboutLinkTitle"
              dir="auto"
            >
              {{ link.title }}
            </span>
            <a
              class="aboutLinkDestination"
              :href="link.url"
              :title="link.url"
              dir="auto"
              @click="handleLinkClick(link, $event)"
            >
              {{ link.displayUrl }}
            </a>
          </div>
        </li>
      </ul>
    </template>
    <template
      v-if="hasDetails"
    >
      <h2>{{ $t('Channel.About.Details') }}</h2>
      <table
        class="aboutDetails"
      >
        <tr
          v-if="videos !== null"
        >
          <th
            scope="row"
          >
            {{ $t('Global.Videos') }}
          </th>
          <td>{{ formattedVideos }}</td>
        </tr>
        <tr
          v-if="subscribers !== null && !hideChannelSubscriptions"
        >
          <td colspan="2">
            {{ $t('Global.Counts.Subscriber Count', { count: formattedSubscribers }, subscribers) }}
          </td>
        </tr>
      </table>
    </template>
  </div>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed } from 'vue'

import { vSaferHtml } from '../../directives/vSaferHtml.js'

import store from '../../store/index'

import { formatNumber, openExternalLink } from '../../helpers/utils'

const props = defineProps({
  description: {
    type: String,
    default: ''
  },
  videos: {
    type: Number,
    default: null
  },
  subscribers: {
    type: Number,
    default: null
  },
  officialTitle: {
    type: String,
    default: ''
  },
  externalLinks: {
    type: Array,
    default: () => []
  }
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelSubscriptions = computed(() => {
  return store.getters.getHideChannelSubscriptions
})

const hasDetails = computed(() => {
  return props.videos !== null || (props.subscribers !== null && !hideChannelSubscriptions.value)
})

const formattedVideos = computed(() => formatNumber(props.videos))
const formattedSubscribers = computed(() => formatNumber(props.subscribers))

/**
 * @param {{ url: string, openExternal?: boolean }} link
 * @param {MouseEvent} event
 */
function handleLinkClick(link, event) {
  if (link.openExternal) {
    event.preventDefault()
    event.stopPropagation()
    openExternalLink(link.url)
  }
}
</script>

<style scoped src="./ChannelAbout.css" />
