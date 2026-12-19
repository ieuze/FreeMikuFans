import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getCommentLinkText } from '../../src/renderer/helpers/api/bilibili.js'
import { checkSponsorLink } from '../../src/renderer/helpers/sponsorLinks.js'
import {
  BSB_MIRROR_NODES_TTL_MS, BSB_MIRROR_PRIMARY_ENDPOINT, BSB_OTA_FALLBACK_ENDPOINT,
  BSB_OTA_PRIMARY_ENDPOINT, ensureBsbMirrors, ensureBsbSponsorRules
} from '../../src/renderer/helpers/sponsorblock.js'

test('comment OTA filtering only considers real links', () => {
  const message = '优惠券 618'
  assert.equal(getCommentLinkText({ message }), '')
  const search = { pc_url: 'https://search.bilibili.com/', extra: { is_word_search: true } }
  assert.equal(getCommentLinkText({ message, jump_url: { search } }), '')
  assert.equal(getCommentLinkText({ message, jump_url: { search, ref: { url: 'https://example.com' } } }), message)
  assert.equal(getCommentLinkText({ message: 'https://example.com ' + 'x'.repeat(4200) }).length, 4096)
})

test('BSB refreshes once per TTL, falls back on 503 and batches Worker matches', async t => {
  let now = Date.now()
  const calls = []
  const storage = new Map()
  const handles = []
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.credentials])
    if (url === BSB_MIRROR_PRIMARY_ENDPOINT) {
      return Response.json({ nodes: [{ url: 'https://example.com', online: true, ready: true }] })
    }
    if (url === BSB_OTA_PRIMARY_ENDPOINT) {
      return Response.json({ error: 'ota_disabled' }, { status: 503 })
    }
    return Response.json({
      rules: [
        { id: 'coupon', pattern: '优惠券' },
        { id: 'invalid', pattern: '[' },
        { id: 'disabled', pattern: 'disabled', enabled: false }
      ]
    })
  })
  function replaceGlobal(name, value) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor)
      } else {
        delete globalThis[name]
      }
    })
  }
  replaceGlobal('localStorage', {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value)
  })
  const scope = {}
  replaceGlobal('self', scope)
  await import('../../src/renderer/helpers/sponsorLinksWorker.js')
  replaceGlobal('Worker', class {
    constructor() { handles.push(this) }
    postMessage(data) {
      scope.postMessage = matches => this.onmessage({ data: matches })
      scope.onmessage({ data: structuredClone(data) })
    }

    terminate() { this.closed = true }
  })
  await Promise.all([ensureBsbMirrors(), ensureBsbMirrors()])
  const results = await Promise.all([
    checkSponsorLink('优惠券 https://example.com'), checkSponsorLink('disabled'), checkSponsorLink('正常内容')
  ])
  assert.deepEqual(results, [true, false, false])
  assert.equal(handles.length, 1)
  assert.equal(handles[0].closed, true)
  assert.equal((await ensureBsbSponsorRules()).count, 2)
  await ensureBsbMirrors()
  const expected = [BSB_MIRROR_PRIMARY_ENDPOINT, BSB_OTA_PRIMARY_ENDPOINT, BSB_OTA_FALLBACK_ENDPOINT]
  assert.deepEqual(calls, expected.map(url => [url, 'omit']))
  now += BSB_MIRROR_NODES_TTL_MS + 1
  await Promise.all([ensureBsbMirrors(), ensureBsbSponsorRules(), ensureBsbSponsorRules()])
  assert.deepEqual(calls.slice(3), calls.slice(0, 3))
  replaceGlobal('Worker', class {
    postMessage() { this.onerror() }
    terminate() {}
  })
  assert.equal(await checkSponsorLink('优惠券'), false, 'worker failure leaves comments visible')
})
