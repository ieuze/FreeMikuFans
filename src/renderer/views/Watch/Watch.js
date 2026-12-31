import { defineComponent } from 'vue'
import { mapActions, mapMutations } from 'vuex'
import shaka from 'shaka-player'
import { useI18n } from 'vue-i18n'
import { KeyboardShortcuts } from '../../../constants'

import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtShakaVideoPlayer from '../../components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue'
import WatchVideoInfo from '../../components/WatchVideoInfo/WatchVideoInfo.vue'
import WatchVideoChapters from '../../components/WatchVideoChapters/WatchVideoChapters.vue'
import WatchVideoDescription from '../../components/WatchVideoDescription/WatchVideoDescription.vue'
import CommentSection from '../../components/CommentSection/CommentSection.vue'
import WatchVideoPlaylist from '../../components/WatchVideoPlaylist/WatchVideoPlaylist.vue'
import WatchVideoRecommendations from '../../components/WatchVideoRecommendations/WatchVideoRecommendations.vue'

import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'
import {
  buildChaptersVttFile,
  copyToClipboard,
  formatDurationAsTimestamp,
  showToast
} from '../../helpers/utils'
import {
  av2bv,
  generateBilibiliDashManifest,
  getBilibiliDanmakuSegment,
  getBilibiliPlayerV2,
  getBilibiliRelated,
  getBilibiliStoryboardVtt,
  getBilibiliTags,
  getBilibiliVideoInfo,
} from '../../helpers/api/bilibili'
import { sortCaptions } from '../../helpers/player/utils'
import { fetchBsbVideoLabel } from '../../helpers/sponsorblock'

const MANIFEST_TYPE_DASH = 'application/dash+xml'
const DANMAKU_SEGMENT_SECONDS = 360

