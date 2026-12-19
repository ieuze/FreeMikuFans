<template>
  <div
    v-if="dataReady"
    class="app"
    :class="{
      hideOutlines: outlinesHidden,
      isLocaleRightToLeft: isLocaleRightToLeft,
      isSideNavOpen: expandSideBar,
      hideLabelsSideBar: hideLabelsSideBar && !expandSideBar
    }"
  >
    <TopNav
      :inert="isAnyPromptOpen"
    />
    <SideNav
      :inert="isAnyPromptOpen"
    />
    <FtFlexBox
      class="flexBox routerView"
      role="main"
      :inert="isAnyPromptOpen"
    >
      <RouterView
        v-slot="{ Component }"
        class="routerView"
      >
        <component :is="Component" />
      </RouterView>
    </FtFlexBox>
    <FtPrompt
      v-if="showExternalLinkOpeningPrompt"
      :label="t('Are you sure you want to open this link?')"
      :extra-labels="[lastExternalLinkToBeOpened]"
      :option-names="externalLinkOpeningPromptNames"
      :option-values="EXTERNAL_LINK_OPENING_PROMPT_VALUES"
      @click="handleExternalLinkOpeningPromptAnswer"
    />
    <FtSearchFilters
      v-if="showSearchFilters"
    />
    <FtKeyboardShortcutPrompt
      v-if="isKeyboardShortcutPromptShown"
    />
    <FtPlaylistAddVideoPrompt
      v-if="showAddToPlaylistPrompt"
    />
    <FtCreatePlaylistPrompt
      v-if="showCreatePlaylistPrompt"
    />
    <FtToast />
    <FtProgressBar
      v-if="showProgressBar"
    />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import FtFlexBox from './components/ft-flex-box/ft-flex-box.vue'
import TopNav from './components/TopNav/TopNav.vue'
import SideNav from './components/SideNav/SideNav.vue'
import FtPrompt from './components/FtPrompt/FtPrompt.vue'
import FtToast from './components/FtToast/FtToast.vue'
import FtProgressBar from './components/FtProgressBar/FtProgressBar.vue'
import FtPlaylistAddVideoPrompt from './components/FtPlaylistAddVideoPrompt/FtPlaylistAddVideoPrompt.vue'
import FtCreatePlaylistPrompt from './components/FtCreatePlaylistPrompt/FtCreatePlaylistPrompt.vue'
import FtKeyboardShortcutPrompt from './components/FtKeyboardShortcutPrompt/FtKeyboardShortcutPrompt.vue'
import FtSearchFilters from './components/FtSearchFilters/FtSearchFilters.vue'

import store from './store/index'

import { openExternalLink, openInternalPath, showToast } from './helpers/utils'
import { translateWindowTitle } from './helpers/strings'
import { loadLocale } from './i18n/index'
import { prewarmBilibiliSession, setUserSessdata } from './helpers/api/bilibili'
import { ensureBsbMirrors, ensureBsbSponsorRules } from './helpers/sponsorblock.js'

const APP_NAME = 'FreeMikuFans'

const route = useRoute()
const router = useRouter()
const { locale, t } = useI18n()

/** @type {import('vue').ComputedRef<boolean>} */
const expandSideBar = computed(() => store.getters.getExpandSideBar)

/** @type {import('vue').ComputedRef<boolean>} */
const hideLabelsSideBar = computed(() => store.getters.getHideLabelsSideBar)

/** @type {import('vue').ComputedRef<boolean>} */
const isAnyPromptOpen = computed(() => store.getters.isAnyPromptOpen)

/** @type {import('vue').ComputedRef<boolean>} */
const showSearchFilters = computed(() => store.getters.getShowSearchFilters)

/** @type {import('vue').ComputedRef<boolean>} */
const isKeyboardShortcutPromptShown = computed(() => store.getters.getIsKeyboardShortcutPromptShown)

/** @type {import('vue').ComputedRef<boolean>} */
const showAddToPlaylistPrompt = computed(() => store.getters.getShowAddToPlaylistPrompt)

/** @type {import('vue').ComputedRef<boolean>} */
const showCreatePlaylistPrompt = computed(() => store.getters.getShowCreatePlaylistPrompt)

/** @type {import('vue').ComputedRef<boolean>} */
const showProgressBar = computed(() => store.getters.getShowProgressBar)

