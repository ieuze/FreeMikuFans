// Offline integration tests with the installed Shaka UI build and the production
// scheme plugin. Only fetch, the DOM and the player's event forwarding are stubbed.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { rankBiliCdnUrls } from '../../src/renderer/helpers/api/bilibili.js'
import { createCdnAcceleratorSession } from '../../src/renderer/helpers/cdnAccelerator/shakaBridge.js'
import { registerCdnNetworkFilters } from '../../src/renderer/helpers/cdnAccelerator/shakaNetwork.js'

let fetchSegment
globalThis.fetch = async (url, init) => fetchSegment(url, init.headers.get?.('Range') || init.headers.Range, init.signal)
globalThis.self = globalThis.window = globalThis
globalThis.location = new URL('https://localhost/')
globalThis.document = { visibilityState: 'visible' }
globalThis.XMLHttpRequest = class {}
window.addEventListener = document.addEventListener = () => {}
Object.defineProperty(globalThis, 'localStorage', { value: undefined })
const shaka = createRequire(import.meta.url)('shaka-player/dist/shaka-player.ui-es2021.js')
const Engine = shaka.net.NetworkingEngine

function response(url, status, body, headers = {}) {
  const result = new Response(typeof body === 'number' ? new Uint8Array(body) : body, { status, headers })
  return Object.defineProperty(result, 'url', { value: url })
}

const initRange = 'bytes=100-1099'
const valid = url => response(url, 206, 1000, { 'Content-Range': 'bytes 100-1099/10000' })
const initialTrack = '101-1-30080'

function fixture(t, mock, bandwidth = 0) {
  // Per-test hostnames isolate Shaka retries from the process-wide host ranking.
  const primary = 'upos-' + t.name + '-a.bilivideo.com'
  const backup = 'upos-' + t.name + '-b.bilivideo.com'
  const urls = track => [primary, backup].map(host => 'https://' + host + '/upgcxcode/' + track + '.m4s?token=' + track)
  const requests = []
  const failures = []
  fetchSegment = (url, range, signal) => {
    requests.push({ url, range })
    return mock({ url, range, signal, first: new URL(url).hostname === primary })
  }

  let onFailure
  const engine = new Engine(null, null, null, (requestType, request, context, error, httpResponseCode, aborted) => {
    onFailure({ requestType, request, context, error, httpResponseCode, aborted })
  })
  engine.configure({ forceHTTP: false, forceHTTPS: false, minBytesForProgressEvents: 0 })
  const player = {
    getNetworkingEngine: () => engine,
    addEventListener(name, handler) {
      if (name === 'downloadfailed') { onFailure = handler }
    }
  }
  const session = createCdnAcceleratorSession({ getRequiredBps: () => bandwidth, getBufferAheadS: () => 0 })
  const recordFailure = session.onFailure
  session.onFailure = (uri, options) => {
    failures.push({ uri, ...options })
    recordFailure(uri, options)
  }
  registerCdnNetworkFilters(shaka, player, session)
  t.after(async () => {
    session.destroy()
    await engine.destroy()
  })

  function request(track = initialTrack, range = initRange, options = {}) {
    const req = Engine.makeRequest(urls(track), {
      ...Engine.defaultRetryParameters(),
      maxAttempts: 4,
      baseDelay: 1,
      stallTimeout: 1500,
      connectionTimeout: 1200,
      timeout: 6500,
      ...options
    })
    req.headers.Range = range
    return engine.request(Engine.RequestType.SEGMENT, req)
  }
  return { request, requests, failures, session, urls: urls(initialTrack) }
}

function stream(signal, chunk, total, interval = 120) {
  return new ReadableStream({
    start(controller) {
      let loaded = 0
      const timer = setInterval(() => {
        controller.enqueue(new Uint8Array(chunk))
        loaded += chunk
        if (loaded === total) {
          clearInterval(timer)
          controller.close()
        }
      }, interval)
      signal.addEventListener('abort', () => {
        clearInterval(timer)
        controller.error(signal.reason)
      })
    }
  })
}