export default defineComponent({
  name: 'Watch',
  components: {
    'ft-loader': FtLoader,
    'ft-shaka-video-player': FtShakaVideoPlayer,
    'watch-video-info': WatchVideoInfo,
    'watch-video-chapters': WatchVideoChapters,
    'watch-video-description': WatchVideoDescription,
    CommentSection,
    'watch-video-playlist': WatchVideoPlaylist,
    'watch-video-recommendations': WatchVideoRecommendations,
  },
  beforeRouteLeave: async function (to, from, next) {
    this.clearDeferredSecondaryTimer()
    this.handleRouteChange()
    window.removeEventListener('beforeunload', this.handleWatchProgressAutoSave)
    document.removeEventListener('keydown', this.resetAutoplayInterruptionTimeout)
    document.removeEventListener('click', this.resetAutoplayInterruptionTimeout)

    if (this.$refs.player) {
      await this.destroyPlayer()
    }

    next()
  },
  setup: function () {
    const { t, locale } = useI18n()

    return { t, currentLocale: locale }
  },
  data: function () {
    return {
      startNextVideoInFullscreen: false,
      startNextVideoInFullwindow: false,
      startNextVideoInPip: false,
      isLoading: true,
      firstLoad: true,
      useTheatreMode: false,
      videoPlayerLoaded: false,
      isFamilyFriendly: true,
      /** @type {'dash' | 'audio' | 'legacy'} */
      activeFormat: 'dash',
      thumbnail: '',
      videoId: '',
      videoAid: null,
      videoCid: null,
      currentPage: 1,
      videoTitle: '',
      videoDescription: '',
      videoDescriptionHtml: '',
      videoTags: [],
      license: '',
      videoViewCount: 0,
      videoLikeCount: 0,
      videoCoinCount: null,
      videoFavoriteCount: null,
      videoDanmakuCount: null,
      videoLengthSeconds: 0,
      videoChapters: [],
      videoCurrentChapterIndex: 0,
      /** @type {'chapters' | 'keyMoments'} */
      videoChaptersKind: 'chapters',
      channelName: '',
      channelThumbnail: '',
      channelId: '',
      channelSubscriptionCountText: '',
      videoPublished: 0,
      videoStoryboardSrc: '',
      /** @type {string|null} */
      manifestSrc: null,
      manifestMimeType: MANIFEST_TYPE_DASH,
      audioScanStream: null,
      videoSponsorLabel: null,
      legacyFormats: [],
      captions: [],
      danmakuItems: Object.freeze([]),
      danmakuTotalSegments: 1,
      danmakuLoadedSegments: new Set(),
      danmakuLoadingSegments: new Set(),
      autoplayNextRecommendedVideo: false,
      autoplayNextPlaylistVideo: false,
      recommendedVideos: [],
      watchingPlaylist: false,
      hasExplicitRoutePlaylist: false,
      playlistId: '',
      playlistType: '',
      playlistItemId: null,
      virtualPlaylist: null,
      /** @type {number|null} */
      timestamp: null,
      // This should never be saved into history
      /** @type {number|null} */
      oneTimeTimestamp: null,
      playNextTimeout: null,
      playNextCountDownIntervalId: null,
      blockVideoAutoplay: false,
      autoplayInterruptionTimeout: null,

      onMountedRun: false,

      // error handling/messages
      /** @type {string|null} */
      errorMessage: null,
      /** @type {string[]|null} */
      customErrorIcon: null,
      thumbnailOnly: false,
      /** @type {Date|null} */
      streamingDataExpiryDate: null,
      currentPlaybackRate: null,

      isReloadingView: false,
      pendingReload: false,
      autoReloadAttempted: false,
      /** @type {boolean|null} */
      autoplayOnReload: null,
      loadGeneration: 0,
      attemptedFormats: new Set(),
      deferredSecondaryTimer: null,
      deferredSecondaryCallback: null,
    }
  },
  computed: {
    historyEntry: function () {
      return this.$store.getters.getHistoryCacheById[this.videoId]
    },
    historyEntryExists: function () {
      return typeof this.historyEntry !== 'undefined'
    },
    rememberHistory: function () {
      return this.$store.getters.getRememberHistory
    },
    watchedProgressSavingEnabled: function () {
      return this.$store.getters.getWatchedProgressSavingMode !== 'never'
    },
    autosaveWatchedProgress: function () {
      return this.$store.getters.getWatchedProgressSavingMode === 'auto'
    },
    saveVideoHistoryWithLastViewedPlaylist: function () {
      return this.$store.getters.getSaveVideoHistoryWithLastViewedPlaylist
    },
    defaultAutoplayInterruptionIntervalHours: function () {
      return this.$store.getters.getDefaultAutoplayInterruptionIntervalHours
    },
    defaultInterval: function () {
      return this.$store.getters.getDefaultInterval
    },
    defaultViewingMode: function () {
      return this.$store.getters.getDefaultViewingMode
    },
    defaultVideoFormat: function () {
      const fmt = this.$store.getters.getDefaultVideoFormat
      return (fmt === 'audio' || fmt === 'legacy') ? fmt : 'dash'
    },
    autoplayEnabled: function () {
      return this.watchingPlaylist ? this.autoplayNextPlaylistVideo : this.autoplayNextRecommendedVideo
    },
    autoplayNextRecommendedVideoByDefault: function () {
      return this.$store.getters.getPlayNextVideo
    },
    autoplayNextPlaylistVideoByDefault: function () {
      return this.$store.getters.getAutoplayPlaylists
    },
    hideRecommendedVideos: function () {
      return this.$store.getters.getHideRecommendedVideos
    },
    hideComments: function () {
      return this.$store.getters.getHideComments
    },
    hideVideoDescription: function () {
      return this.$store.getters.getHideVideoDescription
    },
    hideVideoLikesAndDislikes: function () {
      return this.$store.getters.getHideVideoLikesAndDislikes
    },
    theatrePossible: function () {
      return !this.hideRecommendedVideos || this.watchingPlaylist
    },
    autoplayPossible: function () {
      return (!this.watchingPlaylist && !this.hideRecommendedVideos && !!this.nextRecommendedVideo) ||
        (this.watchingPlaylist && !this.$refs.watchVideoPlaylist?.shouldStopDueToPlaylistEnd)
    },
    hideChapters: function () {
      return this.$store.getters.getHideChapters
    },
    channelsHiddenIdSet() {
      return this.$store.getters.getChannelsHiddenIdSet
    },
    forbiddenTitles() {
      return JSON.parse(this.$store.getters.getForbiddenTitles.toLowerCase())
    },
    isUserPlaylistRequested: function () {
      return this.$route.query.playlistType === 'user'
    },
    userPlaylistsReady: function () {
      return this.$store.getters.getPlaylistsReady
    },
    selectedUserPlaylist: function () {
      if (this.playlistId == null || this.playlistId === '') { return null }
      if (!this.isUserPlaylistRequested) { return null }

      return this.$store.getters.getPlaylist(this.playlistId)
    },
    nextRecommendedVideo: function () {
      return this.recommendedVideos.find((video) =>
        !this.isHiddenVideo(this.forbiddenTitles, this.channelsHiddenIdSet, video)
      )
    },
    startTimeSeconds: function () {
      if (this.isLoading) {
        return null
      }

      if (this.oneTimeTimestamp !== null && this.oneTimeTimestamp < this.videoLengthSeconds) {
        return this.oneTimeTimestamp
      } else if (this.timestamp !== null && this.timestamp < this.videoLengthSeconds) {
        return this.timestamp
      } else if (this.currentPage === 1 && this.watchedProgressSavingEnabled && this.historyEntryExists) {
        /** @type {number} */
        const watchProgress = this.historyEntry.watchProgress

        if (watchProgress > 0 && watchProgress < this.videoLengthSeconds - 2) {
          return watchProgress
        }
      }

      return null
    },
    canSaveWatchProgress() {
      return !this.isLoading
    },
    chaptersSrc() {
      if (this.videoChapters.length > 0) {
        const vttText = buildChaptersVttFile(this.videoChapters)

        return `data:text/vtt,${encodeURIComponent(vttText)}`
      } else {
        return ''
      }
    }
  },
  watch: {
    async $route() {
      await this.reloadView()
    },
    userPlaylistsReady() {
      this.onMountedDependOnLocalStateLoading()
    },
  },
  created: function () {
    this.syncRouteVideoAndPage()
    this.activeFormat = this.defaultVideoFormat
    this.autoplayNextRecommendedVideo = this.autoplayNextRecommendedVideoByDefault
    this.autoplayNextPlaylistVideo = this.autoplayNextPlaylistVideoByDefault

    this.checkIfTimestamp()
    this.currentPlaybackRate = this.$store.getters.getDefaultPlayback
  },
  mounted: function () {
    document.addEventListener('keydown', this.handleReloadShortcut)
    this.onMountedDependOnLocalStateLoading()
  },
  beforeUnmount: function () {
    document.removeEventListener('keydown', this.handleReloadShortcut)
    this.loadGeneration++
    this.clearDeferredSecondaryTimer()
  },
  methods: {
    parseRouteVideoAndPage() {
      const rawId = String(this.$route.params.id || '').trim()
      const avMatch = /^av(\d+)$/i.exec(rawId)
      const videoId = avMatch ? av2bv(Number(avMatch[1])) : rawId

      const parsedPage = parseInt(this.$route.query.p, 10)
      const currentPage = (!Number.isNaN(parsedPage) && parsedPage >= 1) ? parsedPage : 1

      return { videoId, currentPage }
    },

    syncRouteVideoAndPage() {
      const { videoId, currentPage } = this.parseRouteVideoAndPage()
      this.videoId = videoId
      this.currentPage = currentPage
    },

    clearDeferredSecondaryTimer() {
      if (this.deferredSecondaryTimer !== null) {
        clearTimeout(this.deferredSecondaryTimer)
        this.deferredSecondaryTimer = null
      }
      this.deferredSecondaryCallback = null
    },

    async reloadView(reloadCurrent = false) {
      if (this.isReloadingView) {
        this.pendingReload = true
        this.loadGeneration++
        return
      }

      try {
        this.isReloadingView = true
        this.pendingReload = false

        this.clearDeferredSecondaryTimer()
        await this.handleRouteChange()

        // Start fetching the next video immediately so network I/O overlaps with
        // Shaka player teardown instead of waiting serially behind destroyPlayer().
        const nextRoute = this.parseRouteVideoAndPage()
        let prefetchedInfo = null
        if (nextRoute.videoId) {
          const promise = getBilibiliVideoInfo(nextRoute.videoId, nextRoute.currentPage)
          promise.catch(() => {})
          prefetchedInfo = {
            videoId: nextRoute.videoId,
            page: nextRoute.currentPage,
            promise,
          }
        }

        if (this.$refs.player) {
          await this.destroyPlayer()
        }

        // Consume any navigation during teardown here. The prefetch is used
        // only if it matches the latest route, and the player is destroyed once.
        const keepPlayback = reloadCurrent && !this.pendingReload
        this.pendingReload = false
        this.syncRouteVideoAndPage()
        this.resetVideoState()

        this.firstLoad = true
        if (!keepPlayback) {
          this.autoReloadAttempted = false
          this.autoplayOnReload = null
          this.videoPlayerLoaded = false
          this.activeFormat = this.defaultVideoFormat
          this.checkIfTimestamp()
        }
        this.checkIfPlaylist()
        this.setViewingModeOnRouteChange()

        await this.getVideoInformationBilibili(prefetchedInfo)
      } finally {
        this.isReloadingView = false
        if (this.pendingReload) {
          this.pendingReload = false
          await this.reloadView()
        }
      }
    },

    resetVideoState: function () {
      this.clearDeferredSecondaryTimer()
      this.isLoading = true
      this.isFamilyFriendly = true
      this.thumbnail = ''
      this.videoAid = null
      this.videoCid = null
      this.videoTitle = ''
      this.videoDescription = ''
      this.videoDescriptionHtml = ''
      this.videoTags = []
      this.license = ''
      this.videoViewCount = 0
      this.videoLikeCount = 0
      this.videoCoinCount = null
      this.videoFavoriteCount = null
      this.videoDanmakuCount = null
      this.videoLengthSeconds = 0
      this.videoChapters = []
      this.videoCurrentChapterIndex = 0
      this.videoChaptersKind = 'chapters'
      this.channelName = ''
      this.channelThumbnail = ''
      this.channelId = ''
      this.channelSubscriptionCountText = ''
      this.videoPublished = 0
      this.videoStoryboardSrc = ''
      this.manifestSrc = null
      this.manifestMimeType = MANIFEST_TYPE_DASH
      this.audioScanStream = null
      this.videoSponsorLabel = null
      this.legacyFormats = []
      this.captions = []
      this.danmakuItems = Object.freeze([])
      this.danmakuTotalSegments = 1
      this.danmakuLoadedSegments = new Set()
      this.danmakuLoadingSegments = new Set()
      this.recommendedVideos = []
      this.virtualPlaylist = null
      this.errorMessage = null
      this.thumbnailOnly = false
      this.customErrorIcon = null
      this.streamingDataExpiryDate = null
      this.attemptedFormats = new Set()
      this.updateTitle()
    },

    onMountedDependOnLocalStateLoading() {
      if (this.onMountedRun) { return }
      if (this.isUserPlaylistRequested && !this.userPlaylistsReady) { return }

      this.onMountedRun = true

      this.checkIfPlaylist()
      this.setViewingModeOnFirstLoad()

      this.getVideoInformationBilibili()

      document.removeEventListener('keydown', this.resetAutoplayInterruptionTimeout)
      document.removeEventListener('click', this.resetAutoplayInterruptionTimeout)
      document.addEventListener('keydown', this.resetAutoplayInterruptionTimeout)
      document.addEventListener('click', this.resetAutoplayInterruptionTimeout)

      window.addEventListener('beforeunload', this.handleWatchProgressAutoSave)
      this.resetAutoplayInterruptionTimeout()
    },

    setViewingModeOnFirstLoad: function () {
      switch (this.defaultViewingMode) {
        case 'theatre':
          this.useTheatreMode = this.theatrePossible
          break
        case 'fullscreen':
        case 'fullscreen_always_on':
          this.startNextVideoInFullscreen = true
          break
        case 'fullwindow':
        case 'fullwindow_always_on':
          this.startNextVideoInFullwindow = true
          break
        case 'pip':
          this.startNextVideoInPip = true
          break
      }
    },

    setViewingModeOnRouteChange: function () {
      switch (this.defaultViewingMode) {
        case 'fullscreen_always_on':
          this.startNextVideoInFullscreen = true
          break
        case 'fullwindow_always_on':
          this.startNextVideoInFullwindow = true
          break
      }
    },

    changeTimestamp: function (timestamp) {
      const player = this.$refs.player

      if (!this.isLoading && player?.hasLoaded) {
        player.setCurrentTime(timestamp)
      }
    },

    /**
     * @param {{ videoId: string, page: number, promise: Promise<object> } | null} prefetchedInfo
     */
    getVideoInformationBilibili: async function (prefetchedInfo = null) {
      const generation = ++this.loadGeneration

      if (this.firstLoad) {
        this.isLoading = true
      }

      try {
        const usePrefetched = prefetchedInfo &&
          prefetchedInfo.videoId === this.videoId &&
          prefetchedInfo.page === this.currentPage
        const videoInfo = usePrefetched
          ? await prefetchedInfo.promise
          : await getBilibiliVideoInfo(this.videoId, this.currentPage)
        if (generation !== this.loadGeneration) { return }

        this.videoId = videoInfo.videoId || this.videoId
        this.videoAid = videoInfo.aid ?? null
        this.videoCid = videoInfo.cid ?? null
        this.audioScanStream = videoInfo.audioScanStream ?? null
        this.currentPage = videoInfo.page || this.currentPage

        this.videoTitle = videoInfo.title || ''
        this.videoDescription = videoInfo.description || ''
        this.videoDescriptionHtml = ''
        this.thumbnail = videoInfo.thumbnail || thumbnailPlaceholder
        this.videoLengthSeconds = videoInfo.lengthSeconds || 0
        this.videoViewCount = videoInfo.viewCount ?? 0

        if (this.hideVideoLikesAndDislikes) {
          this.videoLikeCount = null
          this.videoCoinCount = null
          this.videoFavoriteCount = null
        } else {
          this.videoLikeCount = videoInfo.likeCount ?? 0
          this.videoCoinCount = videoInfo.coinCount ?? null
          this.videoFavoriteCount = videoInfo.favoriteCount ?? null
        }

        this.videoDanmakuCount = videoInfo.danmakuCount ?? null

        const rawPublished = Number(videoInfo.published || 0)
        this.videoPublished = rawPublished > 0 && rawPublished < 1e12 ? rawPublished * 1000 : rawPublished

        this.channelId = String(videoInfo.authorId ?? '')
        this.channelName = videoInfo.author ?? ''
        this.channelThumbnail = videoInfo.authorThumbnail ?? ''
        this.channelSubscriptionCountText = ''

        this.isFamilyFriendly = true

        this.updateSubscriptionDetails({
          channelThumbnailUrl: this.channelThumbnail.length === 0 ? null : this.channelThumbnail,
          channelName: this.channelName,
          channelId: this.channelId,
        })

        // Extract description chapters synchronously as initial fallback
        if (!this.hideChapters) {
          const descChapters = this.extractChaptersFromDescription(this.videoDescription)
          if (descChapters.length > 0) {
            this.addChaptersEndSeconds(descChapters, this.videoLengthSeconds)
            descChapters.forEach(Object.freeze)
            this.videoChapters = descChapters
          }
        }

        // Virtual playlist for Multi-P (pages) or ugc_season collections
        this.setupVirtualPlaylist(videoInfo)

        // Map progressive durl fallback streams if available
        const activePageMeta = Array.isArray(videoInfo.pages)
          ? videoInfo.pages.find((p) => Number(p.page) === Number(this.currentPage))
          : null

        if (Array.isArray(videoInfo.durl) && videoInfo.durl.length > 0) {
          const pageWidth = activePageMeta?.width || 1280
          const pageHeight = activePageMeta?.height || 720
          const qualityLabel = videoInfo.acceptDescription?.[0] || `${pageHeight}p`

          this.legacyFormats = videoInfo.durl.map((entry, idx) => ({
            itag: `durl_${entry.order ?? idx + 1}`,
            url: entry.url,
            mimeType: 'video/mp4',
            qualityLabel,
            width: pageWidth,
            height: pageHeight,
            fps: 30,
            bitrate: entry.size && entry.lengthSeconds
              ? Math.round((entry.size * 8) / entry.lengthSeconds)
              : 1_500_000,
          }))
        } else {
          this.legacyFormats = []
        }

        // Primary DASH manifest generation
        const hasDashStreams = Boolean(
          videoInfo.dash &&
          ((Array.isArray(videoInfo.dash.video) && videoInfo.dash.video.length > 0) ||
            (Array.isArray(videoInfo.dash.audio) && videoInfo.dash.audio.length > 0))
        )

        if (hasDashStreams) {
          const dashManifest = generateBilibiliDashManifest(videoInfo.dash, this.videoLengthSeconds)
          this.manifestSrc = dashManifest.manifestUri
          this.manifestMimeType = MANIFEST_TYPE_DASH
          this.streamingDataExpiryDate = dashManifest.expiryDate ??
            this.extractExpiryDateFromStreamingUrl(
              videoInfo.dash.video?.[0]?.baseUrl ||
              videoInfo.dash.video?.[0]?.base_url ||
              videoInfo.dash.audio?.[0]?.baseUrl ||
              videoInfo.dash.audio?.[0]?.base_url
            )

          if (this.activeFormat === 'legacy' && this.legacyFormats.length === 0) {
            this.activeFormat = 'dash'
          }
        } else if (this.legacyFormats.length > 0) {
          this.manifestSrc = null
          this.activeFormat = 'legacy'
          this.streamingDataExpiryDate = this.extractExpiryDateFromStreamingUrl(this.legacyFormats[0].url)
        } else if (videoInfo.isPaid) {
          this.errorMessage = this.t('Video.MembersOnly')
          this.customErrorIcon = ['fas', 'money-check-dollar']
        } else {
          this.errorMessage = this.t('This video is unavailable because of missing formats. This can happen due to country unavailability.')
        }

        this.danmakuTotalSegments = Math.max(
          1,
          Math.ceil((this.videoLengthSeconds || DANMAKU_SEGMENT_SECONDS) / DANMAKU_SEGMENT_SECONDS)
        )

        // Kick off non-blocking parallel fetches (failures never block playback)
        this.fetchSecondaryBilibiliData(generation, this.videoId, this.videoAid, this.videoCid)

        this.updateTitle()
        this.isLoading = false
        this.firstLoad = false
      } catch (err) {
        if (generation !== this.loadGeneration) { return }
        console.error(err)

        const errorLabel = this.t('Video.Bilibili Error')
        showToast(`${errorLabel}: ${err}`, 10000, () => {
          copyToClipboard(String(err))
        })

        if (!this.thumbnail) {
          this.thumbnail = thumbnailPlaceholder
        }
        this.errorMessage = err.message || String(err)
        this.isLoading = false
        this.updateTitle()
      }
    },

    setupVirtualPlaylist: function (videoInfo) {
      if (this.hasExplicitRoutePlaylist) {
        this.virtualPlaylist = null
        return
      }

      if (Array.isArray(videoInfo.pages) && videoInfo.pages.length > 1) {
        const videoThumbnails = this.thumbnail
          ? [{ url: this.thumbnail, quality: 'high' }]
          : []

        this.virtualPlaylist = {
          type: 'bili_pages',
          id: '',
          title: `${this.t('Video.Parts')} - ${videoInfo.title || ''}`,
          channelName: this.channelName,
          channelId: this.channelId,
          items: videoInfo.pages.map((p) => ({
            type: 'video',
            videoId: this.videoId,
            page: Number(p.page),
            playlistItemId: `p_${p.page}`,
            title: `P${p.page} ${p.part || ''}`.trim(),
            lengthSeconds: Number(p.duration || 0),
            author: this.channelName,
            authorId: this.channelId,
            videoThumbnails,
            published: this.videoPublished,
            viewCount: this.videoViewCount,
            isLive: false,
            isUpcoming: false,
          }))
        }
        this.watchingPlaylist = true
        this.playlistType = 'bili_pages'
      } else if (Array.isArray(videoInfo.ugcSeason?.episodes) && videoInfo.ugcSeason.episodes.length > 1) {
        const season = videoInfo.ugcSeason
        const seasonMid = String(season.mid || this.channelId)
        this.virtualPlaylist = {
          type: 'bili_season',
          id: `season:${seasonMid}:${season.id}`,
          title: season.title || this.t('Video.Collection'),
          channelName: this.channelName,
          channelId: seasonMid,
          items: season.episodes
        }
        this.watchingPlaylist = true
        this.playlistType = 'bili_season'
      } else {
        this.virtualPlaylist = null
      }

      if (this.defaultViewingMode === 'theatre' && this.firstLoad && this.theatrePossible) {
        this.useTheatreMode = true
      }
    },

    /**
     * @param {number} generation
     * @param {string} bvid
     * @param {number | null} aid
     * @param {number | null} cid
     */
    fetchSecondaryBilibiliData: function (generation, bvid, aid, cid) {
      this.clearDeferredSecondaryTimer()

      // Immediate: Chapters (view_points) + VTT captions
      if (aid && cid) {
        getBilibiliPlayerV2(aid, cid)
          .then((playerV2) => {
            if (generation !== this.loadGeneration || !playerV2) { return }

            if (!this.hideChapters && Array.isArray(playerV2.chapters) && playerV2.chapters.length > 0) {
              const normalizedChapters = playerV2.chapters.map((chapter) => ({
                title: chapter.title,
                timestamp: typeof chapter.timestamp === 'string' && chapter.timestamp.length > 0
                  ? chapter.timestamp
                  : formatDurationAsTimestamp(chapter.startSeconds || 0),
                startSeconds: Number(chapter.startSeconds || 0),
                endSeconds: Number(chapter.endSeconds || 0),
                thumbnail: chapter.thumbnail || ''
              }))

              const needsEndSeconds = normalizedChapters.some((ch) => !ch.endSeconds || ch.endSeconds <= ch.startSeconds)
              if (needsEndSeconds && this.videoLengthSeconds > 0) {
                this.addChaptersEndSeconds(normalizedChapters, this.videoLengthSeconds)
              }

              normalizedChapters.forEach(Object.freeze)
              this.videoChapters = normalizedChapters
              this.videoChaptersKind = 'chapters'
            }

            if (Array.isArray(playerV2.captions) && playerV2.captions.length > 0) {
              this.captions = sortCaptions(playerV2.captions.slice())
            }
          })
          .catch((err) => {
            console.warn('Failed to fetch Bilibili player v2 metadata:', err)
          })
      }

      // Immediate: Initial Danmaku segment 1
      if (aid && cid && (this.$store.getters.getDanmakuEnabled || this.$store.getters.getUseDanmakuFlashDrop)) {
        this.loadDanmakuSegment(generation, aid, cid, 1)
      }

      // Immediate (non-blocking): Full-video SponsorBlock / BiliFlashDrop label
      if (
        this.$store.getters.getUseSponsorBlock &&
        this.$store.getters.getSponsorBlockVideoLabelMode !== 'disabled' &&
        bvid
      ) {
        fetchBsbVideoLabel(bvid, {
          baseUrl: this.$store.getters.getSponsorBlockUrl || undefined,
          cid,
        })
          .then((label) => {
            if (generation !== this.loadGeneration) { return }
            this.videoSponsorLabel = label || null
          })
          .catch((err) => {
            console.warn('Failed to fetch BSB video label:', err)
          })
      }

      // Deferred until player loaded (or 350ms max) so secondary feeds & storyboard
      // never compete with initial sidx + Segment 0 bandwidth.
      const runDeferredSecondary = () => {
        this.clearDeferredSecondaryTimer()
        if (generation !== this.loadGeneration) { return }

        // 1. Related videos
        getBilibiliRelated(bvid)
          .then((related) => {
            if (generation !== this.loadGeneration) { return }
            const seen = new Set()
            const deduped = []
            for (const item of related || []) {
              if (!item?.videoId || seen.has(item.videoId)) { continue }
              seen.add(item.videoId)
              deduped.push(item)
            }
            this.recommendedVideos = deduped.sort(this.sortWatchedVideosLast)
          })
          .catch((err) => {
            console.warn('Failed to fetch Bilibili related videos:', err)
          })

        // 2. Tags
        getBilibiliTags(bvid)
          .then((tags) => {
            if (generation !== this.loadGeneration) { return }
            this.videoTags = Array.isArray(tags) ? tags : []
          })
          .catch((err) => {
            console.warn('Failed to fetch Bilibili tags:', err)
          })

        // 3. Storyboard VTT
        getBilibiliStoryboardVtt(bvid)
          .then((storyboardVtt) => {
            if (generation !== this.loadGeneration) { return }
            if (storyboardVtt) {
              this.videoStoryboardSrc = storyboardVtt
            }
          })
          .catch((err) => {
            console.warn('Failed to fetch Bilibili storyboard:', err)
          })
      }

      this.deferredSecondaryCallback = runDeferredSecondary
      this.deferredSecondaryTimer = setTimeout(runDeferredSecondary, 350)
    },

    /**
     * @param {number} segmentIndex
     */
    handleRequestDanmakuSegment: function (segmentIndex) {
      if (!this.videoAid || !this.videoCid) { return }
      this.loadDanmakuSegment(this.loadGeneration, this.videoAid, this.videoCid, segmentIndex)
    },

    /**
     * @param {number} generation
     * @param {number} aid
     * @param {number} cid
     * @param {number} segmentIndex
     */
    loadDanmakuSegment: async function (generation, aid, cid, segmentIndex) {
      if (segmentIndex < 1 || segmentIndex > this.danmakuTotalSegments) { return }
      if (this.danmakuLoadedSegments.has(segmentIndex) || this.danmakuLoadingSegments.has(segmentIndex)) { return }

      this.danmakuLoadingSegments.add(segmentIndex)

      try {
        const result = await getBilibiliDanmakuSegment(aid, cid, segmentIndex)
        if (generation !== this.loadGeneration) { return }

        const incoming = Array.isArray(result?.elems) ? result.elems : []
        if (incoming.length > 0) {
          const existingIds = new Set(this.danmakuItems.map((item) => item.id || item.idStr).filter(Boolean))
          const merged = this.danmakuItems.slice()
          let isSorted = true
          let prevProgress = merged.length > 0 ? (merged[merged.length - 1].progress ?? 0) : -Infinity

          for (const elem of incoming) {
            const elemId = elem.id || elem.idStr
            if (!elemId || !existingIds.has(elemId)) {
              if (elemId) { existingIds.add(elemId) }
              const frozenElem = Object.isFrozen(elem) ? elem : Object.freeze(elem)
              const progress = frozenElem.progress ?? 0
              if (progress < prevProgress) {
                isSorted = false
              }
              prevProgress = progress
              merged.push(frozenElem)
            }
          }
          if (!isSorted) {
            merged.sort((a, b) => (a.progress ?? 0) - (b.progress ?? 0))
          }
          this.danmakuItems = Object.freeze(merged)
        }

        const updatedLoaded = new Set(this.danmakuLoadedSegments)
        updatedLoaded.add(segmentIndex)
        this.danmakuLoadedSegments = updatedLoaded
      } catch (err) {
        console.warn(`Failed to fetch Bilibili danmaku segment ${segmentIndex}:`, err)
      } finally {
        this.danmakuLoadingSegments.delete(segmentIndex)
      }
    },

    /**
     * @param {string | null | undefined} url
     * @returns {Date | null}
     */
    extractExpiryDateFromStreamingUrl: function (url) {
      if (!url) { return null }
      try {
        const parsed = new URL(url)
        const expiryParam = parsed.searchParams.get('deadline') || parsed.searchParams.get('expire')
        if (!expiryParam) { return null }
        const ts = parseInt(expiryParam, 10)
        return Number.isNaN(ts) ? null : new Date(ts * 1000)
      } catch {
        return null
      }
    },

    /**
     * @param {string?} description
     */
    extractChaptersFromDescription: function (description) {
      if (description == null) { return [] }

      /** @type {{title: string, timestamp: string, startSeconds: number, endSeconds: number}[]} */
      const chapters = []

      const chapterMatches = description.matchAll(/^(?<timestamp>((?<hours>\d+):)?(?<minutes>\d+):(?<seconds>\d+))(\s*[–—-]\s*(?:\d+:){1,2}\d+)?\s+([–—•-]\s*)?(?<title>.+)$/gm)

      for (const { groups } of chapterMatches) {
        let start = 60 * Number(groups.minutes) + Number(groups.seconds)

        if (groups.hours) {
          start += 3600 * Number(groups.hours)
        }

        if (chapters.length > 0 && chapters[chapters.length - 1].startSeconds === start) {
          chapters.pop()
        }

        chapters.push({
          title: groups.title.trim(),
          timestamp: groups.timestamp,
          startSeconds: start,
          endSeconds: 0
        })
      }

      return chapters
    },

    addChaptersEndSeconds: function (chapters, videoLengthSeconds) {
      for (let i = 0; i < chapters.length - 1; i++) {
        chapters[i].endSeconds = chapters[i + 1].startSeconds
      }
      chapters.at(-1).endSeconds = videoLengthSeconds
    },

    /**
     * @param {number} currentSeconds
     */
    updateCurrentChapter: function (currentSeconds) {
      const chapters = this.videoChapters

      if (this.hideChapters || chapters.length === 0) {
        return
      }

      const currentChapter = chapters[this.videoCurrentChapterIndex]
      if (!currentChapter) {
        this.videoCurrentChapterIndex = 0
        return
      }

      const currentChapterStart = currentChapter.startSeconds

      if (currentSeconds !== currentChapterStart) {
        let i = currentSeconds < currentChapterStart ? 0 : this.videoCurrentChapterIndex

        for (; i < chapters.length; i++) {
          if (currentSeconds < chapters[i].endSeconds) {
            this.videoCurrentChapterIndex = i
            break
          }
        }
      }
    },

    addToHistory: function (watchProgress) {
      const videoData = {
        videoId: this.videoId,
        title: this.videoTitle,
        author: this.channelName,
        authorId: this.channelId,
        published: this.videoPublished,
        description: this.videoDescription,
        viewCount: this.videoViewCount,
        lengthSeconds: this.videoLengthSeconds,
        videoThumbnails: this.thumbnail ? [{ url: this.thumbnail, quality: 'high' }] : [],
        watchProgress: watchProgress,
        timeWatched: Date.now(),
        isLive: false,
        type: 'video',
      }

      this.updateHistory(videoData)
    },

    handleWatchProgressManualSave() {
      this._saveWatchProgress()
      showToast(this.t('Video.Watched Progress Saved'))
    },
    handleWatchProgressAutoSave() {
      if (!this.rememberHistory || !this.autosaveWatchedProgress) { return }
      this._saveWatchProgress()
    },
    handleWatchProgressAutoSaveWhenProgressEnabled() {
      if (!this.rememberHistory || !this.watchedProgressSavingEnabled) { return }
      this._saveWatchProgress()
    },
    _saveWatchProgress() {
      if (!this.canSaveWatchProgress) { return }
      if (!this.$refs.player?.hasLoaded) { return }

      const currentTime = this.getWatchedProgress()
      const payload = {
        videoId: this.videoId,
        watchProgress: currentTime
      }
      this.updateWatchProgress(payload)
    },

    handlePlaylistPersisting: function () {
      if (!(this.rememberHistory && this.saveVideoHistoryWithLastViewedPlaylist)) { return }
      if (!this.hasExplicitRoutePlaylist) { return }

      this.updateLastViewedPlaylist({
        videoId: this.videoId,
        lastViewedPlaylistId: this.playlistId,
        lastViewedPlaylistType: this.playlistType,
        lastViewedPlaylistItemId: this.playlistItemId,
      })
    },

    /**
     * @param {{ videoId: string }} a
     * @param {{ videoId: string }} b
     */
    sortWatchedVideosLast: function (a, b) {
      const aWasWatched = this.isRecommendedVideoWatched(a.videoId)
      const bWasWatched = this.isRecommendedVideoWatched(b.videoId)

      if (aWasWatched && !bWasWatched) {
        return 1
      } else if (!aWasWatched && bWasWatched) {
        return -1
      } else {
        return 0
      }
    },

    isRecommendedVideoWatched: function (videoId) {
      return Object.hasOwn(this.$store.getters.getHistoryCacheById, videoId)
    },

    handleVideoLoaded: function () {
      this.oneTimeTimestamp = null

      if (this.deferredSecondaryCallback) {
        this.deferredSecondaryCallback()
      }

      if (!this.videoPlayerLoaded) {
        this.videoPlayerLoaded = true

        if (this.rememberHistory) {
          if (this.timestamp) {
            this.addToHistory(this.timestamp)
          } else if (this.historyEntryExists && this.currentPage === 1) {
            this.addToHistory(this.historyEntry.watchProgress)
          } else {
            this.addToHistory(0)
          }

          this.handlePlaylistPersisting()
        }

        this.updateLocalPlaylistLastPlayedAtSometimes()
      }
    },

    checkIfPlaylist: function () {
      if (this.$route.query == null) {
        this.watchingPlaylist = false
        this.hasExplicitRoutePlaylist = false
        this.playlistId = ''
        this.playlistType = ''
        this.playlistItemId = null
        return
      }

      this.playlistId = this.$route.query.playlistId || ''
      this.playlistItemId = this.$route.query.playlistItemId || null

      if (this.playlistId.length === 0) {
        this.playlistType = ''
        this.playlistItemId = null
        this.watchingPlaylist = false
        this.hasExplicitRoutePlaylist = false
        return
      }

      if (this.selectedUserPlaylist != null) {
        if (!this.selectedUserPlaylist.videos.some((video) => video.videoId === this.videoId)) {
          this.playlistId = ''
          this.playlistType = ''
          this.playlistItemId = null
          this.watchingPlaylist = false
          this.hasExplicitRoutePlaylist = false
          return
        }

        this.playlistType = 'user'
        this.watchingPlaylist = true
        this.hasExplicitRoutePlaylist = true
        return
      }

      this.playlistType = this.$route.query.playlistType || ''
      if (this.playlistType !== 'user') {
        this.playlistItemId = null
        this.watchingPlaylist = true
        this.hasExplicitRoutePlaylist = true
        return
      }

      if (this.selectedUserPlaylist == null) {
        this.playlistId = ''
        this.playlistType = ''
        this.playlistItemId = null
      }
      this.watchingPlaylist = this.selectedUserPlaylist != null
      this.hasExplicitRoutePlaylist = this.watchingPlaylist
    },

    checkIfTimestamp: function () {
      const oneTimeTimestamp = parseInt(this.$route.query.oneTimeTimestamp)
      this.oneTimeTimestamp = isNaN(oneTimeTimestamp) || oneTimeTimestamp < 0 ? null : oneTimeTimestamp

      const timestamp = parseInt(this.$route.query.timestamp)
      this.timestamp = isNaN(timestamp) || timestamp < 0 ? null : timestamp
    },

    handleFormatChange: function (format) {
      switch (format) {
        case 'dash':
          this.enableDashFormat()
          break
        case 'legacy':
          this.enableLegacyFormat()
          break
        case 'audio':
          this.enableAudioFormat()
          break
      }
    },

    enableDashFormat: function () {
      if (this.activeFormat === 'dash') {
        return
      }

      if (this.manifestSrc === null) {
        showToast(this.t('Change Format.Dash formats are not available for this video'))
        return
      }

      this.activeFormat = 'dash'
    },

    enableLegacyFormat: function () {
      if (this.activeFormat === 'legacy') {
        return
      }

      if (this.legacyFormats.length === 0) {
        showToast(this.t('Change Format.Legacy formats are not available for this video'))
        return
      }

      this.activeFormat = 'legacy'
    },

    enableAudioFormat: function () {
      if (this.activeFormat === 'audio') {
        return
      }

      if (this.manifestSrc === null) {
        showToast(this.t('Change Format.Audio formats are not available for this video'))
        return
      }

      this.activeFormat = 'audio'
    },

    handleVideoEnded: function () {
      this.handleWatchProgressAutoSaveWhenProgressEnabled()
      if (!this.autoplayEnabled) {
        return
      }

      if (this.blockVideoAutoplay) {
        showToast(
          this.t(
            'Autoplay Interruption Timer',
            this.defaultAutoplayInterruptionIntervalHours,
            {
              autoplayInterruptionIntervalHours: this.defaultAutoplayInterruptionIntervalHours
            }
          ),
          3_600_000
        )
        this.resetAutoplayInterruptionTimeout()
        return
      }

      if (this.watchingPlaylist && this.$refs.watchVideoPlaylist?.shouldStopDueToPlaylistEnd) {
        this.$refs.watchVideoPlaylist.playNextVideo()
        return
      }

      let nextVideoId = null
      if (!this.watchingPlaylist) {
        nextVideoId = this.nextRecommendedVideo?.videoId
        if (!nextVideoId) {
          return
        }
      }

      const nextVideoInterval = this.defaultInterval
      this.playNextTimeout = setTimeout(() => {
        const player = this.$refs.player

        if (player?.isPaused()) {
          if (this.watchingPlaylist) {
            this.$refs.watchVideoPlaylist?.playNextVideo()
          } else {
            this.$router.push({
              path: `/watch/${nextVideoId}`
            })
            showToast(this.t('Playing Next Video'))
          }
        }
        this.playNextTimeout = null
      }, nextVideoInterval * 1000)

      if (nextVideoInterval > 0) {
        showToast(
          ({ remainingMs }) => {
            const countDownTimeLeftInSecond = remainingMs / 1000
            return this.t('Playing Next Video Interval', { nextVideoInterval: countDownTimeLeftInSecond }, countDownTimeLeftInSecond)
          },
          nextVideoInterval * 1000,
          this.abortAutoplayCountdown,
        )
      }
    },

    handleSkipToNext: function () {
      if (this.watchingPlaylist) {
        this.$refs.watchVideoPlaylist?.playNextVideo()
      } else if (!this.hideRecommendedVideos && this.nextRecommendedVideo) {
        this.$router.push({
          path: `/watch/${this.nextRecommendedVideo.videoId}`
        })
        showToast(this.t('Playing Next Video'))
      }
    },

    handleSkipToPrev: function () {
      this.$refs.watchVideoPlaylist?.playPreviousVideo()
    },

    abortAutoplayCountdown: function (hideToast = false) {
      clearTimeout(this.playNextTimeout)
      clearInterval(this.playNextCountDownIntervalId)
      this.playNextTimeout = null

      if (!hideToast) {
        showToast(this.t('Canceled next video autoplay'))
      }
    },

    handleRouteChange: function () {
      this.abortAutoplayCountdown(true)
      this.handleWatchProgressAutoSave()
    },

    /**
     * @param {import('shaka-player/dist/shaka-player.ui').default.util.Error} error
     */
    handlePlayerError: function (error) {
      if (this.isReloadingView || this.isLoading) { return }

      const { Code } = shaka.util.Error
      const expired = this.streamingDataExpiryDate && new Date() > this.streamingDataExpiryDate
      const forbidden = error.code === Code.BAD_HTTP_STATUS && error.data[1] === 403
      const expiredLegacy = error.code === Code.VIDEO_ERROR && this.activeFormat === 'legacy' && expired

      // A new manifest can load successfully before its first segment fails.
      // Only navigation resets the retry budget, never the player's loaded event.
      if (forbidden || expiredLegacy) {
        if (!this.autoReloadAttempted) {
          this.autoReloadAttempted = true
          return this.reloadCurrentVideo()
        }

        this.captureReloadState()
        this.handleWatchProgressAutoSaveWhenProgressEnabled()
        if (expired) {
          const code = forbidden ? 'BAD_HTTP_STATUS: 403' : 'VIDEO_ERROR'
          this.errorMessage = `[${code}] Stream session expired. Press F5 to reload this video.`
          this.customErrorIcon = ['fas', 'clock']
        } else {
          this.errorMessage = '[BAD_HTTP_STATUS: 403] Access denied by Bilibili CDN. Press F5 to reload this video.'
        }
        return
      }

      if (error.code === Code.HTTP_ERROR) {
        if (error.data[1]?.message === 'Failed to fetch' && !navigator.onLine) {
          return
        }
      } else if (error.code === Code.BAD_HTTP_STATUS && error.data[1] === 429) {
        this.captureReloadState()
        this.handleWatchProgressAutoSaveWhenProgressEnabled()
        this.errorMessage = '[BAD_HTTP_STATUS: 429] Ratelimited'
        return
      }

      this.handleActiveFormatUnavailable()
    },

    handleActiveFormatUnavailable: function () {
      this.attemptedFormats.add(this.activeFormat)

      const fallbackOrder = {
        dash: ['legacy', 'audio'],
        legacy: ['audio', 'dash'],
        audio: ['dash', 'legacy'],
      }[this.activeFormat] || []

      for (const nextFormat of fallbackOrder) {
        if (this.attemptedFormats.has(nextFormat)) { continue }

        if (nextFormat === 'legacy' && this.legacyFormats.length > 0) {
          console.error(`Unable to play ${this.activeFormat} formats. Reverting to legacy formats...`)
          this.enableLegacyFormat()
          return
        }
        if (nextFormat === 'audio' && this.manifestSrc) {
          console.error(`Unable to play ${this.activeFormat} formats. Reverting to audio formats...`)
          this.enableAudioFormat()
          return
        }
        if (nextFormat === 'dash' && this.manifestSrc) {
          console.error(`Unable to play ${this.activeFormat} formats. Reverting to DASH formats...`)
          this.enableDashFormat()
          return
        }
      }

      console.error('All playback formats failed for this video.')
      this.errorMessage = this.t('Video.Bilibili Error')
    },

    pausePlayer: function () {
      const player = this.$refs.player

      if (player && !player.isPaused()) {
        player.pause()
      }
    },

    getWatchedProgress: function () {
      const player = this.$refs.player

      if (!this.isLoading && player?.hasLoaded) {
        return player.getCurrentTime()
      }

      return 0
    },

    getTimestamp: function () {
      return Math.floor(this.getWatchedProgress())
    },

    getPlaylistState: function () {
      return this.$refs.watchVideoPlaylist?.getState() ??
        { index: -1, reverse: false, shuffle: false, loop: false }
    },

    updateTitle: function () {
      this.setAppTitle(this.videoTitle)
    },

    isHiddenVideo: function (forbiddenTitles, channelsHiddenIdSet, video) {
      return channelsHiddenIdSet.has(video.authorId) ||
        channelsHiddenIdSet.has(video.author) ||
        forbiddenTitles.some((text) => video.title?.toLowerCase().includes(text)) ||
        forbiddenTitles.some((text) => video.author?.toLowerCase().includes(text))
    },

    toggleAutoplay: function () {
      if (this.autoplayEnabled && this.playNextTimeout) {
        this.abortAutoplayCountdown()
      }

      if (this.watchingPlaylist) {
        this.autoplayNextPlaylistVideo = !this.autoplayEnabled
      } else {
        this.autoplayNextRecommendedVideo = !this.autoplayEnabled
      }
    },

    updateLocalPlaylistLastPlayedAtSometimes() {
      if (this.selectedUserPlaylist == null) { return }

      const playlist = this.selectedUserPlaylist
      this.updatePlaylistLastPlayedAt({ _id: playlist._id })
    },

    resetAutoplayInterruptionTimeout() {
      clearTimeout(this.autoplayInterruptionTimeout)
      this.autoplayInterruptionTimeout = setTimeout(() => { this.blockVideoAutoplay = true }, this.defaultAutoplayInterruptionIntervalHours * 3_600_000)
      this.blockVideoAutoplay = false
    },

    updatePlaybackRate(newRate) {
      this.currentPlaybackRate = newRate
    },

    destroyPlayer: async function () {
      const uiState = await this.$refs.player.destroyPlayer()
      this.startNextVideoInFullscreen = uiState.startNextVideoInFullscreen
      this.startNextVideoInFullwindow = uiState.startNextVideoInFullwindow
      this.startNextVideoInPip = uiState.startNextVideoInPip
    },

    captureReloadState() {
      // The error panel unmounts the player. Keep the last position for F5
      // even when watch history is disabled or a replacement stream fails.
      const player = this.$refs.player
      if (player?.hasLoaded) {
        const time = player.getCurrentTime()
        if (Number.isFinite(time) && time >= 0) {
          this.oneTimeTimestamp = time
        }
        this.autoplayOnReload = !player.isPaused()
      }
    },

    reloadCurrentVideo() {
      if (this.isLoading || this.isReloadingView) { return }
      this.captureReloadState()
      return this.reloadView(true)
    },

    /** @param {KeyboardEvent} event */
    handleReloadShortcut(event) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        event.key.toLowerCase() !== KeyboardShortcuts.VIDEO_PLAYER.GENERAL.RELOAD_VIDEO) { return }

      event.preventDefault()
      if (!event.repeat) {
        return this.reloadCurrentVideo()
      }
    },

    ...mapActions([
      'updateHistory',
      'updateWatchProgress',
      'updateLastViewedPlaylist',
      'updatePlaylistLastPlayedAt',
      'updateSubscriptionDetails',
    ]),

    ...mapMutations([
      'setAppTitle'
    ])
  }
})