const landingPage = computed(() => '/' + store.getters.getLandingPage)

const dataReady = ref(false)

watch(() => dataReady.value && store.getters.getUseSponsorBlock, (enabled) => {
  if (enabled) { ensureBsbMirrors().catch(console.warn) }
})

watch(() => dataReady.value && store.getters.getUseSponsorBlock && store.getters.getHideCommentGoodsLinks, (enabled) => {
  if (enabled) { ensureBsbSponsorRules().catch(console.warn) }
})

onMounted(async () => {
  await store.dispatch('grabUserSettings')

  setUserSessdata(store.getters.getBilibiliSessdata || '')

  updateTheme()

  store.dispatch('grabAllProfiles', t('Profile.All Channels')).then(() => {
    store.dispatch('grabHistory')
    store.dispatch('grabAllPlaylists')
    store.dispatch('grabAllSubscriptions')
    store.dispatch('grabSearchHistoryEntries')

    if (process.env.IS_ELECTRON) {
      store.dispatch('setupListenersToSyncWindows')
      document.addEventListener('click', handleClick)
      document.addEventListener('auxclick', handleAuxClick)
      enableOpenUrl()
      store.dispatch('getExternalPlayerCmdArgumentsData')
    }

    dataReady.value = true
  })

  if (route.path === '/') {
    router.replace({ path: landingPage.value })
  }

  setWindowTitle()

  document.addEventListener('keydown', handleKeyboardShortcuts)
  document.addEventListener('mousedown', handleMouseDown)
  document.addEventListener('dragstart', handleDragStart)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeyboardShortcuts)
  document.removeEventListener('mousedown', handleMouseDown)
  document.removeEventListener('dragstart', handleDragStart)
  document.removeEventListener('click', handleClick)
  document.removeEventListener('auxclick', handleAuxClick)
})

/** @type {import('vue').ComputedRef<string>} */
const baseTheme = computed(() => store.getters.getBaseTheme)

watch(baseTheme, updateTheme)

/** @type {import('vue').ComputedRef<string>} */
const mainColor = computed(() => store.getters.getMainColor)

watch(mainColor, updateTheme)

/** @type {import('vue').ComputedRef<string>} */
const secColor = computed(() => store.getters.getSecColor)

watch(secColor, updateTheme)

