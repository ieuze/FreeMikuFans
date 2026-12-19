import { execFileSync } from 'child_process'
import fs from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')
const MANIFEST_PATH = path.join(__dirname, 'upstream-extensions.json')
const HTTP_TIMEOUT_MS = 15_000
const USER_AGENT = 'FreeMikuFans-UpstreamChecker/1.0'

let rateLimitRemaining = null
let githubRateLimited = false

function parseArgs(argv) {
  const options = {
    diff: false,
    probeOta: false,
    json: false,
    strict: false,
    only: [],
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--diff') {
      options.diff = true
    } else if (arg === '--probe-ota') {
      options.probeOta = true
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--strict') {
      options.strict = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--only' && i + 1 < argv.length) {
      i += 1
      for (const item of argv[i].split(',')) {
        const trimmed = item.trim().toLowerCase()
        if (trimmed) {
          options.only.push(trimmed)
        }
      }
    } else if (arg.startsWith('--only=')) {
      for (const item of arg.slice('--only='.length).split(',')) {
        const trimmed = item.trim().toLowerCase()
        if (trimmed) {
          options.only.push(trimmed)
        }
      }
    }
  }

  return options
}

function getGitHubHeaders() {
  /** @type {Record<string, string>} */
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28',
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  return headers
}

async function fetchJson(url, headers = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    })

    const remaining = res.headers.get('x-ratelimit-remaining')
    if (remaining !== null) {
      const parsed = Number.parseInt(remaining, 10)
      if (Number.isFinite(parsed)) {
        rateLimitRemaining = parsed
        if (parsed === 0) {
          githubRateLimited = true
        }
      }
    }

    if (res.status === 403 || res.status === 429) {
      if (url.startsWith('https://api.github.com/')) {
        githubRateLimited = true
      }
      return { ok: false, status: res.status, rateLimited: true, data: null }
    }

    if (!res.ok) {
      return { ok: false, status: res.status, rateLimited: false, data: null }
    }

    const data = await res.json()
    return { ok: true, status: res.status, rateLimited: false, data }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      rateLimited: false,
      data: null,
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    clearTimeout(timer)
  }
}

