// From the repository root: node --experimental-vm-modules tests/sprint/framegen-acceptance.mjs
// Set FRAMEGEN_TEST_ZIP to a local official release for an offline run.
// Only the pinned and digest-verified engine runs. Media, GPU and IPC are simulated.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import vm from 'node:vm'

import { computed, ref } from 'vue'
import {
  FRAMEGEN_MODEL_SPEC,
  SSN_MODEL_SPEC,
  createGithubModelManager,
  extractFilesFromZipBuffer,
  installFilesAtomically,
} from '../../src/main/extensions/githubModelManager.js'
import { EngineBackend } from '../../src/renderer/helpers/framegen/engineManager.js'
import { CostSampler } from '../../src/renderer/helpers/framegen/videoSource.js'

const digest = data => createHash('sha256').update(data).digest('hex')
const readSource = name => fs.readFile(new URL('../../src/renderer/components/' + name, import.meta.url), 'utf8')

async function readVerifiedArchive() {
  let bytes
  if (process.env.FRAMEGEN_TEST_ZIP) {
    bytes = await fs.readFile(process.env.FRAMEGEN_TEST_ZIP)
  } else {
    const response = await fetch(FRAMEGEN_MODEL_SPEC.fallbackUrl, { signal: AbortSignal.timeout(30_000) })
    assert.equal(response.status, 200, 'Could not download the pinned Framegen archive')
    bytes = Buffer.from(await response.arrayBuffer())
  }
  assert.equal(digest(bytes), FRAMEGEN_MODEL_SPEC.fallbackSha256)
  return bytes
}

const archive = await readVerifiedArchive()
const framegenFiles = extractFilesFromZipBuffer(archive, FRAMEGEN_MODEL_SPEC)

async function fixture(t, spec = FRAMEGEN_MODEL_SPEC) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fmf-model-check-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const zip = path.join(root, 'framegen-chrome.zip')
  await fs.writeFile(zip, archive)
  const modelDir = path.join(root, 'models', spec.userDataSubdir)
  const fixtureFiles = spec === FRAMEGEN_MODEL_SPEC
    ? framegenFiles
    : new Map([
        ['sensevoice_encoder.onnx', Buffer.from('encoder')],
        ['sponsor_head.onnx', Buffer.from('head')],
        ['sensevoice_cmvn.json', Buffer.from('{"cmvn":[[0],[1]]}')],
      ])
  const info = {
    modelDir,
    zip,
    selected: zip,
    events: [],
    fixtureFiles,
    payload: archive,
    releaseVersion: spec === FRAMEGEN_MODEL_SPEC ? 'v2.6.4' : 'v1.9.9',
    releaseDigest: 'a'.repeat(64),
    statusCode: 200,
  }
  const net = {
    request({ url }) {
      const emitter = new EventEmitter()
      emitter.setHeader = emitter.abort = () => {}
      emitter.end = () => {
        const assetName = path.basename(spec.fallbackUrl)
        const release = {
          tag_name: info.releaseVersion,
          assets: [{
            name: assetName,
            size: info.payload.length,
            digest: 'sha256:' + info.releaseDigest,
            browser_download_url: 'https://github.com/' + spec.repo + '/releases/download/' + info.releaseVersion + '/' + assetName,
          }],
        }
        const isApi = url.startsWith('https://api.github.com/')
        const payload = isApi ? Buffer.from(JSON.stringify(release)) : info.payload
        const response = Readable.from([payload])
        response.statusCode = isApi ? info.statusCode : 200
        response.headers = { 'content-length': String(payload.length) }
        emitter.emit('response', response)
      }
      return emitter
    },
  }

  info.manager = createGithubModelManager(spec, {
    app: { getPath: () => root },
    net,
    session: {},
    dialog: {
      async showOpenDialog(options) {
        info.properties = options.properties
        return { canceled: false, filePaths: [info.selected] }
      },
    },
    broadcastProgress: progress => info.events.push(progress.phase),
  })
  return info
}