function updateTheme() {
  document.body.className = `${baseTheme.value || 'system'} main${mainColor.value || 'Red'} sec${secColor.value || 'Blue'}`
  document.body.dataset.systemTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

updateTheme()

/** @type {import('vue').ComputedRef<boolean>} */
const outlinesHidden = computed(() => store.getters.getOutlinesHidden)

/**
 * @param {KeyboardEvent} event
 */
function handleKeyboardShortcuts(event) {
  // ignore user typing in HTML `input` elements
  if (event.shiftKey && event.key === '?' && event.target.tagName !== 'INPUT') {
    store.commit('setIsKeyboardShortcutPromptShown', !isKeyboardShortcutPromptShown.value)
  }

  if (event.key === 'Tab') {
    store.dispatch('showOutlines')
  }
}

function handleMouseDown() {
  store.dispatch('hideOutlines')
}

const lastExternalLinkToBeOpened = ref('')
const showExternalLinkOpeningPrompt = ref(false)
const EXTERNAL_LINK_OPENING_PROMPT_VALUES = ['yes', 'no']

const externalLinkOpeningPromptNames = computed(() => [
  t('Yes, Open Link'),
  t('No')
])

/** @type {import('vue').ComputedRef<'' | 'openLinkAfterPrompt' | 'doNothing'>} */
const externalLinkHandling = computed(() => store.getters.getExternalLinkHandling)

/**
 * @param {'yes' | 'no' | null} option
 */
function handleExternalLinkOpeningPromptAnswer(option) {
  showExternalLinkOpeningPrompt.value = false

  if (option === 'yes' && lastExternalLinkToBeOpened.value.length > 0) {
    openExternalLink(lastExternalLinkToBeOpened.value)
  }
}

/**
 * @param {string} href
 */
function openExternalLinkWithSetting(href) {
  if (externalLinkHandling.value === 'doNothing') {
    showToast(t('External link opening has been disabled in the general settings'))
  } else if (externalLinkHandling.value === 'openLinkAfterPrompt') {
    lastExternalLinkToBeOpened.value = href
    showExternalLinkOpeningPrompt.value = true
  } else {
    openExternalLink(href)
  }
}

/**
 * @param {PointerEvent} event
 * @returns {HTMLAnchorElement | null}
 */
function getExternalLinkElement(event) {
  const anchor = event.target?.closest?.('a[href]')
  if (anchor && !anchor.href.startsWith(window.location.origin)) {
    return anchor
  }
  return null
}

/**
 * @param {PointerEvent} event
 */
function handleClick(event) {
  const anchor = getExternalLinkElement(event)
  if (anchor) {
    handleLinkClick(event, anchor.href)
  }
}

/**
 * @param {PointerEvent} event
 */
function handleAuxClick(event) {
  // auxclick fires for all clicks not performed with the primary button
  // only handle the link click if it was the middle button,
  // otherwise the context menu breaks
  if (event.button === 1) {
    const anchor = getExternalLinkElement(event)
    if (anchor) {
      handleLinkClick(event, anchor.href)
    }
  }
}

/**
 * @param {PointerEvent} event
 * @param {string} href
 */
function handleLinkClick(event, href) {
  event.preventDefault()

  const bilibiliUrlPattern = /^https?:\/\/((www\.|m\.|space\.|search\.)?bilibili\.com|b23\.tv)(\/|$)/i
  const isBilibiliLink = bilibiliUrlPattern.test(href)

  if (isBilibiliLink) {
    handleBilibiliLink(href, {
      doCreateNewWindow: event.type === 'auxclick',
      fallbackToExternal: true
    })
  } else {
    openExternalLinkWithSetting(href)
  }
}

async function handleBilibiliLink(href, { doCreateNewWindow = false, fallbackToExternal = false } = {}) {
  const result = await store.dispatch('getBilibiliUrlInfo', href)
  const urlType = result?.urlType ?? result?.type ?? 'unknown'

  switch (urlType) {
    case 'video': {
      const query = {}
      if (result.page && result.page > 1) {
        query.p = String(result.page)
      }
      if (result.timestamp) {
        query.timestamp = result.timestamp
      }
      if (result.playlistId && result.playlistId.length > 0) {
        query.playlistId = result.playlistId
      }

      openInternalPath({
        path: `/watch/${result.videoId}`,
        query,
        doCreateNewWindow
      })
      break
    }

    case 'playlist': {
      openInternalPath({
        path: `/playlist/${result.playlistId}`,
        query: result.query,
        doCreateNewWindow
      })
      break
    }

    case 'search': {
      const searchQuery = result.searchQuery ?? ''
      openInternalPath({
        path: `/search/${encodeURIComponent(searchQuery)}`,
        query: result.query,
        doCreateNewWindow,
        searchQueryText: searchQuery
      })
      break
    }

    case 'channel': {
      const subPath = result.subPath || 'videos'
      openInternalPath({
        path: `/channel/${result.channelId}/${subPath}`,
        doCreateNewWindow
      })
      break
    }

    case 'invalid_url': {
      break
    }

    default: {
      if (fallbackToExternal) {
        openExternalLinkWithSetting(href)
      } else {
        showToast(t('Video.Bilibili Error'))
      }
    }
  }
}

function enableOpenUrl() {
  window.ftElectron.handleOpenUrl((url) => {
    if (url) {
      handleBilibiliLink(url)
    }
  })
}

const windowTitle = computed(() => {
  const routePath = route.path
  if (
    !routePath.startsWith('/channel/') &&
    !routePath.startsWith('/watch/') &&
    !routePath.startsWith('/hashtag/') &&
    !routePath.startsWith('/playlist/') &&
    !routePath.startsWith('/search/')
  ) {
    return translateWindowTitle(route.meta.title) ?? ''
  } else {
    return null
  }
})

/** @type {import('vue').ComputedRef<string>} */
const appTitle = computed(() => store.getters.getAppTitle)

watch(appTitle, (value) => {
  if (value.length > 0) {
    document.title = `${value} - ${APP_NAME}`
  } else {
    document.title = APP_NAME
  }
}, { immediate: true })

watch(windowTitle, setWindowTitle)

function setWindowTitle() {
  if (windowTitle.value !== null) {
    store.commit('setAppTitle', windowTitle.value)
  }
}

const isLocaleRightToLeft = computed(() => {
  const locale_ = locale.value

  return locale_ === 'ar' || locale_ === 'fa' || locale_ === 'he' ||
  locale_ === 'ur' || locale_ === 'yi' || locale_ === 'ku'
})

watch(locale, (value) => {
  document.documentElement.lang = value

  document.body.dir = isLocaleRightToLeft.value ? 'rtl' : 'ltr'
}, { immediate: true })

// en-US is the fallback locale, which means we always need it
// regardless of the user's settings so we can already start loading it now
loadLocale('en-US')

// Eagerly warm visitor cookies + WBI keys in parallel while app settings/profiles load
prewarmBilibiliSession()

/**
 * Transforms dragged in-app URLs into Bilibili ones, so they can be dragged into other applications.
 * Cancels the drag operation if the URL is FreeMikuFans specific and cannot be transformed e.g. user playlist URLs
 * @param {DragEvent} event
 */
function handleDragStart(event) {
  if (!event.dataTransfer.types.includes('text/uri-list')) {
    return
  }

  const originalUrlString = event.dataTransfer.getData('text/uri-list')
  let originalUrl
  try {
    originalUrl = new URL(originalUrlString)
  } catch {
    return
  }

  // Check if this is an in-app URL
  if (originalUrl.origin !== window.location.origin || originalUrl.pathname !== window.location.pathname) {
    return
  }

  const [path, query] = originalUrl.hash.slice(2).split('?')
  const pathParts = path.split('/')
  const params = new URLSearchParams(query)

  let transformed = false
  let transformedURL = new URL('https://www.bilibili.com')

  switch (pathParts[0]) {
    case 'watch':
      transformedURL.pathname = `/video/${pathParts[1]}`

      if (params.has('p') && Number(params.get('p')) > 1) {
        transformedURL.searchParams.set('p', params.get('p'))
      }

      if (params.has('timestamp')) {
        transformedURL.searchParams.set('t', params.get('timestamp'))
      }

      transformed = true
      break
    case 'playlist':
      if (params.get('playlistType') !== 'user' && pathParts[1]) {
        const playlistId = decodeURIComponent(pathParts[1])
        if (playlistId.startsWith('season:')) {
          const [, mid, sid] = playlistId.split(':')
          if (mid && sid) {
            transformedURL = new URL(`https://space.bilibili.com/${mid}/channel/collectiondetail?sid=${sid}`)
            transformed = true
          }
        } else if (playlistId.startsWith('series:')) {
          const [, mid, sid] = playlistId.split(':')
          if (mid && sid) {
            transformedURL = new URL(`https://space.bilibili.com/${mid}/channel/seriesdetail?sid=${sid}`)
            transformed = true
          }
        }
      }
      break
    case 'channel':
      transformedURL = new URL(`https://space.bilibili.com/${pathParts[1]}`)
      if (pathParts[2] === 'videos') {
        transformedURL.pathname += '/video'
      } else if (pathParts[2] === 'playlists') {
        transformedURL.pathname += '/lists'
      }
      transformed = true
      break
    case 'search':
    case 'hashtag':
      transformedURL = new URL('https://search.bilibili.com/all')
      transformedURL.searchParams.set('keyword', decodeURIComponent(pathParts[1] || ''))
      transformed = true
      break
    case 'trending':
      transformedURL.pathname = '/v/popular/rank/all'
      transformed = true
      break
    case 'popular':
      transformedURL.pathname = '/v/popular/all'
      transformed = true
      break
  }

  if (transformed) {
    const transformedURLString = transformedURL.toString()

    event.dataTransfer.setData('text/uri-list', transformedURLString)

    const plainText = event.dataTransfer.getData('text/plain')
    if (plainText.length > 0) {
      event.dataTransfer.setData('text/plain', plainText.replaceAll(originalUrlString, transformedURLString))
    }

    const html = event.dataTransfer.getData('text/html')
    if (html.length > 0) {
      const originalUrlStringEncoded = originalUrlString.replaceAll('&', '&amp;')
      const transformedURLStringEncoded = transformedURLString.replaceAll('&', '&amp;')

      event.dataTransfer.setData('text/html', html.replaceAll(originalUrlStringEncoded, transformedURLStringEncoded))
    }
  } else {
    // Cancel the drag operation for FreeMikuFans specific URLs that cannot be transformed such as user playlist URLs
    event.preventDefault()
    event.stopPropagation()
  }
}
</script>

<style src="./themes.css" />
<style scoped src="./App.css" />