function gitLsRemote(repo, branch) {
  try {
    const output = execFileSync(
      'git',
      ['ls-remote', `https://github.com/${repo}.git`, `refs/heads/${branch}`, 'refs/tags/*'],
      { cwd: REPO_ROOT, encoding: 'utf8', timeout: HTTP_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let branchSha = null
    const tags = []
    for (const line of output.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) {
        continue
      }
      const [sha, ref] = trimmed.split(/\s+/)
      if (ref === `refs/heads/${branch}`) {
        branchSha = sha
      } else if (ref && ref.startsWith('refs/tags/') && !ref.endsWith('^{}')) {
        tags.push(ref.slice('refs/tags/'.length))
      }
    }
    return { ok: Boolean(branchSha), branchSha, tags }
  } catch (err) {
    return {
      ok: false,
      branchSha: null,
      tags: [],
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

function getLocalChangedFilesSince(commitSha) {
  if (!commitSha) {
    return new Set()
  }
  try {
    const output = execFileSync(
      'git',
      ['diff', '--name-only', `${commitSha}..HEAD`],
      { cwd: REPO_ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    return new Set(output.split(/\r?\n/).map(line => line.trim()).filter(Boolean))
  } catch {
    return new Set()
  }
}

function matchesWatchPath(filePath, watchPaths) {
  if (!Array.isArray(watchPaths) || watchPaths.length === 0) {
    return true
  }
  const normalized = filePath.replaceAll('\\', '/')
  return watchPaths.some((pattern) => {
    const clean = pattern.replaceAll('\\', '/')
    if (clean.endsWith('/')) {
      return normalized.startsWith(clean)
    }
    return normalized === clean || normalized.startsWith(`${clean}/`)
  })
}

function matchesDeletedPath(filePath, deletedPaths) {
  if (!Array.isArray(deletedPaths) || deletedPaths.length === 0) {
    return false
  }
  const normalized = filePath.replaceAll('\\', '/')
  return deletedPaths.some((entry) => {
    const clean = entry.replaceAll('\\', '/')
    if (clean.endsWith('/')) {
      return normalized.startsWith(clean)
    }
    return normalized === clean
  })
}

function normalizeTag(tag) {
  if (typeof tag !== 'string') {
    return null
  }
  return tag.trim().replace(/^v/i, '')
}

function shortSha(sha) {
  return typeof sha === 'string' && sha.length >= 9 ? sha.slice(0, 9) : (sha || '-')
}

async function fetchLatestCommitAndRelease(entry) {
  const headers = getGitHubHeaders()
  let latestCommit = null
  let latestCommitDate = null
  let latestTag = null
  let latestReleaseUrl = null
  let latestReleaseData = null
  let usedGitFallback = false
  let error = null

  if (!githubRateLimited) {
    const branchRes = await fetchJson(
      `https://api.github.com/repos/${entry.repo}/commits/${encodeURIComponent(entry.branch)}`,
      headers
    )
    if (branchRes.ok && branchRes.data?.sha) {
      latestCommit = branchRes.data.sha
      latestCommitDate = branchRes.data.commit?.committer?.date || branchRes.data.commit?.author?.date || null
    } else if (branchRes.rateLimited || branchRes.status === 0) {
      error = branchRes.error || `HTTP ${branchRes.status}`
    }
  }

  if (!latestCommit) {
    const ls = gitLsRemote(entry.repo, entry.branch)
    if (ls.ok) {
      latestCommit = ls.branchSha
      usedGitFallback = true
      error = null
    } else {
      error = ls.error || error || 'Unable to query upstream repository'
    }
  }

  const needsRelease = entry.trackingMode === 'both' || entry.trackingMode === 'release'
  if (needsRelease && githubRateLimited) {
    error ??= 'Cannot check release while GitHub is rate limited'
  } else if (needsRelease) {
    const relRes = await fetchJson(
      `https://api.github.com/repos/${entry.repo}/releases/latest`,
      headers
    )
    if (relRes.ok && relRes.data?.tag_name) {
      latestTag = relRes.data.tag_name
      latestReleaseUrl = relRes.data.html_url || null
      latestReleaseData = relRes.data
    } else {
      error ??= `Release metadata unavailable (${relRes.error || `HTTP ${relRes.status}`})`
    }
  }

  return {
    latestCommit,
    latestCommitDate,
    latestTag,
    latestReleaseUrl,
    latestReleaseData,
    usedGitFallback,
    error,
  }
}

async function probeTargetOta(entry, latestReleaseData) {
  const ota = entry.runtimeOta
  if (!ota) {
    return null
  }

  if (ota.mirrorNodesUrl) {
    const res = await fetchJson(ota.mirrorNodesUrl, { Accept: 'application/json', 'User-Agent': USER_AGENT })
    if (res.ok && Array.isArray(res.data?.nodes)) {
      const total = res.data.nodes.length
      const online = res.data.nodes.filter(n => n && n.online !== false && n.ready !== false).length
      return {
        ok: online > 0,
        summary: `OTA nodes: ${online}/${total} online`,
        online,
        total,
        updatedAt: res.data.updatedAt || null,
      }
    }
    return {
      ok: false,
      summary: `OTA mirror nodes probe failed (HTTP ${res.status})`,
      status: res.status,
    }
  }

  if (ota.releasesLatestUrl && ota.assetPattern) {
    const release = latestReleaseData
    if (!release) {
      return { ok: false, summary: 'Release metadata unavailable' }
    }
    const regex = new RegExp(ota.assetPattern, 'i')
    const asset = Array.isArray(release.assets)
      ? release.assets.find(item => typeof item?.name === 'string' && regex.test(item.name))
      : null
    if (!asset) {
      return { ok: false, summary: `No asset matching ${ota.assetPattern}` }
    }
    const hasNativeDigest = typeof asset.digest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(asset.digest)
    const hasChecksumFile = ota.checksumAsset
      ? release.assets.some(item => item?.name === ota.checksumAsset)
      : false
    const sizeMiB = (asset.size / (1024 * 1024)).toFixed(2)
    return {
      ok: hasNativeDigest || hasChecksumFile,
      summary: `${asset.name} (${sizeMiB} MiB, SHA-256 ${hasNativeDigest ? 'digest' : (hasChecksumFile ? 'checksum file' : 'missing')})`,
      assetName: asset.name,
      assetSize: asset.size,
      digest: asset.digest || null,
    }
  }

  if (ota.catalogSourcePath) {
    const ref = latestReleaseData?.tag_name || entry.pinnedTag || entry.branch
    const rawUrl = `https://raw.githubusercontent.com/${entry.repo}/${encodeURIComponent(ref)}/${ota.catalogSourcePath}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS)
    try {
      const res = await fetch(rawUrl, { method: 'GET', headers: { 'User-Agent': USER_AGENT }, signal: controller.signal })
      if (!res.ok) {
        return { ok: false, summary: `Catalog source HTTP ${res.status}` }
      }
      const text = await res.text()
      const hasPool = text.includes('CANDIDATE_POOL') && text.includes('CDN_HOSTS')
      return {
        ok: hasPool,
        summary: hasPool ? `Catalog source OK (${ref}, ${text.length} B)` : 'Catalog source missing expected constants',
        ref,
      }
    } catch (err) {
      return { ok: false, summary: `Catalog probe error: ${err instanceof Error ? err.message : String(err)}` }
    } finally {
      clearTimeout(timer)
    }
  }

  if (ota.catalogUrl) {
    const res = await fetchJson(ota.catalogUrl, { Accept: 'application/json', 'User-Agent': USER_AGENT })
    return {
      ok: res.ok,
      summary: res.ok ? 'Server catalog JSON reachable' : `Server catalog HTTP ${res.status}`,
    }
  }

  return null
}

async function checkTarget(entry, { isBase, diff, probeOta }) {
  const remote = await fetchLatestCommitAndRelease(entry)
  const pinnedCommit = entry.pinnedCommit || null
  const pinnedTag = entry.pinnedTag || null

  const commitChanged = Boolean(remote.latestCommit && pinnedCommit && remote.latestCommit !== pinnedCommit)
  const tagChanged = Boolean(
    remote.latestTag &&
    pinnedTag &&
    normalizeTag(remote.latestTag) !== normalizeTag(pinnedTag)
  )

  let aheadBy = 0
  let commits = []
  let coreChangedFiles = []
  const nonCoreChangedFiles = []
  let conflictSummary = null
  let comparisonError = diff && commitChanged ? 'Cannot compare upstream commits' : null

  if (commitChanged && !githubRateLimited && !remote.usedGitFallback) {
    const compareRes = await fetchJson(
      `https://api.github.com/repos/${entry.repo}/compare/${pinnedCommit}...${remote.latestCommit}`,
      getGitHubHeaders()
    )
    if (compareRes.ok && Array.isArray(compareRes.data?.files)) {
      comparisonError = null
      aheadBy = compareRes.data.ahead_by || 0
      const files = Array.isArray(compareRes.data.files) ? compareRes.data.files : []

      if (diff && Array.isArray(compareRes.data.commits)) {
        commits = compareRes.data.commits.map(c => ({
          sha: shortSha(c.sha),
          message: (c.commit?.message || '').split(/\r?\n/)[0],
        }))
      }

      if (isBase) {
        const localChanged = getLocalChangedFilesSince(entry.localMergeCommit)
        const deleteConflicts = []
        const mergeConflictRisks = []
        const cleanMerges = []

        for (const file of files) {
          const filename = file.filename
          if (matchesDeletedPath(filename, entry.deletedUpstreamPaths)) {
            deleteConflicts.push(filename)
          } else if (localChanged.has(filename)) {
            mergeConflictRisks.push(filename)
          } else {
            cleanMerges.push(filename)
          }
        }

        conflictSummary = {
          deleteConflicts,
          mergeConflictRisks,
          cleanMerges,
        }
        coreChangedFiles = [...deleteConflicts, ...mergeConflictRisks, ...cleanMerges]
      } else {
        for (const file of files) {
          if (matchesWatchPath(file.filename, entry.upstreamWatchPaths)) {
            coreChangedFiles.push(file.filename)
          } else {
            nonCoreChangedFiles.push(file.filename)
          }
        }
      }
    }
  }

  let status = 'up-to-date'
  let hasActionableUpdate = false
  if (tagChanged) {
    status = 'new-release'
    hasActionableUpdate = true
  } else if (commitChanged) {
    if (!isBase && coreChangedFiles.length === 0 && nonCoreChangedFiles.length > 0) {
      status = 'docs-only'
    } else {
      status = 'behind'
      hasActionableUpdate = true
    }
  }

  const otaProbe = probeOta ? await probeTargetOta(entry, remote.latestReleaseData) : null
  const error = remote.error || comparisonError || (otaProbe?.ok === false ? otaProbe.summary : null)
  if (error) {
    status = 'error'
  }

  return {
    id: entry.id,
    name: entry.name,
    repo: entry.repo,
    branch: entry.branch,
    trackingMode: entry.trackingMode,
    isBase,
    license: entry.license,
    weightsLicense: entry.weightsLicense || null,
    pinnedTag,
    pinnedCommit,
    latestTag: remote.latestTag,
    latestCommit: remote.latestCommit,
    latestCommitDate: remote.latestCommitDate,
    latestReleaseUrl: remote.latestReleaseUrl,
    usedGitFallback: remote.usedGitFallback,
    aheadBy,
    status,
    hasActionableUpdate,
    coreChangedFiles,
    nonCoreChangedFiles,
    conflictSummary,
    commits,
    otaProbe,
    error,
  }
}

function formatStatusLabel(result) {
  if (result.status === 'error') {
    return `error (${result.error})`
  }
  if (result.status === 'new-release') {
    return `NEW RELEASE ${result.latestTag}`
  }
  if (result.status === 'docs-only') {
    return `+${result.aheadBy || '?'} non-core commit(s)`
  }
  if (result.status === 'behind') {
    return `+${result.aheadBy || '?'} commit(s)`
  }
  return 'up to date'
}

function formatImpact(result) {
  const parts = []
  if (result.isBase && result.conflictSummary) {
    const { deleteConflicts, mergeConflictRisks, cleanMerges } = result.conflictSummary
    parts.push(
      `${deleteConflicts.length} del-conflict, ${mergeConflictRisks.length} risk, ${cleanMerges.length} clean`
    )
  } else if (result.status === 'docs-only') {
    parts.push(`0 watched files (${result.nonCoreChangedFiles.length} non-core)`)
  } else if (result.coreChangedFiles.length > 0) {
    parts.push(`${result.coreChangedFiles.length} watched file(s) changed`)
  }
  if (result.otaProbe?.summary) {
    parts.push(result.otaProbe.summary)
  }
  return parts.length > 0 ? parts.join(' | ') : '-'
}

function printTable(report, showDiff) {
  const dateStr = report.checkedAt.slice(0, 10)
  console.log(`FreeMikuFans Upstream Sync Report (${dateStr})`)
  console.log('-'.repeat(108))
  console.log(
    `${'Target'.padEnd(24)} ${'Pinned'.padEnd(12)} ${'Latest'.padEnd(12)} ${'Status'.padEnd(24)} Impact / Action`
  )
  console.log('-'.repeat(108))

  for (const r of report.results) {
    const pinnedDisp = r.trackingMode === 'commit'
      ? shortSha(r.pinnedCommit)
      : (r.pinnedTag || shortSha(r.pinnedCommit))
    const latestDisp = r.trackingMode === 'commit'
      ? shortSha(r.latestCommit)
      : (r.latestTag || shortSha(r.latestCommit))
    console.log(
      `${r.id.padEnd(24)} ${String(pinnedDisp).padEnd(12)} ${String(latestDisp).padEnd(12)} ${formatStatusLabel(r).padEnd(24)} ${formatImpact(r)}`
    )

    if (showDiff && (r.commits.length > 0 || r.coreChangedFiles.length > 0)) {
      for (const c of r.commits.slice(0, 10)) {
        console.log(`    commit ${c.sha}: ${c.message}`)
      }
      if (r.isBase && r.conflictSummary) {
        for (const f of r.conflictSummary.deleteConflicts) {
          console.log(`    [DELETE-CONFLICT] ${f}`)
        }
        for (const f of r.conflictSummary.mergeConflictRisks) {
          console.log(`    [MERGE-CONFLICT-RISK] ${f}`)
        }
      } else {
        for (const f of r.coreChangedFiles.slice(0, 12)) {
          console.log(`    [WATCHED] ${f}`)
        }
      }
    }
  }

  console.log('-'.repeat(108))
  if (report.rateLimitRemaining !== null) {
    console.log(`GitHub API remaining: ${report.rateLimitRemaining}`)
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log('Usage: node _scripts/check-upstream.mjs [--diff] [--probe-ota] [--only <id,...>] [--json] [--strict]')
    console.log('Strict exit codes: 0 current, 1 incomplete check, 2 actionable updates')
    return
  }

  const rawManifest = await fs.readFile(MANIFEST_PATH, 'utf8')
  const manifest = JSON.parse(rawManifest)

  const targets = [
    { entry: manifest.upstreamBase, isBase: true },
    ...manifest.extensions.map(entry => ({ entry, isBase: false })),
  ].filter(({ entry }) => {
    if (options.only.length === 0) {
      return true
    }
    return options.only.includes(entry.id.toLowerCase())
  })

  if (targets.length === 0) {
    console.error(`No matching upstream targets for --only=${options.only.join(',')}`)
    process.exitCode = 1
    return
  }

  const results = []
  for (const { entry, isBase } of targets) {
    results.push(await checkTarget(entry, {
      isBase,
      diff: options.diff,
      probeOta: options.probeOta,
    }))
  }

  const actionableCount = results.filter(r => r.hasActionableUpdate).length
  const errorCount = results.filter(r => r.status === 'error').length
  const report = {
    schemaVersion: manifest.schemaVersion,
    checkedAt: new Date().toISOString(),
    rateLimitRemaining,
    actionableCount,
    errorCount,
    results,
  }

  if (options.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    printTable(report, options.diff)
  }

  if (options.strict) {
    process.exitCode = errorCount > 0 ? 1 : actionableCount > 0 ? 2 : 0
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