test('Framegen ZIP identity, legacy imports and version checks', async (t) => {
  const info = await fixture(t)
  const { manager, modelDir } = info
  assert.equal((await manager.getStatus()).installed, false)
  const result = await manager.importLocal(null, { mode: 'auto' })
  assert.equal(result.ok, true, result.error)
  assert.ok(info.properties.includes('openFile'))
  assert.equal(result.status.dir, modelDir)
  assert.equal(result.status.version, FRAMEGEN_MODEL_SPEC.fallbackVersion)
  assert.equal(result.status.sha256, FRAMEGEN_MODEL_SPEC.fallbackSha256)
  for (const [name, data] of framegenFiles) {
    assert.ok(Buffer.from(await manager.readFile(name)).equals(data))
  }
  const metaPath = path.join(modelDir, 'meta.json')
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'))
  await fs.writeFile(metaPath, JSON.stringify({ ...meta, version: 'local-8d18b565' }))
  const next = await manager.checkForUpdate({ force: true })
  assert.equal(next.currentVersion, FRAMEGEN_MODEL_SPEC.fallbackVersion)
  assert.ok(next.ok && next.compatible && next.updateAvailable)
  info.releaseVersion = 'v3.0.0'
  const major = await manager.checkForUpdate({ force: true })
  assert.ok(major.ok && !major.compatible && !major.updateAvailable)
  assert.equal(major.compatibilityReason, 'major_version_mismatch')
  assert.equal((await manager.deleteModel()).ok, true)
  assert.equal((await manager.getStatus()).installed, false)
})

for (const spec of [FRAMEGEN_MODEL_SPEC, SSN_MODEL_SPEC]) {
  test(spec.id + ' folder import and unknown local build', async (t) => {
    const info = await fixture(t, spec)
    const component = spec === FRAMEGEN_MODEL_SPEC ? 'FramegenSettings/FramegenSettings.vue' : 'SponsorBlockSettings.vue'
    const ui = await readSource(component)
    assert.match(ui, /@click="handleImport(?:Framegen|Ssn)Model\('folder'\)"/)
    assert.match(ui, /ModelImport\(\{ mode \}\)/)
    info.selected = path.join(path.dirname(info.zip), 'unpacked')
    await fs.mkdir(info.selected)
    for (const [filename, data] of info.fixtureFiles) {
      await fs.writeFile(path.join(info.selected, filename), data)
    }
    const result = await info.manager.importLocal(null, { mode: 'folder' })
    assert.deepEqual(info.properties, ['openDirectory'])
    assert.ok(result.ok, result.error)
    assert.match(result.status.version, /^local-/)
    assert.ok((await info.manager.checkForUpdate({ force: true })).updateAvailable)
  })

  test(spec.id + ' rolls back a failed publication and recovers a process interruption', async (t) => {
    const { manager, fixtureFiles, modelDir } = await fixture(t, spec)
    const meta = { version: spec.fallbackVersion }
    await installFilesAtomically(modelDir, fixtureFiles, { ...spec, meta })
    const revised = new Map(fixtureFiles)
    for (const name of spec.requiredFiles.slice(0, 2)) {
      revised.set(name, Buffer.concat([fixtureFiles.get(name), Buffer.from('\n')]))
    }
    const rename = fs.rename
    let concurrentStatus
    const fault = t.mock.method(fs, 'rename', async (from, to) => {
      if (to === modelDir && from.includes('.fmf-staging-')) {
        concurrentStatus = manager.getStatus()
        throw new Error('Simulated I/O failure during publication')
      }
      return rename(from, to)
    })
    try {
      await assert.rejects(installFilesAtomically(modelDir, revised, { ...spec, meta: { version: 'v9.0.0' } }), /Simulated I\/O/)
    } finally {
      fault.mock.restore()
    }
    assert.equal((await concurrentStatus).version, spec.fallbackVersion)
    assert.equal((await concurrentStatus).installed, true)
    assert.equal((await manager.getStatus()).version, spec.fallbackVersion)
    for (const [name, data] of fixtureFiles) {
      assert.ok(Buffer.from(await manager.readFile(name)).equals(data))
    }
    await fs.rename(modelDir, modelDir + '.fmf-previous')
    const afterRestart = await manager.getStatus()
    assert.ok(afterRestart.installed)
    assert.equal(afterRestart.version, spec.fallbackVersion)
    assert.deepEqual(await fs.readdir(path.dirname(modelDir)), [spec.userDataSubdir])
  })

  test(spec.id + ' rejects untrusted mirror payload even with caller-provided digest', async (t) => {
    const info = await fixture(t, spec)
    const { manager, modelDir, fixtureFiles } = info
    await installFilesAtomically(modelDir, fixtureFiles, spec)
    info.payload = Buffer.from('untrusted update')
    info.statusCode = 503
    const result = await manager.download({ url: 'https://example.com/test.zip', sha256: digest(info.payload) })
    assert.equal(result.ok, false)
    assert.match(result.error, /SHA-256/)
    assert.ok(!info.events.includes('extracting'))
    assert.ok((await manager.getStatus()).installed)
    assert.deepEqual(await fs.readdir(path.dirname(modelDir)), [spec.userDataSubdir])
  })

  test(spec.id + ' keeps unverified legacy mirror files offline until a trusted reinstall', async (t) => {
    const { manager, fixtureFiles, modelDir } = await fixture(t, spec)
    const meta = {
      schemaVersion: 1,
      version: spec.fallbackVersion,
      source: 'custom-mirror',
      sourceUrl: 'https://example.com/legacy.zip',
      sha256: '0'.repeat(64),
      files: Object.fromEntries([...fixtureFiles].map(([name, data]) => [name, { size: data.length, sha256: digest(data) }])),
    }
    await installFilesAtomically(modelDir, fixtureFiles, { ...spec, meta })
    assert.equal((await manager.getStatus()).installed, false)
    for (const [name, data] of fixtureFiles) {
      assert.equal(await manager.readFile(name), null)
      assert.deepEqual(await fs.readFile(path.join(modelDir, name)), data)
    }

    // A previous official install, explicit local import, or mirror of the
    // pinned archive needs no new marker. A model manager restart must agree.
    for (const legacy of [{ source: 'github-release' }, { source: 'local-import' }, { sha256: spec.fallbackSha256 }]) {
      await fs.writeFile(path.join(modelDir, 'meta.json'), JSON.stringify({ ...meta, ...legacy }))
      const reopened = createGithubModelManager(spec, { app: { getPath: () => path.dirname(path.dirname(modelDir)) } })
      assert.equal((await reopened.getStatus()).installed, true)
      assert.ok(await reopened.readFile(spec.requiredFiles[0]))
    }
  })
}

