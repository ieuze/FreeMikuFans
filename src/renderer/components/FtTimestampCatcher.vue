<template>
  <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
  <p
    v-safer-html="displayText"
    dir="auto"
    @click="catchTimestampClick"
  />
</template>

<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { vSaferHtml } from '../directives/vSaferHtml.js'

const props = defineProps({
  inputHtml: {
    type: String,
    default: ''
  },
  linkTabIndex: {
    type: String,
    default: '0'
  },
})

const route = useRoute()
const router = useRouter()

/** @type {import('vue').ComputedRef<string>} */
const displayText = computed(() => {
  const videoId = route.params.id
  const page = route.query.p

  return props.inputHtml.replaceAll(
    /(<a\b[^>]*>.*?<\/a>|<[^>]+>)|(?:(\d+):)?(\d+):(\d+)/gi,
    (match, existingTag, hours, minutes, seconds) => {
      if (existingTag) {
        return existingTag
      }

      const numMinutes = Number(minutes)
      const numSeconds = Number(seconds)
      if (numSeconds >= 60 || (hours && numMinutes >= 60)) {
        return match
      }

      let time = 60 * numMinutes + numSeconds
      if (hours) {
        time += 3600 * Number(hours)
      }

      const query = { timestamp: time }
      if (page) {
        query.p = page
      }

      const url = router.resolve({
        path: `/watch/${videoId}`,
        query
      }).href

      // Adding the URL lets the user open the video in a new window at this timestamp
      return `<a tabindex="${props.linkTabIndex}" href="${url}" data-time="${time}">${match}</a>`
    }
  )
})

const emit = defineEmits(['timestamp-event'])

/**
 * @param {PointerEvent} event
 */
function catchTimestampClick(event) {
  /** @type {HTMLAnchorElement} */
  const target = event.target

  if (target.tagName === 'A' && target.dataset.time) {
    const timeSeconds = parseInt(target.dataset.time)

    if (!isNaN(timeSeconds)) {
      event.preventDefault()

      emit('timestamp-event', timeSeconds)
      window.scrollTo(0, 0)
    }
  }
}
</script>
