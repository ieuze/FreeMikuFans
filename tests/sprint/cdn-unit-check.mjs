// Offline fixtures for routing, catalog synchronization and player lifecycle.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { babelParse, parse } from 'vue/compiler-sfc'
import { parseCdnCatalogFromRewriteSource } from '../../src/main/extensions/cdnCatalogSync.js'
import * as cdn from '../../src/renderer/helpers/cdnAccelerator/index.js'
import * as registry from '../../src/renderer/helpers/extensions/settingsRegistry.js'

const read = file => readFileSync(new URL('../../src/renderer/' + file, import.meta.url), 'utf8')
const catalog = parseCdnCatalogFromRewriteSource(read('helpers/cdnAccelerator/catalog.js'))
const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: key => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key)
  }
})
const [a, b, c] = cdn.CANDIDATE_POOL
const akamai = cdn.AKAMAI_HOSTS[0]
const url = host => 'https://' + host + '/upgcxcode/901-1-30080.m4s?token=secret'

test('catalog parser, persisted override, restore', () => {
  assert.equal(catalog.candidatePool.length, 8)
  assert.equal(catalog.cdnHosts.length, 10)
  const saved = cdn.saveCdnCatalogOverride({ catalog, version: 'v0.5.1' })
  assert.ok(saved.isOverride)
  assert.equal(JSON.parse(storage.get(cdn.CDN_CATALOG_STORAGE_KEY)).version, saved.version)
  assert.equal(cdn.resetCdnCatalogOverride().isOverride, false)
  assert.equal(storage.has(cdn.CDN_CATALOG_STORAGE_KEY), false)
})

// Load the real generated Vuex actions with a fake settings DB. Only the CDN
// action is dispatched, keeping unrelated extension side effects isolated.
function settingsFixture() {
  const db = new Map()
  const source = read('store/modules/settings.js')
  const statements = babelParse(source, { sourceType: 'module' }).program.body
  const body = statements.filter(node => node.type !== 'ImportDeclaration').map(node => {
    const statement = node.declaration || node
    const code = source.slice(statement.start, statement.end)
    return node.type === 'ExportDefaultDeclaration' ? '(' + code + ')' : code
  })
  const { actions, mutations, state } = runInNewContext(body.join(';\n'), {
    ...registry,
    MAIN_PROFILE_ID: 'local',
    DEFAULT_BSB_URL: '',
    DBSettingHandlers: {
      find: async () => [...db].map(([_id, value]) => ({ _id, value })),
      upsert: async (key, value) => db.set(key, value)
    }
  })
  const context = {
    state,
    commit: (name, value) => mutations[name](state, value),
    dispatch(name, value) {
      if (name === 'triggerCdnAccelAutoSyncCatalogSideEffects') { return actions[name](context, value) }
    }
  }
  return {
    load: () => actions.grabUserSettings(context),
    enable: () => actions.updateCdnAccelAutoSyncCatalog(context, true),
    state
  }
}

test('startup and opt-in share a seven-day catalog cache, manual refresh bypasses it', async t => {
  const previous = process.env.IS_ELECTRON
  process.env.IS_ELECTRON = 'true'
  const sync = t.mock.fn(async () => ({ ok: true, version: 'fresh', catalog }))
  globalThis.window = { ftElectron: { cdnAccelSyncCatalog: sync } }
  t.after(() => {
    cdn.resetCdnCatalogOverride()
    delete globalThis.window
    if (previous == null) { delete process.env.IS_ELECTRON } else { process.env.IS_ELECTRON = previous }
  })
  const settings = settingsFixture()
  await settings.load()
  assert.equal(sync.mock.callCount(), 0)
  await settings.enable()
  await setImmediate()
  assert.equal(settings.state.cdnAccelAutoSyncCatalog, true)
  assert.equal(sync.mock.callCount(), 1)
  assert.equal(cdn.getCdnCatalog().version, 'fresh')
  const day = 24 * 60 * 60 * 1000
  cdn.saveCdnCatalogOverride({ catalog, syncedAt: Date.now() - 6 * day })
  await settings.load()
  assert.equal(sync.mock.callCount(), 1)
  cdn.saveCdnCatalogOverride({ catalog, syncedAt: Date.now() - 7 * day })
  await Promise.all([settings.load(), settings.load()])
  await setImmediate()
  assert.equal(sync.mock.callCount(), 2)
  await cdn.syncCdnCatalog({ force: true })
  assert.equal(sync.mock.callCount(), 3)

  const stale = cdn.saveCdnCatalogOverride({ catalog, syncedAt: Date.now() - 8 * day })
  sync.mock.mockImplementationOnce(async () => ({ ok: false, error: 'offline' }))
  await assert.rejects(cdn.syncCdnCatalog(), /offline/)
  assert.deepEqual(cdn.getCdnCatalog(), stale)
  const pending = cdn.syncCdnCatalog()
  cdn.resetCdnCatalogOverride()
  await pending
  assert.equal(cdn.getCdnCatalog().isOverride, false)
})

