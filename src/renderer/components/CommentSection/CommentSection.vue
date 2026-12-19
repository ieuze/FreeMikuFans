<template>
  <FtCard
    class="card"
  >
    <h3
      v-if="commentData.length > 0 && !isLoading && showComments"
      class="commentsTitle"
    >
      {{ $t("Comments.Comments") }}
      <span
        class="hideComments"
        role="button"
        tabindex="0"
        @click="showComments = false"
        @keydown.enter.space.prevent="showComments = false"
      >
        {{ $t("Comments.Hide Comments") }}
      </span>
    </h3>
    <h4
      v-if="canPerformInitialCommentLoading"
      class="getCommentsTitle"
      role="button"
      tabindex="0"
      @click="getCommentData"
      @keydown.enter.space.prevent="getCommentData"
    >
      {{ $t("Comments.Click to View Comments") }}
    </h4>
    <h4
      v-if="commentData.length > 0 && !isLoading && !showComments"
      class="getCommentsTitle"
      role="button"
      tabindex="0"
      @click="showComments = true"
      @keydown.enter.space.prevent="showComments = true"
    >
      {{ $t("Comments.Click to View Comments") }}
    </h4>
    <FtSelect
      v-if="commentData.length > 0 && !isLoading && showComments && showSortBy"
      class="commentSort"
      :placeholder="$t('Global.Sort By')"
      :value="currentSortValue"
      :select-names="sortNames"
      :select-values="sortValues"
      :icon="['fas', 'arrow-down-short-wide']"
      @change="handleSortChange"
    />
    <div
      v-if="commentData.length > 0 && showComments"
    >
      <FtComment
        v-for="(comment, index) in commentData"
        :id="'comment' + index"
        :key="comment.rpidStr || comment.id"
        :comment="comment"
        :aid="resolvedAid"
        :channel-id="channelId"
        :channel-name="channelName"
        :channel-thumbnail="channelThumbnail"
        @timestamp-event="onTimestamp"
      />
    </div>
    <div
      v-else-if="showComments && !isLoading"
    >
      <h3
        v-if="areCommentsDisabled"
        class="noCommentMsg"
      >
        {{ $t("Comments.Comments are turned off") }}
      </h3>
      <h3
        v-else
        class="noCommentMsg"
      >
        {{ $t("Comments.There are no comments available for this video") }}
      </h3>
    </div>
    <h4
      v-if="canPerformMoreCommentLoading"
      class="getMoreComments"
      role="button"
      tabindex="0"
      @click="getMoreComments"
      @keydown.enter.space.prevent="getMoreComments"
    >
      {{ $t("Comments.Load More Comments") }}
    </h4>
    <FtLoader
      v-if="isLoading || isMoreCommentsLoading"
    />
    <div
      v-observe-visibility="observeVisibilityOptions"
    >
      <!--
        Dummy element to be observed by Intersection Observer
      -->
    </div>
  </FtCard>
</template>

<script setup>
import autolinker from 'autolinker'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ObserveVisibility as vObserveVisibility } from 'vue-observe-visibility'

import FtCard from '../ft-card/ft-card.vue'
import FtComment from '../FtComment/FtComment.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import FtSelect from '../FtSelect/FtSelect.vue'

import store from '../../store/index'

import { copyToClipboard, showToast, getRelativeTimeFromDate } from '../../helpers/utils'
import { bv2av, getBilibiliComments } from '../../helpers/api/bilibili'

const { t } = useI18n()

const props = defineProps({
  id: {
    type: String,
    required: true
  },
  aid: {
    type: [Number, String],
    default: null
  },
  channelId: {
    type: String,
    default: ''
  },
  channelName: {
    type: String,
    required: true
  },
  channelThumbnail: {
    type: String,
    required: true
  },
  videoPlayerReady: {
    type: Boolean,
    required: true
  },
  showSortBy: {
    type: Boolean,
    default: true,
  }
})

const emit = defineEmits(['timestamp-event'])

/**
 * @param {number} timestamp
 */
function onTimestamp(timestamp) {
  emit('timestamp-event', timestamp)
}

const isLoading = ref(false)
const isMoreCommentsLoading = ref(false)
const showComments = ref(false)
const areCommentsDisabled = ref(false)
const nextOffset = ref('')
const hasMoreComments = ref(false)

/** @type {import('vue').ShallowRef<object[]>} */
const commentData = shallowRef([])

const resolvedAid = computed(() => {
  if (props.aid !== null && props.aid !== undefined && props.aid !== '') {
    return Number(props.aid)
  }
  if (props.id && /^BV1/i.test(props.id)) {
    try {
      return bv2av(props.id)
    } catch {
      return null
    }
  }
  if (props.id && /^av\d+$/i.test(props.id)) {
    return Number(props.id.slice(2))
  }
  return null
})

/** @type {import('vue').ComputedRef<boolean>} */
const generalAutoLoadMorePaginatedItemsEnabled = computed(() => {
  return store.getters.getGeneralAutoLoadMorePaginatedItemsEnabled
})

const canPerformInitialCommentLoading = computed(() => {
  return commentData.value.length === 0 && !isLoading.value && !showComments.value
})

const canPerformMoreCommentLoading = computed(() => {
  return commentData.value.length > 0 && !isLoading.value && showComments.value && hasMoreComments.value && !isMoreCommentsLoading.value
})