for (const name of ['valid-backup', 'known-length', 'unknown-length', 'short-200', 'wrong-range', 'short-range', 'short-body']) {
  test(name, async t => {
    if (name === 'short-body' || name === 'short-range') { t.mock.method(console, 'warn', () => {}) }
    const { request, requests, failures, urls } = fixture(t, ({ url, first, signal }) => {
      if (!first) { return valid(url) }
      if (name === 'valid-backup') { return response(url, 503, 1000, { 'Content-Type': 'text/html' }) }
      if (name === 'short-200') { return response(url, 200, 1000) }
      if (name === 'wrong-range') { return response(url, 206, 1000, { 'Content-Range': 'bytes 0-999/10000' }) }
      if (name === 'short-range') { return response(url, 206, 500, { 'Content-Range': 'bytes 100-599/10000' }) }
      if (name === 'short-body') { return response(url, 206, 500, { 'Content-Range': 'bytes 100-1099/10000' }) }
      const headers = { 'Content-Type': 'video/mp4' }
      if (name === 'known-length') { headers['Content-Length'] = '1048576' }
      return response(url, 200, stream(signal, 1048576, 1048576, 40), headers)
    })
    const result = await request().promise
    assert.equal(result.status, 206)
    assert.equal(result.uri, urls[1])
    assert.deepEqual(requests, urls.map(url => ({ url, range: initRange })))
    assert.deepEqual(failures, [{ uri: urls[0], rangeBug: name !== 'valid-backup' }])
  })
}

for (const name of ['eof', 'open-ended']) {
  test(name, async t => {
    // Shaka warns about clipping a bounded request at EOF but accepts it.
    t.mock.method(console, 'warn', () => {})
    const range = name === 'eof' ? initRange : 'bytes=100-'
    const { request, requests, failures, urls } = fixture(t, ({ url }) =>
      response(url, 206, 500, { 'Content-Range': 'bytes 100-599/600', 'Content-Type': 'video/mp4' }))
    const result = await request(initialTrack, range).promise
    assert.equal(result.data.byteLength, 500)
    assert.deepEqual(requests, [{ url: urls[0], range }])
    assert.deepEqual(failures, [])
  })
}

for (const name of ['video-switch', 'audio-switch', 'steady-transfer']) {
  test(name, async t => {
    const steady = name === 'steady-transfer'
    const track = steady ? initialTrack : name === 'video-switch' ? '101-1-30064' : '101-1-30280'
    const total = steady ? 2097152 : 1048576
    const segment = 'bytes=2000-' + (1999 + total)
    const { request, requests, session, failures } = fixture(t, async ({ url, range, first, signal }) => {
      if (range === initRange) { return valid(url) }
      if (range === 'bytes=0-786431') {
        if (steady) { await delay(1050) }
        return response(url, 206, 786432, { 'Content-Range': 'bytes 0-786431/30000000' })
      }
      const body = first ? stream(signal, steady ? 131072 : 8192, total) : total
      return response(url, 206, body, {
        'Content-Range': 'bytes 2000-' + (1999 + total) + '/30000000', 'Content-Length': String(total)
      })
    }, steady ? 4_000_000 : 2_000_000)
    await request().promise
    const result = await request(track, segment).promise
    assert.equal(result.data.byteLength, total)
    const transfers = requests.filter(r => r.range === segment)
    assert.equal(transfers.length, steady ? 1 : 2)
    assert.equal(requests.at(-1).range, segment)
    assert.ok(requests.slice(1).every(r => r.url.endsWith('/' + track + '.m4s?token=' + track)))
    assert.equal(result.uri, transfers.at(-1).url)
    assert.equal(failures.length, 0)
    if (steady) {
      assert.equal(session.getSnapshot().switches.length, 0)
      assert.equal(requests.length, 2)
    } else {
      assert.notEqual(transfers[0].url, transfers[1].url)
    }
  })
}

for (const name of ['connection-timeout', 'stall-timeout', 'ordinary-cancel']) {
  test(name, async t => {
    const { request, failures, urls } = fixture(t, ({ first, url, signal }) => {
      if (!first) { return valid(url) }
      if (name === 'stall-timeout') {
        const body = new ReadableStream({
          start(controller) {
            const timer = setTimeout(() => controller.enqueue(new Uint8Array(100)), 125)
            signal.addEventListener('abort', () => { clearTimeout(timer); controller.error(signal.reason) })
          }
        })
        return response(url, 206, body, { 'Content-Range': 'bytes 100-1099/10000' })
      }
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    })
    const pending = request(initialTrack, initRange, { connectionTimeout: 350, stallTimeout: 200 })
    if (name === 'ordinary-cancel') {
      setTimeout(() => pending.abort(), 50)
      await assert.rejects(pending.promise, { code: shaka.util.Error.Code.OPERATION_ABORTED })
      await delay(25)
      assert.equal(failures.length, 0)
      assert.deepEqual(rankBiliCdnUrls(urls), urls)
    } else {
      assert.equal((await pending.promise).uri, urls[1])
      assert.deepEqual(failures, [{ uri: urls[0], rangeBug: false }])
      assert.equal(rankBiliCdnUrls(urls)[0], urls[1])
      assert.equal((await request().promise).uri, urls[1])
    }
  })
}
