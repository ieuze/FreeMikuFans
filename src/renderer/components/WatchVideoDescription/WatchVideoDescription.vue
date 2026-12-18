<template>
  <FtCard
    v-if="shownDescription.length > 0 || videoTags.length > 0"
    :class="{ videoDescription: true, short: !showFullDescription }"
  >
    <span
      v-if="showControls && !showFullDescription"
      class="descriptionStatus"
      role="button"
      tabindex="0"
      @click="expandDescription"
      @keydown.enter.space.prevent="expandDescription"
    >
      {{ $t("Description.Expand Description") }}
    </span>
    <FtTimestampCatcher
      v-if="shownDescription.length > 0"
      ref="descriptionContainer"
      class="description"
      :input-html="processedShownDescription"
      :link-tab-index="linkTabIndex"
      @timestamp-event="onTimestamp"
      @click="expandDescriptionWithClick"
    />
    <div
      v-if="videoTags.length > 0 && showFullDescription"
      class="videoTagsContainer"
    >
      <RouterLink
        v-for="tag in videoTags"
        :key="tag"
        class="videoTagBadge"
        :to="`/search/${encodeURIComponent(tag)}`"
      >
        {{ tag }}
      </RouterLink>
    </div>
    <bdi
      v-if="license && showFullDescription"
      class="license"
    >
      {{ license }}
    </bdi>
    <span
      v-if="showControls && showFullDescription"
      class="descriptionStatus"
      role="button"
      tabindex="0"
      @click="collapseDescription"
      @keydown.enter.space.prevent="collapseDescription"
    >
      {{ $t("Description.Collapse Description") }}
    </span>
  </FtCard>
</template>

<script setup>
import autolinker from 'autolinker'

import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import FtCard from '../ft-card/ft-card.vue'
import FtTimestampCatcher from '../FtTimestampCatcher.vue'

const props = defineProps({
  description: {
    type: String,
    default: ''
  },
  descriptionHtml: {
    type: String,
    default: ''
  },
  license: {
    type: String,
    default: null,
  },
  tags: {
    type: Array,
    default: () => ([])
  }
})

const emit = defineEmits(['timestamp-event'])

const descriptionContainer = useTemplateRef('descriptionContainer')
const showFullDescription = ref(false)
const showControls = ref(false)

const videoTags = computed(() => {
  return (props.tags || []).filter((tag) => typeof tag === 'string' && tag.trim().length > 0)
})

const shownDescription = computed(() => {
  if (props.descriptionHtml !== '') {
    const parsed = parseDescriptionHtml(props.descriptionHtml)
    const testDiv = document.createElement('div')
    testDiv.innerHTML = parsed

    if (!/^\s*$/.test(testDiv.innerText)) {
      return parsed
    }
    return ''
  }

  if (!/^\s*$/.test(props.description)) {
    return linkifyBilibiliMentions(autolinker.link(escapeHtml(props.description)))
  }

  return ''
})

const linkTabIndex = computed(() => {
  return showFullDescription.value ? '0' : '-1'
})

const processedShownDescription = computed(() => {
  if (shownDescription.value === '') { return '' }

  return processDescriptionHtml(shownDescription.value, linkTabIndex.value)
})

/**
 * @param {number} timestamp
 */
function onTimestamp(timestamp) {
  emit('timestamp-event', timestamp)
}

/**
 * @param {PointerEvent} e
 */
function expandDescriptionWithClick(e) {
  // Ignore link clicks
  if (e.target.tagName === 'A') { return }

  expandDescription()
}

/**
 * Enables user to view entire contents of description
 */
function expandDescription() {
  showFullDescription.value = true
}

/**
 * Enables user to collapse contents of description
 */
function collapseDescription() {
  showFullDescription.value = false
}

/**
 * Returns true when description content does not overflow description container
 * Useful for hiding description expansion/contraction controls
 */
function isShortDescription() {
  const descriptionElem = descriptionContainer.value?.$el
  if (!descriptionElem) { return true }
  return descriptionElem.clientHeight >= descriptionElem.scrollHeight
}

function updateControlsVisibility() {
  if (shownDescription.value.length === 0) {
    showFullDescription.value = true
    showControls.value = false
    return
  }

  showFullDescription.value = isShortDescription()
  showControls.value = !showFullDescription.value
}

onMounted(() => {
  updateControlsVisibility()
})

watch(shownDescription, () => {
  nextTick(updateControlsVisibility)
})

/**
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * Linkify bare BV1... / av... video references outside existing anchor tags
 * @param {string} html
 * @returns {string}
 */
function linkifyBilibiliMentions(html) {
  return html.replaceAll(
    /(<a\b[^>]*>.*?<\/a>|<[^>]+>)|\b(BV1[\dA-Za-z]{9}|av\d+)\b/gi,
    (match, existingTag, biliId) => {
      if (existingTag) { return existingTag }
      return `<a href="https://www.bilibili.com/video/${biliId}">${biliId}</a>`
    }
  )
}

/**
 * @param {string} descriptionText
 * @returns {string}
 */
function parseDescriptionHtml(descriptionText) {
  return descriptionText
    .replaceAll('target="_blank"', '')
    .replaceAll(/rel="nofollow\s+noopener"/g, '')
    .replaceAll('href="/', 'href="https://www.bilibili.com/')
}

/**
 * @param {string} descriptionText
 * @param {string} tabIndex
 * @returns {string}
 */
function processDescriptionHtml(descriptionText, tabIndex) {
  return descriptionText
    .replaceAll('<a', `<a tabindex="${tabIndex}"`)
}
</script>

<style scoped src="./WatchVideoDescription.css" />
<style scoped>
.videoTagsContainer {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-block-start: 12px;
}

.videoTagBadge {
  background-color: var(--secondary-card-bg-color);
  border-radius: 12px;
  color: var(--primary-text-color);
  font-size: 13px;
  padding-block: 3px;
  padding-inline: 10px;
  text-decoration: none;
}

.videoTagBadge:hover {
  background-color: var(--primary-color);
  color: var(--text-with-main-color);
}
</style>
