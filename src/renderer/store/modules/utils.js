import i18n from '../../i18n/index'
import { parseBilibiliUrl, resolveB23Url } from '../../helpers/api/bilibili'
import {
  createWebURL,
  replaceFilenameForbiddenChars,
  searchFiltersMatch,
} from '../../helpers/utils'

const state = {
  isSideNavOpen: false,
  outlinesHidden: true,
  sessionSearchHistory: [],
  popularCache: null,
  trendingCache: {},
  cachedPlaylist: null,
  showProgressBar: false,
  showAddToPlaylistPrompt: false,
  showCreatePlaylistPrompt: false,
  isKeyboardShortcutPromptShown: false,
  showSearchFilters: false,
  searchFilterValueChanged: false,
  progressBarPercentage: 0,
  toBeAddedToPlaylistVideoList: [],
  newPlaylistDefaultProperties: {},
  newPlaylistVideoObject: [],
  searchSettings: {
    prioritize: 'totalrank',
    type: 'video',
    duration: '0',
  },
  externalPlayerNames: [],
  externalPlayerValues: [],
  externalPlayerCmdArguments: {},
  lastPopularRefreshTimestamp: '',
  lastTrendingRefreshTimestamp: {},
  subscriptionFirstAutoFetchRunData: {
    videos: false,
  },
  appTitle: '',
  openPrompts: new Set()
}

const getters = {
  getIsSideNavOpen(state) {
    return state.isSideNavOpen
  },

  getOutlinesHidden(state) {
    return state.outlinesHidden
  },

  getSessionSearchHistory(state) {
    return state.sessionSearchHistory
  },

  getPopularCache(state) {
    return state.popularCache
  },

  getTrendingCache(state) {
    return state.trendingCache
  },

  getCachedPlaylist(state) {
    return state.cachedPlaylist
  },

  getSearchSettings(state) {
    return state.searchSettings
  },

  getSearchFilterValueChanged(state) {
    return state.searchFilterValueChanged
  },

  getIsKeyboardShortcutPromptShown(state) {
    return state.isKeyboardShortcutPromptShown
  },

  getShowAddToPlaylistPrompt(state) {
    return state.showAddToPlaylistPrompt
  },

  getShowCreatePlaylistPrompt(state) {
    return state.showCreatePlaylistPrompt
  },

  getShowSearchFilters(state) {
    return state.showSearchFilters
  },

  getToBeAddedToPlaylistVideoList(state) {
    return state.toBeAddedToPlaylistVideoList
  },

  getNewPlaylistDefaultProperties(state) {
    return state.newPlaylistDefaultProperties
  },

  getNewPlaylistVideoObject(state) {
    return state.newPlaylistVideoObject
  },

  getShowProgressBar(state) {
    return state.showProgressBar
  },

  getProgressBarPercentage(state) {
    return state.progressBarPercentage
  },

  getExternalPlayerNames(state) {
    return state.externalPlayerNames
  },

  getExternalPlayerValues(state) {
    return state.externalPlayerValues
  },

  getExternalPlayerCmdArguments(state) {
    return state.externalPlayerCmdArguments
  },

  getLastTrendingRefreshTimestamp(state) {
    return state.lastTrendingRefreshTimestamp
  },

  getLastPopularRefreshTimestamp(state) {
    return state.lastPopularRefreshTimestamp
  },

  getSubscriptionForVideosFirstAutoFetchRun(state) {
    return state.subscriptionFirstAutoFetchRunData.videos === true
  },

  getAppTitle(state) {
    return state.appTitle
  },

  isAnyPromptOpen(state) {
    return state.openPrompts.size > 0
  }
}

