<template>
  <div
    :id="id"
    class="comment"
  >
    <component
      :is="enableChannelLinks ? 'router-link' : 'div'"
      :to="`/channel/${comment.authorId}`"
      tabindex="-1"
    >
      <!-- Hide comment photo only if it isn't the video uploader -->
      <div
        v-if="hideCommentPhotos && !comment.isOwner"
        class="commentThumbnailHidden"
        dir="auto"
      >
        {{ comment.author.substring(0, 1) }}
      </div>
      <img
        v-else
        :src="authorThumbForDisplay"
        alt=""
        decoding="async"
        loading="lazy"
        class="commentThumbnail"
      >
    </component>
    <p
      v-if="comment.isPinned"
      class="commentPinned"
    >
      <FontAwesomeIcon
        :icon="['fas', 'thumbtack']"
      />
      {{ $t("Comments.Pinned by") }} <bdi>{{ channelName }}</bdi>
    </p>
    <p
      class="commentAuthorWrapper"
    >
      <component
        :is="enableChannelLinks ? 'router-link' : 'span'"
        class="commentAuthor"
        dir="auto"
        :class="{
          commentOwner: comment.isOwner
        }"
        :to="`/channel/${comment.authorId}`"
      >
        {{ comment.author }}
      </component>
      <img
        v-if="isSubscribedToChannel(comment.authorId)"
        :title="$t('Comments.Subscribed')"
        :aria-label="$t('Comments.Subscribed')"
        class="commentSubscribedIcon"
        alt=""
      >
      <span class="commentDate">
        {{ comment.time }}
      </span>
    </p>
    <div
      v-if="isGoodsLinkCollapsed"
      class="commentGoodsCollapsed"
      data-goods-link-collapsed="true"
    >
      <span class="commentGoodsLabel">
        <FontAwesomeIcon
          :icon="['fas', 'tag']"
          aria-hidden="true"
        />
        {{ t('Comments.Commercial goods link hidden') }}
      </span>
      <button
        type="button"
        class="commentGoodsToggleButton"
        @click="revealGoodsLinkComment = true"
      >
        {{ t('Comments.Show comment') }}
      </button>
    </div>
    <template v-else>
      <div
        v-if="hideCommentGoodsLinks && hasGoodsLink"
        class="commentGoodsRevealedBar"
      >
        <span class="commentGoodsLabel">
          <FontAwesomeIcon
            :icon="['fas', 'tag']"
            aria-hidden="true"
          />
          {{ t('Comments.Commercial goods link hidden') }}
        </span>
        <button
          type="button"
          class="commentGoodsToggleButton"
          @click="revealGoodsLinkComment = false"
        >
          {{ t('Comments.Hide comment') }}
        </button>
      </div>
      <FtTimestampCatcher
        class="commentText"
        :input-html="comment.text"
        @timestamp-event="onTimestamp"
      />
      <div
        v-if="comment.pictures && comment.pictures.length > 0"
        class="commentPictures"
      >
        <a
          v-for="(pic, picIndex) in comment.pictures"
          :key="picIndex"
          :href="pic.src"
          target="_blank"
          rel="noopener noreferrer"
          class="commentPictureLink"
          :aria-label="t('Share.Open Link')"
        >
          <img
            :src="getCommentPictureSrc(pic.src)"
            alt=""
            decoding="async"
            loading="lazy"
            class="commentPictureImg"
          >
        </a>
      </div>
    </template>
    <p class="commentLikeCount">
      <template
        v-if="!hideCommentLikes"
      >
        <FontAwesomeIcon
          :icon="['fas', 'thumbs-up']"
        />
        {{ formattedLikeCount }}
      </template>
      <span
        v-if="comment.isHearted"
        class="commentHeartBadge"
      >
        <img
          :src="channelThumbnailForDisplay"
          :title="$t('Comments.Hearted')"
          :aria-label="$t('Comments.Hearted')"
          decoding="async"
          loading="lazy"
          class="commentHeartBadgeImg"
          alt=""
        >
        <FontAwesomeIcon
          :icon="['fas', 'heart']"
          class="commentHeartBadgeWhite"
        />
        <FontAwesomeIcon
          :icon="['fas', 'heart']"
          class="commentHeartBadgeRed"
        />
      </span>
      <span
        v-if="!isReply && (showReplies || (hasReplies && !repliesLoading))"
        class="commentMoreReplies"
        role="button"
        tabindex="0"
        @click="toggleCommentReplies"
        @keydown.enter.space.prevent="toggleCommentReplies"
      >
        <span>
          {{ toggleCommentRepliesText }}
        </span>
      </span>
      <span
        v-else-if="!isReply && hasReplies && repliesLoading"
        class="commentLoadingMoreReplies"
        tabindex="0"
      >
        <span>
          {{ $t("Comments.Loading replies") }}
        </span>
      </span>
    </p>
    <div
      v-if="!isReply && showReplies"
      class="commentReplies"
    >
      <FtComment
        v-for="(reply, replyIndex) in replies"
        :id="id + '-' + replyIndex"
        :key="reply.rpidStr || reply.id || replyIndex"
        :comment="reply"
        :aid="aid"
        :channel-id="channelId"
        :channel-name="channelName"
        :channel-thumbnail="channelThumbnail"
        :is-reply="true"
        @timestamp-event="onTimestamp"
      />
      <div
        v-if="hasMoreReplies && !repliesLoading"
        class="showMoreReplies"
        role="button"
        tabindex="0"
        @click="loadMoreReplies"
        @keydown.enter.space.prevent="loadMoreReplies"
      >
        <span>{{ t('Comments.Show More Replies') }}</span>
      </div>
      <div
        v-else-if="hasMoreReplies && repliesLoading"
        class="loadingMoreReplies"
        tabindex="0"
      >
        <span>{{ $t("Comments.Loading replies") }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import autolinker from 'autolinker'
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtTimestampCatcher from '../FtTimestampCatcher.vue'

import store from '../../store/index'

import { copyToClipboard, formatNumber, getRelativeTimeFromDate, isNumberRounded, showToast } from '../../helpers/utils'
import { getBilibiliCommentReplies, resizeBiliImage } from '../../helpers/api/bilibili'
import { checkSponsorLink } from '../../helpers/sponsorLinks.js'

const { t } = useI18n()

const props = defineProps({
  id: {
    type: String,
    required: true
  },
  comment: {
    type: Object,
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
  isReply: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['timestamp-event'])

/**
 * @param {number} timestamp
 */
function onTimestamp(timestamp) {
  emit('timestamp-event', timestamp)
}

const formattedLikeCount = computed(() => {
  const likes = props.comment.likes
  return likes && isNumberRounded(likes) ? formatNumber(likes, { notation: 'compact' }) : likes || ''
})

const authorThumbForDisplay = computed(() => {
  return props.comment.authorThumb
    ? resizeBiliImage(props.comment.authorThumb, { width: 96, height: 96 })
    : ''
})

const channelThumbnailForDisplay = computed(() => {
  return props.channelThumbnail
    ? resizeBiliImage(props.channelThumbnail, { width: 96, height: 96 })
    : ''
})

/**
 * @param {string} src
 * @returns {string}
 */
function getCommentPictureSrc(src) {
  return src ? resizeBiliImage(src, { width: 480, height: 480, crop: false }) : ''
}

const showReplies = ref(false)
const repliesLoading = ref(false)
const replyPage = ref(0)
const hasMoreReplies = ref(false)

/** @type {import('vue').ShallowRef<object[]>} */
const replies = shallowRef([])

/** @type {import('vue').ComputedRef<boolean>} */
const hideCommentLikes = computed(() => {
  return store.getters.getHideCommentLikes
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideCommentPhotos = computed(() => {
  return store.getters.getHideCommentPhotos
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideCommentGoodsLinks = computed(() => {
  return Boolean(store.getters.getHideCommentGoodsLinks)
})

const revealGoodsLinkComment = ref(false)

const matchedSponsorLink = ref(false)
const hasGoodsLink = computed(() => props.comment.hasGoodsLink === true || matchedSponsorLink.value)

watch(() => hideCommentGoodsLinks.value && store.getters.getUseSponsorBlock &&
  !props.comment.hasGoodsLink && props.comment.linkText, async (text, _, onCleanup) => {
  matchedSponsorLink.value = false
  if (!text) { return }
  let active = true
  onCleanup(() => { active = false })
  const matched = await checkSponsorLink(text)
  if (active) { matchedSponsorLink.value = matched }
}, { immediate: true })

const isGoodsLinkCollapsed = computed(() => {
  return hideCommentGoodsLinks.value && hasGoodsLink.value && !revealGoodsLinkComment.value
})

watch(() => props.comment.id, () => {
  revealGoodsLinkComment.value = false
})

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

/** @type {import('vue').ComputedRef<Set<string>>} */
const subscribedChannelIds = computed(() => {
  return store.getters.getActiveProfile.subscriptions.reduce((set, channel) => {
    return set.add(channel.id)
  }, new Set())
})

/**
 * @param {string} channelId
 */
function isSubscribedToChannel(channelId) {
  return subscribedChannelIds.value.has(channelId)
}

const totalReplyCount = computed(() => {
  return Number(props.comment.numReplies ?? props.comment.replyCount ?? props.comment.replies?.length ?? 0)
})

const hasReplies = computed(() => {
  return !props.isReply && (totalReplyCount.value > 0 || (props.comment.replies?.length ?? 0) > 0)
})

const toggleCommentRepliesText = computed(() => {
  const replyCount = totalReplyCount.value

  if (showReplies.value) {
    return t('Comments.Hide Replies', replyCount || Number.MAX_VALUE)
  }

  if (!replyCount) {
    return t('Comments.Show Replies')
  }

  const formattedReplyCount = isNumberRounded(replyCount) ? formatNumber(replyCount, { notation: 'compact' }) : replyCount
  return t('Comments.View {replyCount} replies', { replyCount: formattedReplyCount }, replyCount)
})

/**
 * @param {string} text
 * @returns {string}
 */
function formatReplyHtml(text) {
  const escaped = String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
  return autolinker.link(escaped)
}

/**
 * @param {object} reply
 */
function normalizeReplyForView(reply) {
  const rpidStr = String(reply.rpidStr || reply.id || '')
  const authorId = String(reply.authorId || '')
  const publishedMs = reply.published || ((reply.ctime || 0) * 1000)

  return {
    id: rpidStr,
    rpidStr,
    oid: reply.oid || props.comment.oid || props.aid,
    author: reply.author || '',
    authorId,
    authorThumb: reply.authorThumb || '',
    text: formatReplyHtml(reply.text),
    pictures: Array.isArray(reply.pictures) ? reply.pictures : [],
    likes: reply.likes || 0,
    ctime: reply.ctime || 0,
    time: reply.time || (publishedMs > 0 ? getRelativeTimeFromDate(publishedMs, false) : ''),
    isPinned: false,
    isHearted: Boolean(reply.isHearted),
    isOwner: Boolean(reply.isOwner || (props.channelId && authorId === String(props.channelId))),
    hasGoodsLink: Boolean(reply.hasGoodsLink),
    linkText: reply.linkText,
    numReplies: 0,
    replies: [],
  }
}

function toggleCommentReplies() {
  if (showReplies.value) {
    showReplies.value = false
    return
  }

  if (replies.value.length > 0) {
    showReplies.value = true
    return
  }

  const previewReplies = Array.isArray(props.comment.replies) ? props.comment.replies : []
  if (previewReplies.length > 0 && previewReplies.length >= totalReplyCount.value) {
    replies.value = previewReplies
    hasMoreReplies.value = false
    showReplies.value = true
    return
  }

  loadMoreReplies()
}

async function loadMoreReplies() {
  if (repliesLoading.value) { return }

  const targetOid = props.comment.oid || props.aid
  const rootRpid = String(props.comment.rpidStr || props.comment.id || '')
  if (!targetOid || !rootRpid) {
    replies.value = Array.isArray(props.comment.replies) ? props.comment.replies : []
    hasMoreReplies.value = false
    showReplies.value = true
    return
  }

  repliesLoading.value = true
  const nextPage = replyPage.value + 1

  try {
    const result = await getBilibiliCommentReplies(targetOid, rootRpid, nextPage)
    const fetched = (result.replies || []).map((reply) => normalizeReplyForView(reply))

    const seen = new Set(replies.value.map((r) => r.rpidStr).filter(Boolean))
    const appended = []
    for (const item of fetched) {
      if (!item.rpidStr || !seen.has(item.rpidStr)) {
        if (item.rpidStr) { seen.add(item.rpidStr) }
        appended.push(item)
      }
    }

    replies.value = replies.value.concat(appended)
    replyPage.value = nextPage
    hasMoreReplies.value = Boolean(result.hasMore && appended.length > 0)
    showReplies.value = true
  } catch (err) {
    console.error(err)
    if (replies.value.length === 0 && Array.isArray(props.comment.replies) && props.comment.replies.length > 0) {
      replies.value = props.comment.replies
      hasMoreReplies.value = false
      showReplies.value = true
    } else {
      const errorMessage = t('Video.Bilibili Error')
      showToast(`${errorMessage}: ${err}`, 10000, () => {
        copyToClipboard(String(err))
      })
    }
  } finally {
    repliesLoading.value = false
  }
}
</script>

<style scoped src="./FtComment.css" />
<style scoped>
.commentPictures {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-block: 6px;
  margin-inline-start: calc(var(--comment-thumb-size) + 10px);
}

.commentPictureLink {
  display: inline-block;
}

.commentPictureImg {
  border-radius: 6px;
  max-block-size: 160px;
  max-inline-size: 200px;
  object-fit: cover;
}

.commentGoodsCollapsed,
.commentGoodsRevealedBar {
  align-items: center;
  background-color: var(--secondary-card-bg-color);
  border-radius: 8px;
  color: var(--secondary-text-color);
  display: inline-flex;
  flex-wrap: wrap;
  font-size: 13px;
  gap: 8px;
  margin-block: 6px;
  margin-inline-start: calc(var(--comment-thumb-size) + 10px);
  padding-block: 6px;
  padding-inline: 10px;
}

.commentGoodsLabel {
  align-items: center;
  display: inline-flex;
  gap: 6px;
}

.commentGoodsToggleButton {
  background-color: transparent;
  border: 1px solid var(--accent-color);
  border-radius: 999px;
  color: var(--accent-color);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  padding-block: 2px;
  padding-inline: 10px;
}

.commentGoodsToggleButton:hover {
  background-color: var(--accent-color);
  color: var(--text-with-accent-color);
}
</style>
