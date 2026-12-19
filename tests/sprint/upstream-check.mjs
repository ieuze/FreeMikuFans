import assert from 'node:assert/strict'
import childProcess, { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { test } from 'node:test'

// Preload this file in a separate process so the real CLI sets the exit code.
// Neither the REST API nor the Git fallback should reach the network.
const scenario = process.env.FMF_UPSTREAM_FIXTURE
if (scenario) {
  const manifest = JSON.parse(readFileSync('_scripts/upstream-extensions.json', 'utf8'))
  const entry = manifest.extensions.find(item => item.id === 'framegen')
  childProcess.execFileSync = () => { throw new Error('git offline') }
  syncBuiltinESMExports()
  globalThis.fetch = async (url) => {
    if (scenario === 'offline') { throw new Error('offline') }
    if (url.includes('/commits/')) {
      const sha = scenario === 'compare-down' ? 'a'.repeat(40) : entry.pinnedCommit
      return Response.json({ sha })
    }
    if (url.includes('/releases/latest') && scenario !== 'release-down') {
      return Response.json({
        tag_name: scenario === 'new-release' ? 'v99.0.0' : entry.pinnedTag,
        assets: scenario === 'ota-failed'
          ? []
          : [{
              name: 'framegen-chrome.zip',
              size: 2504181,
              digest: 'sha256:' + '0'.repeat(64)
            }]
      })
    }
    return new Response('', { status: 503 })
  }
} else {
  for (const [name, code, status] of [
    ['current', 0, 'up-to-date'],
    ['new-release', 2, 'new-release'],
    ['offline', 1, 'error'],
    ['release-down', 1, 'error'],
    ['ota-failed', 1, 'error'],
    ['compare-down', 1, 'error']
  ]) {
    test('strict upstream check / ' + name, () => {
      const result = spawnSync(process.execPath, [
        '--import', import.meta.url, '_scripts/check-upstream.mjs',
        '--strict', '--diff', '--json', '--only', 'framegen', '--probe-ota'
      ], {
        env: { ...process.env, FMF_UPSTREAM_FIXTURE: name, GH_TOKEN: '', GITHUB_TOKEN: '' },
        encoding: 'utf8',
        timeout: 10000
      })
      assert.equal(result.status, code, result.stderr)
      const report = JSON.parse(result.stdout)
      assert.equal(report.errorCount, code === 1 ? 1 : 0)
      assert.equal(report.results[0].status, status)
      assert.equal(report.results[0].otaProbe.ok, !['offline', 'release-down', 'ota-failed'].includes(name))
    })
  }
}