test('non-HTTP segments bypass routing and telemetry', () => {
  const session = cdn.createCdnAcceleratorSession({ mode: 'fixed', fixedHost: b })
  for (const uri of ['data:text/vtt,123', 'blob:app://bundle/uuid', 'app://bundle/test']) {
    assert.equal(cdn.hostOf(uri), '')
    assert.deepEqual(session.prepareRequestUris([uri]), [uri])
    session.onFailure(uri)
    session.onComplete(uri, 1e6, 4)
    session.onHeaders(uri, { 'x-cache': 'hit' })
    session.onProgress(uri, 1e5, 1e6, 200)
  }
  const snapshot = session.getSnapshot()
  assert.equal(snapshot.activeHost, null)
  assert.equal(snapshot.cacheStatus, null)
  assert.equal(snapshot.speedHistory.length, 0)
  assert.deepEqual(cdn.getLearnedHosts(), [])
})

test('fixed host keeps backups, custom override, retries and issued-only Akamai URLs', () => {
  const session = cdn.createCdnAcceleratorSession({ mode: 'fixed', fixedHost: b })
  const list = [url(a), url(akamai)]
  assert.deepEqual(session.prepareRequestUris(list), [url(b), url(akamai), url(a)])
  session.updateConfig({ customHost: c })
  assert.equal(session.prepareRequestUris(list)[0], url(c))
  assert.deepEqual(session.prepareRequestUris(list, 1), list)
  assert.deepEqual(session.prepareRequestUris([url(akamai)]), [url(akamai)])
  session.updateConfig({ enabled: false, mode: 'off' })
  assert.equal(session.prepareRequestUris(list)[0], url(akamai))
})

test('failed Range host cooldown and expiry', () => {
  let now = Date.now()
  const session = cdn.createCdnAcceleratorSession({ mode: 'fixed', fixedHost: b, now: () => now })
  session.onFailure(url(b), { rangeBug: true })
  assert.equal(session.prepareRequestUris([url(a)])[0], url(a))
  now += 180001
  assert.equal(session.prepareRequestUris([url(a)])[0], url(b))
})

test('MCDN rescue proxy applies only without a healthy backup', () => {
  const mcdn = url('foo.mcdn.bilivideo.cn')
  const session = cdn.createCdnAcceleratorSession()
  assert.equal(session.prepareRequestUris([mcdn, url(a)])[0], url(a))
  assert.equal(cdn.hostOf(session.prepareRequestUris([mcdn])[0]), cdn.MCDN_PROXY_HOST)
  session.updateConfig({ mcdnMode: 'replace' })
  assert.equal(session.prepareRequestUris([mcdn])[0], url(a))
})

test('cache headers, diagnostic redaction and history clear', () => {
  assert.equal(cdn.cacheVerdict({ 'X-Cache': 'TCP_HIT' }), 'hit')
  assert.equal(cdn.cacheVerdict({ 'eo-cache-status': 'MISS' }), 'miss')
  const session = cdn.createCdnAcceleratorSession()
  session.onComplete(url('192.0.2.1'), 1e6, 100)
  session.onComplete(url(b), 1e6, 100)
  assert.doesNotMatch(JSON.stringify(session.getSanitizedDiagnostics()), /secret|192\.0\.2\.1/)
  assert.ok(cdn.getLearnedHosts().length > 0)
  session.clearLearnedHistory()
  assert.deepEqual(cdn.getLearnedHosts(), [])
})

test('probe cancels an ignored Range before reading the body', async t => {
  const cancel = t.mock.fn()
  const probe = await cdn.probeHostRange({
    host: b,
    url: url(b),
    fetchImpl: async () => ({ status: 200, body: { cancel } })
  })
  assert.equal(cancel.mock.callCount(), 1)
  assert.equal(probe.rangeBug, true)
  assert.equal(probe.bytes, 0)
  assert.equal(probe.ok, false)
})

