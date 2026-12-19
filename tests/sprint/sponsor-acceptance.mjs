// Node 24. All network, model IPC and media events are local fixtures.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { computed, ref } from 'vue'
import { parse } from 'vue/compiler-sfc'
import { buildUploaderIntroSegment, extractFlashDropSegments } from '../../src/renderer/helpers/danmakuFlashDrop.js'
import { createBsbServerRouter, fetchBsbSegments, fetchBsbVideoLabel } from '../../src/renderer/helpers/sponsorblock.js'
import { createSponsorRulesController, mergeSegmentBuckets } from '../../src/renderer/helpers/sponsorRules.js'
import { fetchByteRangeWithFailover } from '../../src/renderer/helpers/sponsorskippernet/audioExtractor.js'
import { disposeSponsorSkipperWorker, scanVideoWithSponsorSkipperNet } from '../../src/renderer/helpers/sponsorskippernet/index.js'

const videoId = 'BV1bY4y1v7Mb'
const ad = { uuid: 'ad', startTime: 10, endTime: 40, category: 'sponsor', actionType: 'skip', skipMode: 'autoSkip' }
const mirrors = ['https://example.com/a.mp4', 'https://example.org/a.mp4']

test('BSB shares requests, retries a broken node, caches and filters by CID and category', async () => {
  const entries = [{
    videoID: videoId,
    cid: 123,
    segments: [
      { UUID: 'ad', category: 'sponsor', segment: [10, 40] },
      { UUID: 'other', category: 'intro', segment: [1, 3] },
      { UUID: 'other-cid', category: 'sponsor', cid: 456, segment: [20, 35] }
    ]
  }]
  let calls = 0
  const router = createBsbServerRouter({
    fetchImpl: async () => ++calls === 1 ? new Response('broken') : Response.json(entries)
  })
  const getAds = () => fetchBsbSegments(videoId, 123, { router, categories: ['sponsor'] })
  const [first, second] = await Promise.all([getAds(), getAds()])
  assert.deepEqual(first.map(seg => seg.uuid), ['ad'])
  assert.deepEqual(second, first)
  assert.deepEqual(await getAds(), first)
  assert.equal(calls, 2)
})

test('BSB total outage propagates once and leaves no rejected cleanup promise', async t => {
  t.mock.method(console, 'error', () => {})
  t.mock.method(console, 'warn', () => {})
  const router = createBsbServerRouter({ fetchImpl: async () => new Response('unavailable', { status: 500 }) })
  await assert.rejects(fetchBsbSegments(videoId, 123, { router }), /HTTP 500/)
  assert.equal(await fetchBsbVideoLabel(videoId, { router }), null)
  // node:test reports any unhandled rejection, including a discarded finally().
  await setImmediate()
})

test('reload discards expired mirrors and the first lookup attempts a refresh', async t => {
  const syncedAt = Date.now() - 120 * 86400000
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(String(url))
    return Response.json([])
  })
  mockGlobal(t, 'localStorage', {
    getItem: key => key === 'fmf_bsb_mirror_nodes_v1'
      ? JSON.stringify({ nodes: ['https://example.com'], syncedAt })
      : null
  })
  const reloaded = await import('../../src/renderer/helpers/sponsorblock.js?expired')
  assert.ok(!reloaded.getBsbRouterNodesStatus().activeNodes.includes('https://example.com'))
  await reloaded.fetchBsbSegments(videoId, 123)
  assert.ok(urls.some(url => url.includes('/mirror/nodes')))
  await reloaded.ensureBsbMirrors()
  const status = reloaded.getBsbRouterNodesStatus()
  assert.notEqual(status.syncedAt, syncedAt)
  assert.ok(!status.activeNodes.includes('https://example.com'))
})

test('default FlashDrop prompt, uploader intro, source priority and skip undo', () => {
  const intro = buildUploaderIntroSegment('946974', 90, [{ mid: 946974, seconds: 5 }])
  const flashDrop = extractFlashDropSegments([{ progress: 9000, content: '空降 0:32' }], { durationSec: 90 })
  assert.equal(intro.endTime, 5)
  assert.equal(flashDrop[0].skipMode, 'promptToSkip')
  assert.equal(flashDrop[0].endTime, 32)
  const segments = mergeSegmentBuckets({
    bsb: [ad],
    flashDrop,
    uploaderIntro: intro,
    sponsorSkipper: [{ startTime: 9, endTime: 42, category: 'sponsor' }]
  }, { durationSec: 90 })
  assert.deepEqual(segments.map(seg => seg.source), ['uploaderIntro', 'bsb'])
  const seeks = []
  const controller = createSponsorRulesController({ onSeek: time => seeks.push(time) })
  controller.setSegments(segments)
  for (const time of [0, 5, 9.8, 10]) controller.onTimeUpdate(time)
  controller.undo('ad')
  for (const time of [10, 10.1]) controller.onTimeUpdate(time)
  assert.deepEqual(seeks, [5, 40, 10])
})

