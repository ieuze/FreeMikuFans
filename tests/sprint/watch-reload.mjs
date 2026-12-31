// Exercise the Watch view's real route, error and reload handlers without a DOM or a CDN.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SourceTextModule, SyntheticModule } from 'node:vm'
import { defineComponent } from 'vue'
import { mapActions, mapMutations } from 'vuex'
import { KeyboardShortcuts } from '../../src/constants.js'
import * as bilibili from '../../src/renderer/helpers/api/bilibili.js'

const Code = { BAD_HTTP_STATUS: 1001, VIDEO_ERROR: 3016, HTTP_ERROR: 1002 }
const forbidden = { code: Code.BAD_HTTP_STATUS, data: ['segment', 403] }
const videoId = 'BV1bY4y1v7Mb'

async function fixture(t) {
  const fetchVideo = t.mock.fn(async (videoId, page) => ({
    videoId,
    page,
    lengthSeconds: 180,
    dash: { video: [{ id: 32, baseUrl: 'https://example.org/stream?deadline=1' }] }
  }))
  const dependencies = {
    vue: { defineComponent },
    vuex: { mapActions, mapMutations },
    'vue-i18n': { useI18n: null },
    'shaka-player': { default: { util: { Error: { Code } } } },
    '../../../constants': { KeyboardShortcuts },
    '../../helpers/utils': { buildChaptersVttFile: null, copyToClipboard: null, formatDurationAsTimestamp: null, showToast: null },
    '../../helpers/api/bilibili': { ...bilibili, getBilibiliVideoInfo: fetchVideo },
    '../../helpers/player/utils': { sortCaptions: null },
    '../../helpers/sponsorblock': { fetchBsbVideoLabel: null },
  }
  const source = readFileSync(new URL('../../src/renderer/views/Watch/Watch.js', import.meta.url), 'utf8')
  const module = new SourceTextModule(source)
  await module.link(specifier => {
    const exports = dependencies[specifier] ?? { default: {} }
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value)
    })
  })
  await module.evaluate()
  const Watch = module.namespace.default
  const player = {
    hasLoaded: true,
    getCurrentTime: () => 42.75,
    isPaused: () => true,
    destroyPlayer: t.mock.fn(async () => ({}))
  }
  const view = {
    ...Watch.data(),
    ...Watch.methods,
    $route: { params: { id: videoId }, query: { p: '2', timestamp: '9' } },
    $refs: { player },
    isLoading: false,
    videoPlayerLoaded: true,
    videoLengthSeconds: 180,
    videoId,
    currentPage: 2,
    activeFormat: 'audio',
    defaultVideoFormat: 'dash',
    rememberHistory: false,
    watchedProgressSavingEnabled: false,
    updateSubscriptionDetails() {},
    updateTitle() {},
    fetchSecondaryBilibiliData() {},
  }
  view.checkIfTimestamp()
  return { view, player, fetchVideo, Watch, start: () => Watch.computed.startTimeSeconds.call(view) }
}

test('403 refreshes the current part once, even when a replacement manifest loads before failing', async t => {
  const { view, Watch, player, fetchVideo, start } = await fixture(t)
  const first = view.handlePlayerError(forbidden)
  await view.handlePlayerError(forbidden)
  await view.reloadCurrentVideo()
  await first
  assert.equal(player.destroyPlayer.mock.callCount(), 1)
  assert.deepEqual(fetchVideo.mock.calls[0].arguments, [videoId, 2])
  assert.equal(view.errorMessage, null)
  assert.equal(start(), 42.75)
  assert.equal(view.autoplayOnReload, false)
  assert.equal(view.activeFormat, 'audio')
  view.handleVideoLoaded()
  await view.handlePlayerError(forbidden)
  assert.match(view.errorMessage, /Stream session expired.*F5/)
  assert.equal(fetchVideo.mock.callCount(), 1)

  // The error panel has removed the player. F5 still has a resume position.
  view.$refs.player = null
  const event = { key: 'F5', preventDefault: t.mock.fn() }
  await view.handleReloadShortcut(event)
  assert.equal(event.preventDefault.mock.callCount(), 1)
  assert.equal(fetchVideo.mock.callCount(), 2)
  assert.equal(view.errorMessage, null)
  assert.equal(start(), 42.75)
  assert.deepEqual(view.$route.query, { p: '2', timestamp: '9' })

  view.$route.query.p = '3'
  await Watch.watch.$route.call(view)
  assert.equal(start(), 9)
  assert.equal(view.autoplayOnReload, null)
  await view.handlePlayerError(forbidden)
  assert.deepEqual(fetchVideo.mock.calls[3].arguments, [videoId, 3])
})

test('F5 suppresses page reload and held keys, respects modifiers and resumes playback at zero', async t => {
  const { view, player, fetchVideo, start } = await fixture(t)
  const event = { key: 'F5', preventDefault: t.mock.fn() }
  await view.handleReloadShortcut({ ...event, ctrlKey: true })
  await view.handleReloadShortcut({ ...event, key: 'F4' })
  await view.handleReloadShortcut({ ...event, repeat: true })
  assert.equal(event.preventDefault.mock.callCount(), 1)
  assert.equal(fetchVideo.mock.callCount(), 0)
  player.getCurrentTime = () => 0
  player.isPaused = () => false
  await view.handleReloadShortcut(event)
  assert.equal(fetchVideo.mock.callCount(), 1)
  assert.equal(start(), 0)
  assert.equal(view.autoplayOnReload, true)
})

test('navigation during auto reload discards the old part and its playback state', async t => {
  const { view, Watch, player, fetchVideo, start } = await fixture(t)
  player.destroyPlayer.mock.mockImplementation(async () => {
    view.$route.query = { p: '3' }
    await Watch.watch.$route.call(view)
    return {}
  })
  await view.handlePlayerError(forbidden)
  assert.equal(player.destroyPlayer.mock.callCount(), 1)
  assert.deepEqual(fetchVideo.mock.calls.map(call => call.arguments[1]), [2, 3])
  assert.equal(view.currentPage, 3)
  assert.equal(start(), null)
  assert.equal(view.autoplayOnReload, null)
  assert.equal(view.autoReloadAttempted, false)
})

test('only expired legacy media errors reload, 429 and unrelated errors retain existing handling', async t => {
  const { view, fetchVideo } = await fixture(t)
  view.activeFormat = 'legacy'
  view.handleActiveFormatUnavailable = t.mock.fn()
  await view.handlePlayerError({ code: Code.VIDEO_ERROR })
  assert.equal(view.handleActiveFormatUnavailable.mock.callCount(), 1)
  await view.handlePlayerError({ code: Code.BAD_HTTP_STATUS, data: ['segment', 429] })
  assert.match(view.errorMessage, /429/)
  assert.equal(fetchVideo.mock.callCount(), 0)
  view.streamingDataExpiryDate = new Date(0)
  await view.handlePlayerError({ code: Code.VIDEO_ERROR })
  assert.equal(fetchVideo.mock.callCount(), 1)
})