test('official and mirrored Framegen releases require verification before extraction', async (t) => {
  const info = await fixture(t)
  for (const url of [FRAMEGEN_MODEL_SPEC.fallbackUrl, 'https://example.com/framegen-chrome.zip']) {
    info.events.length = 0
    const pending = info.manager.download({ url })
    assert.equal((await info.manager.deleteModel()).ok, false)
    const result = await pending
    assert.ok(result.ok, result.error)
    assert.ok(result.status.installed)
    const meta = JSON.parse(await fs.readFile(path.join(info.modelDir, 'meta.json'), 'utf8'))
    assert.equal(meta.verification, 'pinned-sha256')
    assert.equal(result.status.version, FRAMEGEN_MODEL_SPEC.fallbackVersion)
    assert.deepEqual(info.events.slice(-3), ['verifying', 'extracting', 'done'])
  }
  const wrongDigest = await info.manager.download({ url: FRAMEGEN_MODEL_SPEC.fallbackUrl, sha256: 'a'.repeat(64) })
  assert.equal(wrongDigest.ok, false)
  assert.equal((await info.manager.getStatus()).sha256, FRAMEGEN_MODEL_SPEC.fallbackSha256)
})

test('a newer release needs independent verification, including on a mirror', async (t) => {
  const info = await fixture(t)
  // Change only the ZIP comment to model a new archive without changing the engine.
  const comment = Buffer.from('Test release')
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  assert.ok(end > 0)
  info.payload = Buffer.concat([archive.subarray(0, end + 22), comment])
  info.payload.writeUInt16LE(comment.length, end + 20)
  const mirror = 'https://example.com/framegen-chrome.zip'
  const digestFromRenderer = digest(info.payload)
  const rejected = await info.manager.download({ url: mirror, sha256: digestFromRenderer })
  assert.equal(rejected.ok, false)
  assert.match(rejected.error, /SHA-256/)
  assert.ok(!info.events.includes('extracting'))
  info.releaseDigest = digestFromRenderer
  const offered = await info.manager.checkForUpdate({ force: true })
  assert.ok(offered.ok && offered.updateAvailable)
  for (const options of [{ url: mirror }, {}]) {
    const result = await info.manager.download(options)
    assert.ok(result.ok, result.error)
    assert.ok(result.status.installed)
    const meta = JSON.parse(await fs.readFile(path.join(info.modelDir, 'meta.json'), 'utf8'))
    assert.equal(meta.verification, 'github-release-sha256')
    assert.equal(result.status.version, info.releaseVersion)
    assert.equal(result.status.sha256, info.releaseDigest)
    assert.equal((await info.manager.checkForUpdate()).updateAvailable, false)
  }
  await fs.writeFile(info.zip, info.payload)
  const imported = await info.manager.importLocal()
  assert.ok(imported.ok, imported.error)
  assert.equal(imported.status.version, info.releaseVersion)
})

