<template>
  <div>
    <FtLoader
      v-if="isLoading"
      :fullscreen="true"
    />
    <FtCard
      v-else
      class="card"
    >
      <h2>
        <font-awesome-icon
          :icon="['fas', 'hashtag']"
          aria-hidden="false"
          class="headingIcon"
        />
        <bdi>{{ hashtag }}</bdi>
      </h2>
      <FtElementList
        v-if="videos.length > 0"
        :data="videos"
      />
      <FtFlexBox
        v-else
      >
        <p
          class="message"
        >
          {{ $t("Hashtag.This hashtag does not currently have any videos") }}
        </p>
      </FtFlexBox>

      <FtAutoLoadNextPageWrapper
        v-if="showFetchMoreButton"
        @load-next-page="handleFetchMore"
      >
        <div
          class="getNextPage"
          role="button"
          tabindex="0"
          @click="handleFetchMore"
          @keydown.enter.space.prevent="handleFetchMore"
        >
          <FontAwesomeIcon :icon="['fas', 'search']" /> {{ $t("Search Filters.Fetch more results") }}
        </div>
      </FtAutoLoadNextPageWrapper>
    </FtCard>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import FtCard from '../../components/ft-card/ft-card.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'

import store from '../../store/index'
import { searchBilibili } from '../../helpers/api/bilibili'
import { copyToClipboard, showToast } from '../../helpers/utils'

const { t } = useI18n()
const route = useRoute()

const hashtag = ref('')
const videos = shallowRef([])
const pageNumber = ref(1)
const hasMore = ref(false)
const isLoading = ref(true)
const isNextPageLoading = ref(false)

const showFetchMoreButton = computed(() => {
  return hasMore.value && !isNextPageLoading.value
})

onMounted(() => {
  getHashtag()
})

watch(() => route.params.hashtag, () => {
  resetData()
  getHashtag()
})

function resetData() {
  isLoading.value = true
  isNextPageLoading.value = false
  hashtag.value = ''
  videos.value = []
  pageNumber.value = 1
  hasMore.value = false
}

async function getHashtag() {
  hashtag.value = decodeURIComponent(route.params.hashtag)
  store.commit('setAppTitle', `#${hashtag.value}`)
  await fetchBilibiliHashtag(1)
}

/**
 * @param {number} page
 */
async function fetchBilibiliHashtag(page = 1) {
  if (page === 1) {
    isLoading.value = true
  } else {
    isNextPageLoading.value = true
  }

  try {
    const data = await searchBilibili(hashtag.value, {
      searchType: 'video',
      order: 'totalrank',
      duration: '0',
      page
    })

    const results = data?.results || []
    if (page === 1) {
      videos.value = results
    } else {
      videos.value = videos.value.concat(results)
    }

    hasMore.value = Boolean(data?.hasMore) && results.length > 0
    pageNumber.value = page + 1
  } catch (error) {
    console.error(error)
    const errorMessage = t('Video.Bilibili Error')
    showToast(`${errorMessage}: ${error}`, 10000, () => {
      copyToClipboard(error)
    })
    hasMore.value = false
  } finally {
    isLoading.value = false
    isNextPageLoading.value = false
  }
}

function handleFetchMore() {
  if (isNextPageLoading.value || !hasMore.value) {
    return
  }
  fetchBilibiliHashtag(pageNumber.value)
}
</script>
<style scoped src="./Hashtag.css" />