test('75% SSN single-interval guard and normal short skips', () => {
  const sponsorSkipper = [{ ...ad, startTime: 0, endTime: 75 }]
  assert.equal(mergeSegmentBuckets({ sponsorSkipper }, { durationSec: 100 })[0].skipMode, 'promptToSkip')
  assert.equal(mergeSegmentBuckets({ sponsorSkipper }, { durationSec: 101 })[0].skipMode, 'autoSkip')
})

test('adjacent FlashDrop skips require separate consent if their combined span covers the video', () => {
  const flashDrop = extractFlashDropSegments([
    { progress: 0, content: '空降 0:50' },
    { progress: 50000, content: '空降 1:40' }
  ], { durationSec: 100, skipMode: 'autoSkip' })
  const seeks = []
  const controller = createSponsorRulesController({ onSeek: time => seeks.push(time) })
  controller.setSegments(mergeSegmentBuckets({ flashDrop }, { durationSec: 100 }))
  for (const time of [0.1, 0.3]) {
    assert.equal(controller.onTimeUpdate(time, { duration: 100 }).activePrompt?.endTime, 50)
  }
  assert.deepEqual(seeks, [])
  assert.equal(controller.acceptPrompt(), true)
  assert.equal(controller.onTimeUpdate(50, { duration: 100 }).activePrompt?.endTime, 100)
  assert.deepEqual(seeks, [50])
  controller.reset()
  controller.onTimeUpdate(0.1, { duration: 100 })
  assert.equal(controller.dismissPrompt(), true)
  assert.equal(controller.onTimeUpdate(0.2, { duration: 100 }).activePrompt, null)
  controller.onTimeUpdate(49.9, { duration: 100 })
  assert.equal(controller.onTimeUpdate(50, { duration: 100 }).activePrompt?.endTime, 100)
  assert.deepEqual(seeks, [50])
})

test('an adjacent FlashDrop on the next danmaku page cannot skip the rest of the video', () => {
  const opts = { durationSec: 720, skipMode: 'autoSkip' }
  const comments = [{ progress: 0, content: '空降 6:00' }, { progress: 360000, content: '空降 12:00' }]
  const seeks = []
  const controller = createSponsorRulesController({ onSeek: time => seeks.push(time) })
  const load = count => controller.setSegments(mergeSegmentBuckets({
    flashDrop: extractFlashDropSegments(comments.slice(0, count), opts)
  }, opts))
  const tick = time => controller.onTimeUpdate(time, { duration: 720 })
  load(1)
  tick(0.1)
  controller.onSeeking(360)
  tick(360)
  load(2)
  assert.equal(tick(360.25).activePrompt?.endTime, 720)
  assert.deepEqual(seeks, [360])
  assert.equal(controller.acceptPrompt(), true)
  assert.deepEqual(seeks, [360, 720])
  assert.equal(controller.undo(), true)
  tick(360)
  assert.deepEqual(seeks, [360, 720, 360])
})

test('a late third interval extends the guard through multiple automatic landings', () => {
  const seeks = []
  const controller = createSponsorRulesController({ onSeek: time => seeks.push(time) })
  for (let n = 0; n < 3; n++) {
    const segment = { ...ad, uuid: String(n), startTime: n * 25, endTime: (n + 1) * 25 }
    controller.setSegments(mergeSegmentBuckets(n ? { bsb: [segment] } : { sponsorSkipper: [segment] }))
    controller.onTimeUpdate(n * 25 + 0.1, { duration: 100 })
  }
  assert.deepEqual(seeks, [25, 50])
  assert.equal(controller.getState().activePrompt?.endTime, 75)
})