// Use the shipped WASM planner and the original overlay handlers. Only GPU operations,
// the clock and decoded video frames are fakes. A fixed cadence makes this deterministic.
test('30 fps on 60 Hz resumes interpolation after leaving 2x playback', async (t) => {
  const context = vm.createContext({ TextDecoder, TextEncoder, console })
  const mod = new vm.SourceTextModule(framegenFiles.get('flyhigh_web.js').toString('utf8'), { context })
  await mod.link(() => { throw new Error('Unexpected import') })
  await mod.evaluate()
  context.engine = mod.namespace
  context.bytes = framegenFiles.get('flyhigh_web_bg.wasm')
  vm.runInContext('engine.initSync({module: bytes})', context)

  const body = await readSource('FtFramegenOverlay/FtFramegenOverlay.vue')
  const start = body.indexOf('const MAX_INPUTS =')
  const end = body.indexOf('// #region Watchers & Lifecycle')
  assert.ok(start >= 0 && end > start)
  const videoElement = { playbackRate: 2, videoWidth: 1280, videoHeight: 720, isConnected: true, currentTime: 0, paused: false }
  const props = { enabled: true, isSeeking: false, playbackRate: 2, videoElement }
  const noop = () => {}
  const backendMock = Object.assign(Object.create(EngineBackend.prototype), {
    mod: { FhPacer: mod.namespace.FhPacer },
    device: {},
    models: { fg2: {} },
    adapters: { FIREFOX: false, pacerDefaults: () => ({}) },
    nudge: { wrap: x => x },
    timestamps: true,
  })
  const streamMock = {
    inputTexture: () => ({}),
    outputTexture: () => ({}),
    report: () => ({ inputs: 12, outputs: 8 }),
    nextInput: used => Array.from({ length: 12 }, (_, i) => i).find(x => !used.includes(x)) ?? -1,
    classify: () => ({ kind: 'motion', motion: 0.3 }),
    push: () => ({}),
    pushIdle: () => ({}),
    pushTimed: () => ({}),
    generate: () => true,
    generateTimed: () => ({ written: true }),
    reset: noop,
  }
  let time = 0
  const appContext = vm.createContext({
    console,
    ref,
    computed,
    CostSampler,
    backendMock,
    streamMock,
    performance: { now: () => time },
    defineProps: () => props,
    defineEmits: () => noop,
    useI18n: () => ({ t: a => a }),
    useTemplateRef: kind => ref(kind === 'canvas' ? { width: 1280, height: 720 } : null),
    store: { getters: { getFramegenTargetRate: '60' } },
    document: { pictureInPictureElement: null },
    isNeutralPictureMode: () => true,
    normalizeSharpness: () => 0,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: noop,
    MODEL: 'fg2',
    LIGHT_MODEL: 'fg2s',
    stageStore: { get: () => null },
    tuneStore: { get: () => null },
  })
  const player = vm.runInContext(body.slice(start, end) + `
    backend = backendMock
    stream = streamMock
    presenter = { present: () => true, invalidate: () => {} }
    videoSource = { write: () => {} }
    currentSpec = buildStreamSpec(1280, 720)
    streamKey = JSON.stringify({ ...currentSpec, stage: undefined, tune: undefined })
    ensurePacer(0)
    costSampler = new CostSampler(pacer, backend.nudge)
    running = true
    ;({
      capture: metadata => onVideoFrame(metadata, activeEpoch),
      display: now => onDisplayTick(now, activeEpoch),
      rateChange: handleVideoRateChange,
      read: () => ({ state: framegenState.value, reason: lastStatusReason, mid: pacer.report().counters.presented_mids }),
      dispose: freePacer,
    })
  `, appContext)
  t.after(() => player.dispose())
  let frame = 0
  for (let i = 0; i < 600; i++) {
    time = i * (1000 / 60)
    if (i === 180) {
      assert.equal(player.read().reason, 'source-matches-display')
      props.playbackRate = 1
      videoElement.playbackRate = 1
      player.rateChange()
    }
    if (i < 180 || i % 2 === 0) {
      await player.capture({ mediaTime: frame / 30, presentedFrames: ++frame })
    }
    player.display(time)
  }
  assert.equal(player.read().state, 'active')
  assert.ok(player.read().mid > 0)
  t.diagnostic('Interpolated frames after resuming 1x: ' + player.read().mid)
})