const actions = {
  showOutlines({ commit }) {
    commit('setOutlinesHidden', false)
  },

  hideOutlines({ commit }) {
    commit('setOutlinesHidden', true)
  },

  parseScreenshotCustomFileName: function({ rootState }, payload) {
    const { pattern = rootState.settings.screenshotFilenamePattern, date, playerTime, videoId } = payload
    const keywords = [
      ['%Y', date.getFullYear()],
      ['%M', (date.getMonth() + 1).toString().padStart(2, '0')],
      ['%D', date.getDate().toString().padStart(2, '0')],
      ['%H', date.getHours().toString().padStart(2, '0')],
      ['%N', date.getMinutes().toString().padStart(2, '0')],
      ['%S', date.getSeconds().toString().padStart(2, '0')],
      ['%T', date.getMilliseconds().toString().padStart(3, '0')],
      ['%s', parseInt(playerTime)],
      ['%t', (playerTime % 1).toString().slice(2, 5) || '000'],
      ['%i', videoId]
    ]

    let parsedString = pattern
    for (const [key, value] of keywords) {
      parsedString = parsedString.replaceAll(key, value)
    }

    if (parsedString !== replaceFilenameForbiddenChars(parsedString)) {
      throw new Error(i18n.global.t('Settings.Player Settings.Screenshot.Error.Forbidden Characters'))
    }

    if (!parsedString) {
      throw new Error(i18n.global.t('Settings.Player Settings.Screenshot.Error.Empty File Name'))
    }

    return parsedString
  },

  showAddToPlaylistPromptForManyVideos({ commit }, { videos: videoObjectArray, newPlaylistDefaultProperties }) {
    let videoDataValid = true
    if (!Array.isArray(videoObjectArray)) {
      videoDataValid = false
    }
    let missingKeys = []

    if (videoDataValid) {
      const requiredVideoKeys = [
        'videoId',
        'title',
        'lengthSeconds',
      ]
      videoObjectArray.every((video) => {
        const videoPropertyKeys = Object.keys(video)
        const missingKeysHere = requiredVideoKeys.filter(x => !videoPropertyKeys.includes(x))
        if (missingKeysHere.length > 0) {
          videoDataValid = false
          missingKeys = missingKeysHere
          return false
        }
        return true
      })
    }

    if (!videoDataValid) {
      const errorMsgText = 'Incorrect videos data passed when opening playlist prompt'
      console.error(errorMsgText)
      console.error({
        videoObjectArray,
        missingKeys,
      })
      throw new Error(errorMsgText)
    }

    commit('setShowAddToPlaylistPrompt', true)
    commit('setToBeAddedToPlaylistVideoList', videoObjectArray)
    if (newPlaylistDefaultProperties != null) {
      commit('setNewPlaylistDefaultProperties', newPlaylistDefaultProperties)
    }
  },

  hideAddToPlaylistPrompt({ commit }) {
    commit('setShowAddToPlaylistPrompt', false)
    commit('resetNewPlaylistDefaultProperties')
  },

  showCreatePlaylistPrompt({ commit }, data) {
    commit('setShowCreatePlaylistPrompt', true)
    commit('setNewPlaylistVideoObject', data)
  },

  showKeyboardShortcutPrompt({ commit }) {
    commit('setIsKeyboardShortcutPromptShown', true)
  },

  hideKeyboardShortcutPrompt({ commit }) {
    commit('setIsKeyboardShortcutPromptShown', false)
  },

  showSearchFilters({ commit }) {
    commit('setShowSearchFilters', true)
  },

  hideSearchFilters({ commit }) {
    commit('setShowSearchFilters', false)
  },

  updateShowProgressBar({ commit }, value) {
    commit('setShowProgressBar', value)
  },

  /**
   * Parse a Bilibili URL, bare BV/AV ID, space URL, collection/series URL,
   * search URL, or `b23.tv` short URL (async-resolving `b23.tv` redirects).
   * Sets both `urlType` and `type` identically for router/nav consumers.
   * @param {any} context
   * @param {string} urlStr
   */
  async getBilibiliUrlInfo({ state }, urlStr) {
    if (!urlStr || typeof urlStr !== 'string') {
      return { urlType: 'invalid_url', type: 'invalid_url' }
    }

    let parsed = parseBilibiliUrl(urlStr)

    if (parsed && parsed.type === 'b23') {
      const resolvedUrl = await resolveB23Url(parsed.url)
      parsed = resolvedUrl ? parseBilibiliUrl(resolvedUrl) : null
    }

    if (!parsed) {
      try {
        // eslint-disable-next-line no-new
        new URL(urlStr.trim())
        return { urlType: 'unknown', type: 'unknown' }
      } catch {
        return { urlType: 'invalid_url', type: 'invalid_url' }
      }
    }

    switch (parsed.type) {
      case 'video':
        return {
          urlType: 'video',
          type: 'video',
          videoId: parsed.videoId,
          page: parsed.page || 1,
          timestamp: parsed.timestamp || 0,
          playlistId: null,
        }

      case 'channel':
        return {
          urlType: 'channel',
          type: 'channel',
          channelId: parsed.channelId,
          subPath: 'videos',
        }

      case 'playlist':
        return {
          urlType: 'playlist',
          type: 'playlist',
          playlistId: parsed.playlistId,
          query: {},
        }

      case 'search':
        return {
          urlType: 'search',
          type: 'search',
          searchQuery: parsed.query,
          query: {
            prioritize: state.searchSettings.prioritize,
            type: state.searchSettings.type,
            duration: state.searchSettings.duration,
          },
        }

      default:
        return { urlType: 'unknown', type: 'unknown' }
    }
  },

  clearSessionSearchHistory({ commit }) {
    commit('setSessionSearchHistory', [])
  },

  async getExternalPlayerCmdArgumentsData({ commit }) {
    const url = createWebURL('/static/external-player-map.json')
    const externalPlayerMap = await (await fetch(url)).json()
    // Sort external players alphabetically & case-insensitive, keep default entry at the top
    const playerNone = externalPlayerMap.shift()
    externalPlayerMap.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    externalPlayerMap.unshift(playerNone)

    const externalPlayerNames = externalPlayerMap.map((entry) => entry.name)
    const externalPlayerValues = externalPlayerMap.map((entry) => entry.value)
    const externalPlayerCmdArguments = externalPlayerMap.reduce((result, item) => {
      result[item.value] = item.cmdArguments
      return result
    }, {})

    commit('setExternalPlayerNames', externalPlayerNames)
    commit('setExternalPlayerValues', externalPlayerValues)
    commit('setExternalPlayerCmdArguments', externalPlayerCmdArguments)
  },
}