const observeVisibilityOptions = computed(() => {
  if (!generalAutoLoadMorePaginatedItemsEnabled.value) {
    return false
  }
  if (!props.videoPlayerReady) { return false }

  return {
    /**
     * @param {boolean} isVisible
     */
    callback: (isVisible) => {
      if (!isVisible) { return }
      if (canPerformInitialCommentLoading.value) {
        getCommentData()
      } else if (canPerformMoreCommentLoading.value) {
        getMoreComments()
      }
    },
    intersection: {
      rootMargin: '0% 0% 0% 0%',
    },
    once: false,
  }
})

const sortNames = computed(() => [
  t('Comments.Top comments'),
  t('Comments.Newest first')
])

const sortValues = [
  'top',
  'newest'
]

const sortNewest = ref(false)

const currentSortValue = computed(() => sortNewest.value ? 'newest' : 'top')

/**
 * @param {string} value
 */
function handleSortChange(value) {
  const shouldSortNewest = value === 'newest'
  if (shouldSortNewest === sortNewest.value && commentData.value.length > 0) { return }

  sortNewest.value = shouldSortNewest
  commentData.value = []
  nextOffset.value = ''
  hasMoreComments.value = false
  getCommentData()
}

/**
 * @param {string} text
 * @returns {string}
 */
function formatCommentHtml(text) {
  const escaped = String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
  return autolinker.link(escaped)
}

/**
 * @param {object} comment
 * @param {boolean} isPinnedOverride
 */
function normalizeCommentForView(comment, isPinnedOverride = false) {
  const rpidStr = String(comment.rpidStr || comment.id || '')
  const authorId = String(comment.authorId || '')
  const publishedMs = comment.published || ((comment.ctime || 0) * 1000)

  return {
    id: rpidStr,
    rpidStr,
    oid: comment.oid || resolvedAid.value,
    author: comment.author || '',
    authorId,
    authorThumb: comment.authorThumb || '',
    text: formatCommentHtml(comment.text),
    pictures: Array.isArray(comment.pictures) ? comment.pictures : [],
    likes: comment.likes || 0,
    ctime: comment.ctime || 0,
    time: publishedMs > 0 ? getRelativeTimeFromDate(publishedMs, false) : '',
    isPinned: Boolean(isPinnedOverride || comment.isPinned),
    isHearted: Boolean(comment.isHearted),
    isOwner: Boolean(comment.isOwner || (props.channelId && authorId === String(props.channelId))),
    hasGoodsLink: Boolean(comment.hasGoodsLink),
    linkText: comment.linkText,
    numReplies: Number(comment.numReplies ?? comment.replyCount ?? 0),
    replies: Array.isArray(comment.replies)
      ? comment.replies.map((reply) => normalizeCommentForView(reply, false))
      : [],
  }
}

async function getCommentData() {
  if (!resolvedAid.value) { return }

  isLoading.value = true
  areCommentsDisabled.value = false
  nextOffset.value = ''
  hasMoreComments.value = false

  try {
    const mode = sortNewest.value ? 2 : 3
    const result = await getBilibiliComments(resolvedAid.value, { mode, offset: '' })

    if (result.isDisabled) {
      areCommentsDisabled.value = true
      commentData.value = []
      nextOffset.value = ''
      hasMoreComments.value = false
      showComments.value = true
      return
    }

    const seen = new Set()
    const combined = []

    for (const pinned of result.pinnedComments || []) {
      const normalized = normalizeCommentForView(pinned, true)
      if (normalized.rpidStr && !seen.has(normalized.rpidStr)) {
        seen.add(normalized.rpidStr)
        combined.push(normalized)
      }
    }

    for (const item of result.comments || []) {
      const normalized = normalizeCommentForView(item, false)
      if (!normalized.rpidStr || !seen.has(normalized.rpidStr)) {
        if (normalized.rpidStr) { seen.add(normalized.rpidStr) }
        combined.push(normalized)
      }
    }

    commentData.value = combined
    nextOffset.value = result.nextOffset || ''
    hasMoreComments.value = !result.isEnd && Boolean(result.nextOffset)
    showComments.value = true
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

async function getMoreComments() {
  if (commentData.value.length === 0 || !hasMoreComments.value || !nextOffset.value) {
    showToast(t('Comments.There are no more comments for this video'))
    return
  }

  if (isMoreCommentsLoading.value || !resolvedAid.value) { return }

  isMoreCommentsLoading.value = true

  try {
    const mode = sortNewest.value ? 2 : 3
    const result = await getBilibiliComments(resolvedAid.value, { mode, offset: nextOffset.value })

    const seen = new Set(commentData.value.map((c) => c.rpidStr).filter(Boolean))
    const appended = []

    for (const item of result.comments || []) {
      const normalized = normalizeCommentForView(item, false)
      if (!normalized.rpidStr || !seen.has(normalized.rpidStr)) {
        if (normalized.rpidStr) { seen.add(normalized.rpidStr) }
        appended.push(normalized)
      }
    }

    commentData.value = commentData.value.concat(appended)
    nextOffset.value = result.nextOffset || ''
    hasMoreComments.value = !result.isEnd && Boolean(result.nextOffset) && appended.length > 0
  } catch (err) {
    console.error(err)
    const errorMessage = t('Video.Bilibili Error')
    showToast(`${errorMessage}: ${err}`, 10000, () => {
      copyToClipboard(String(err))
    })
  } finally {
    isMoreCommentsLoading.value = false
  }
}

watch([() => props.id, () => props.aid], () => {
  commentData.value = []
  nextOffset.value = ''
  hasMoreComments.value = false
  showComments.value = false
  areCommentsDisabled.value = false
  isLoading.value = false
  isMoreCommentsLoading.value = false
})
</script>

<style scoped src="./CommentSection.css" />