for (const action of ['seek', 'reset', 'leave', 'undo', 'confirm', 'unknown duration', 'short chain']) {
  test('a subsequent skip is independent after ' + action, () => {
    const seeks = []
    const controller = createSponsorRulesController({ onSeek: time => seeks.push(time) })
    controller.setConfig({ skipOnSeek: true })
    const duration = action === 'unknown duration' ? Infinity : 100
    const tick = time => controller.onTimeUpdate(time, { duration })
    const skipMode = action === 'confirm' ? 'promptToSkip' : 'autoSkip'
    controller.setSegments(mergeSegmentBuckets({
      flashDrop: [{ ...ad, startTime: 0, endTime: 50, skipMode }]
    }))
    tick(0.1)
    if (action === 'confirm') { assert.equal(controller.acceptPrompt(), true) }
    tick(50)
    assert.deepEqual(seeks, [50])
    if (action === 'seek') { controller.onSeeking(50.2) }
    if (action === 'reset') { controller.reset() }
    if (action === 'undo') { assert.equal(controller.undo(), true) }
    const endTime = action === 'short chain' ? 60 : 100
    controller.setSegments(mergeSegmentBuckets({
      flashDrop: [{ ...ad, uuid: 'next', startTime: 50, endTime }]
    }))
    tick(action === 'leave' ? 53 : 50.2)
    assert.deepEqual(seeks, action === 'undo' ? [50, 0, endTime] : [50, endTime])
  })
}

test('a short mixed chain still auto-skips and end snapping is included in the 75% check', () => {
  const seeks = []
  const controller = createSponsorRulesController({ onSeek: time => seeks.push(time) })
  controller.setSegments(mergeSegmentBuckets({
    bsb: [{ ...ad, startTime: 25, endTime: 50 }],
    sponsorSkipper: [{ ...ad, uuid: 'ssn', startTime: 50.1, endTime: 99.8 }]
  }))
  assert.equal(controller.onTimeUpdate(25.1, { duration: 100 }).activePrompt?.uuid, 'ad')
  assert.deepEqual(seeks, [])
  controller.reset()
  controller.onTimeUpdate(25.1, { duration: 120 })
  assert.deepEqual(seeks, [99.8])
})

function playbackController(mode) {
  const playback = { rate: 1, muted: false }
  const controller = createSponsorRulesController({
    getPlaybackRate: () => playback.rate,
    getMuted: () => playback.muted,
    onSetPlaybackRate: rate => { playback.rate = rate },
    onSetMuted: muted => { playback.muted = muted }
  })
  controller.setSegments([{ ...ad, skipMode: mode }])
  controller.onTimeUpdate(10)
  return { controller, playback }
}

for (const mode of ['fastForward', 'mute']) {
  test('manual override for ' + mode + ' lasts until the playhead exits the interval', () => {
    const { controller, playback } = playbackController(mode)
    if (mode === 'fastForward') {
      assert.equal(playback.rate, 4)
      playback.rate = 1.5
      controller.onUserRateChange(playback.rate)
    } else {
      assert.equal(playback.muted, true)
      playback.muted = false
      controller.onUserMuteChange(false)
    }
    controller.onTimeUpdate(10.1)
    assert.deepEqual(playback, { rate: mode === 'fastForward' ? 1.5 : 1, muted: false })
    controller.onTimeUpdate(40)
    controller.setConfig({ skipOnSeek: true })
    controller.onTimeUpdate(10)
    assert.equal(mode === 'fastForward' ? playback.rate === 4 : playback.muted, true)
  })
}

for (const mode of ['fastForward', 'mute', 'promptToSkip']) {
  test('dropping an active ' + mode + ' interval immediately restores playback', () => {
    const { controller, playback } = playbackController(mode)
    controller.setSegments([])
    assert.deepEqual(playback, { rate: 1, muted: false })
    assert.equal(controller.acceptPrompt(), false)
  })
}

const overlayFile = new URL('../../src/renderer/components/FtDanmakuOverlay/FtDanmakuOverlay.vue', import.meta.url)
const overlay = parse(readFileSync(overlayFile, 'utf8')).descriptor.scriptSetup.content.replace(/^import[^\n]+/gm, '')