test('concurrent prefetches of one URI route only the slow range and discard late results', async t => {
  for (const alreadyFinished of [false, true]) {
    let now = Date.now()
    const session = cdn.createCdnAcceleratorSession({
      now: () => now,
      getBufferAheadS: () => 0,
      getRequiredBps: () => 2_000_000,
      fetchImpl: async () => new Response(new Uint8Array(cdn.RACE_BYTES), { status: 206 })
    })
    const uris = session.prepareRequestUris([url(a), url(b)])
    const [uri] = uris
    const slow = { id: {}, uris, onStuckWinner: t.mock.fn() }
    const fast = { id: {}, uris, onStuckWinner: t.mock.fn() }
    session.onHeaders(uri, {}, slow.id)
    session.onHeaders(uri, {}, fast.id)
    now += 100
    session.onProgress(uri, 8192, 1048576, 100, {}, slow)
    now += 900
    // A *different* request's progress triggers evaluation of the slow range.
    session.onProgress(uri, 524288, 1048576, 1000, {}, fast)
    assert.equal(session.getSnapshot().racing, true)
    session.endRequest(alreadyFinished ? slow.id : fast.id)
    await setImmediate()
    assert.equal(slow.onStuckWinner.mock.callCount(), alreadyFinished ? 0 : 1)
    assert.equal(fast.onStuckWinner.mock.callCount(), 0)
    session.destroy()
  }
})

test('manual probes use updated video signatures even after an audio request', async () => {
  const probes = []
  const session = cdn.createCdnAcceleratorSession({
    fetchImpl: async uri => {
      probes.push(uri)
      return new Response(new Uint8Array(cdn.RACE_BYTES), { status: 206 })
    }
  })
  session.prepareRequestUris([url(a)])
  session.prepareRequestUris([url(a).replace('secret', 'renewed')])
  session.prepareRequestUris([url(a).replace('30080', '30280')])
  const result = await session.manualProbe()
  assert.ok(result.ok && probes.length > 0)
  assert.ok(probes.every(uri => uri.endsWith('/901-1-30080.m4s?token=renewed')))
  session.destroy()
})

// Extract named setup declarations from the Vue AST, independent of source line numbers.
const vue = parse(read('components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue')).descriptor.scriptSetup.content
const declarations = babelParse(vue, { sourceType: 'module' }).program.body
function playerMethods(context, names) {
  const body = names.map(name => {
    const fn = declarations.find(node => node.type === 'FunctionDeclaration' && node.id.name === name)
    return vue.slice(fn.start, fn.end)
  })
  runInNewContext(body.join('\n'), context)
  return context
}

test('manual test cannot publish results after navigation or session replacement', async t => {
  for (const replacement of [null, { getSnapshot: () => 'other' }]) {
    const session = cdn.createCdnAcceleratorSession({
      fetchImpl: (uri, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason))
      })
    })
    session.prepareRequestUris([url(a), url(b)])
    const context = playerMethods({
      activeCdnSession: session,
      cdnSnapshot: { value: 'new session' },
      console: { warn: t.mock.fn() },
      showToast: t.mock.fn(),
      t: value => value
    }, ['handleCdnManualProbe'])
    const pending = context.handleCdnManualProbe()
    assert.equal(session.getSnapshot().racing, true)
    session.destroy()
    context.activeCdnSession = replacement
    await pending
    assert.equal(context.console.warn.mock.callCount(), 0)
    assert.equal(context.showToast.mock.callCount(), 0)
    assert.equal(context.cdnSnapshot.value, 'new session')
  }
})

test('portrait and landscape DASH quality and ABR configuration', () => {
  let choices, selected
  const methods = playerMethods({
    player: { getVariantTracks: () => choices, selectVariantTrack: track => { selected = track } },
    defaultQuality: { value: 1080 },
    hasMultipleAudioTracks: { value: false },
    manifestPreprocessorTXml: () => {}
  }, ['getPlayerConfig', 'getNormalizedResolution', 'setDashQuality'])
  const config = methods.getPlayerConfig('dash', false)
  assert.equal(config.abr.useNetworkInformation, false)
  assert.equal(config.abr.enabled, false)
  assert.equal(config.abr.restrictions.maxHeight, 1080)
  assert.equal(config.streaming.segmentPrefetchLimit, 3)
  assert.equal(methods.getPlayerConfig('dash', true).abr.useNetworkInformation, true)
  for (const portrait of [false, true]) {
    choices = [720, 1080, 2160].map(h => ({
      height: portrait ? h * 16 / 9 : h,
      width: portrait ? h : h * 16 / 9
    }))
    for (const [target, index] of [[1080, 1], [1440, 1], [360, 0]]) {
      selected = null
      methods.setDashQuality(target)
      assert.equal(selected, choices[index])
    }
  }
})