const mutations = {
  toggleSideNav(state) {
    state.isSideNavOpen = !state.isSideNavOpen
  },

  setOutlinesHidden(state, value) {
    state.outlinesHidden = value
  },

  setShowProgressBar(state, value) {
    state.showProgressBar = value
  },

  setProgressBarPercentage(state, value) {
    state.progressBarPercentage = value
  },

  setSessionSearchHistory(state, history) {
    state.sessionSearchHistory = history
  },

  removeFromSessionSearchHistory(state, query) {
    state.sessionSearchHistory = state.sessionSearchHistory.filter((search) => search.query !== query)
  },

  addToSessionSearchHistory(state, payload) {
    const sameSearch = state.sessionSearchHistory.findIndex((search) => {
      return search.query === payload.query && searchFiltersMatch(payload.searchSettings, search.searchSettings)
    })

    if (sameSearch !== -1) {
      state.sessionSearchHistory[sameSearch].data = payload.data
      if (payload.searchPage != null) {
        state.sessionSearchHistory[sameSearch].searchPage = payload.searchPage
      }
      if (payload.hasMore != null) {
        state.sessionSearchHistory[sameSearch].hasMore = payload.hasMore
      }
    } else {
      state.sessionSearchHistory.push(payload)
    }
  },

  setShowAddToPlaylistPrompt(state, payload) {
    state.showAddToPlaylistPrompt = payload
  },

  setShowCreatePlaylistPrompt(state, payload) {
    state.showCreatePlaylistPrompt = payload
  },

  setIsKeyboardShortcutPromptShown(state, payload) {
    state.isKeyboardShortcutPromptShown = payload
  },

  setShowSearchFilters(state, payload) {
    state.showSearchFilters = payload
  },

  setToBeAddedToPlaylistVideoList(state, payload) {
    state.toBeAddedToPlaylistVideoList = payload
  },

  setNewPlaylistDefaultProperties(state, payload) {
    state.newPlaylistDefaultProperties = payload
  },

  resetNewPlaylistDefaultProperties(state) {
    state.newPlaylistDefaultProperties = {}
  },

  setNewPlaylistVideoObject(state, payload) {
    state.newPlaylistVideoObject = payload
  },

  setPopularCache(state, value) {
    state.popularCache = value
  },

  setTrendingCache(state, { value, page }) {
    state.trendingCache[page] = value
  },

  /**
   * @param {typeof state} state
   * @param {{ page: number | string, timestamp: Date | number | string }} param1
   */
  setLastTrendingRefreshTimestamp(state, { page, timestamp }) {
    state.lastTrendingRefreshTimestamp[page] = timestamp
  },

  setLastPopularRefreshTimestamp(state, timestamp) {
    state.lastPopularRefreshTimestamp = timestamp
  },

  /**
   * @param {typeof state} state
   * @param {number | string} page
   */
  clearTrendingCache(state, page) {
    state.trendingCache[page] = null
  },

  setCachedPlaylist(state, value) {
    state.cachedPlaylist = value
  },

  setSearchFilterValueChanged(state, value) {
    state.searchFilterValueChanged = value
  },

  setSearchPrioritize(state, value) {
    state.searchSettings.prioritize = value
  },

  setSearchType(state, value) {
    state.searchSettings.type = value
  },

  setSearchDuration(state, value) {
    state.searchSettings.duration = value
  },

  setExternalPlayerNames(state, value) {
    state.externalPlayerNames = value
  },

  setExternalPlayerValues(state, value) {
    state.externalPlayerValues = value
  },

  setExternalPlayerCmdArguments(state, value) {
    state.externalPlayerCmdArguments = value
  },

  // Use this to set the app title / document.title
  setAppTitle(state, value) {
    state.appTitle = value
  },

  addOpenPrompt(state, id) {
    state.openPrompts.add(id)
  },

  removeOpenPrompt(state, id) {
    state.openPrompts.delete(id)
  },

  setSubscriptionForVideosFirstAutoFetchRun(state) {
    state.subscriptionFirstAutoFetchRunData.videos = true
  },
}

export default {
  state,
  getters,
  actions,
  mutations
}