for (const [enabled, flashDrop] of [[true, true], [false, true], [false, false]]) {
  test('continuous playback with overlay ' + enabled + ' and FlashDrop ' + flashDrop, () => {
    const video = Object.assign(new EventTarget(), { currentTime: 0, paused: false, ended: false, playbackRate: 1 })
    const requests = []
    let frame
    let unmount
    runInNewContext(overlay, {
      store: { getters: { getUseDanmakuFlashDrop: flashDrop } },
      defineProps: () => ({ videoElement: video, enabled, items: [], loadedSegments: new Set([1]), totalSegments: 3 }),
      defineEmits: () => (name, segment) => requests.push([name, segment, video.currentTime]),
      ref,
      computed,
      useTemplateRef: () => ref(null),
      watch: () => {},
      window: {
        requestAnimationFrame: cb => { frame = cb; return 1 },
        cancelAnimationFrame: () => { frame = undefined }
      },
      performance,
      onMounted: cb => cb(),
      onBeforeUnmount: cb => { unmount = cb },
      Set
    })
    video.dispatchEvent(new Event('play'))
    for (let time = 1; time < 720; time++) {
      video.currentTime = time
      video.dispatchEvent(new Event('timeupdate'))
      frame?.(1000 * time)
    }
    assert.equal(Boolean(frame), enabled)
    assert.deepEqual(requests, enabled || flashDrop
      ? [['request-segment', 2, 330], ['request-segment', 3, 690]]
      : [])
    unmount()
  })
}

test('audio range request retries a 200 response on a 206 mirror', async t => {
  const ranges = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    ranges.push(options.headers.Range)
    return url === mirrors[0]
      ? new Response('ignored range')
      : new Response('media', { status: 206, headers: { 'Content-Range': 'bytes 10-14/100' } })
  })
  const result = await fetchByteRangeWithFailover(mirrors, { urlIndex: 0 }, 10, 14)
  assert.deepEqual(ranges, ['bytes=10-14', 'bytes=10-14'])
  assert.equal(result.totalBytes, 100)
  assert.equal(result.bytes.length, 5)
})

function mockGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, value })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original)
    else delete globalThis[key]
  })
}

test('SSN releases jobs on 403, empty audio, abort and cancellation before queued start', async t => {
  let receive
  const events = []
  mockGlobal(t, 'self', {
    addEventListener(type, cb) { if (type === 'message') receive = cb }
  })
  // Expose the real worker's two job maps only to this test.
  const workerUrl = new URL('../../src/renderer/helpers/sponsorskippernet/worker.js', import.meta.url)
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      if (url !== workerUrl.href) return nextLoad(url, context)
      const source = readFileSync(workerUrl, 'utf8') + '\nexport { jobStates, jobAbortControllers }'
      return { format: 'module', source, shortCircuit: true }
    }
  })
  t.after(() => hooks.deregister())
  const { jobStates, jobAbortControllers } = await import(workerUrl)
  mockGlobal(t, 'window', {
    ftElectron: {
      ssnModelStatus: async () => ({ installed: true, version: '1' }),
      ssnModelReadFile: async () => new ArrayBuffer(4)
    }
  })
  mockGlobal(t, 'Worker', class {
    addEventListener(type, cb) { if (type === 'message') this.cb = cb }

    postMessage(data) {
      events.push(data.type)
      if (data.type === 'init') {
        this.cb({ data: { type: 'init-done', requestId: data.requestId, ok: true, backend: 'wasm' } })
      } else {
        receive({ data })
      }
    }

    terminate() {}
  })
  t.after(disposeSponsorSkipperWorker)
  const verifyClean = async () => {
    await setImmediate()
    assert.equal(jobStates.size, 0)
    assert.equal(jobAbortControllers.size, 0)
  }
  const scan = signal => scanVideoWithSponsorSkipperNet({
    videoId, cid: 123, durationSec: 3600, audioScanStream: { urls: [mirrors[0]] }, signal
  })
  const warn = t.mock.method(console, 'warn', () => {})
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('Forbidden', { status: 403 }))
  for (let i = 0; i < 3; i++) {
    await scan()
    await verifyClean()
  }
  assert.equal(warn.mock.callCount(), 3)
  // A valid ftyp + moov response with no media payload produces zero slices.
  fetch.mock.mockImplementation(async () => new Response(Buffer.from('0000000866747970000000086d6f6f76', 'hex'), {
    status: 206, headers: { 'Content-Range': 'bytes 0-15/16' }
  }))
  await scan()
  await verifyClean()
  assert.equal(warn.mock.callCount(), 3)
  const ctrl = new AbortController()
  fetch.mock.mockImplementation(async () => {
    ctrl.abort()
    throw ctrl.signal.reason
  })
  await scan(ctrl.signal)
  await verifyClean()
  assert.deepEqual(events, ['init', ...Array(5).fill(['start-job', 'cancel-job']).flat()])
  receive({ data: { type: 'start-job', jobId: 'queued', durationSec: 500 } })
  receive({ data: { type: 'cancel-job', jobId: 'queued' } })
  await verifyClean()
})
