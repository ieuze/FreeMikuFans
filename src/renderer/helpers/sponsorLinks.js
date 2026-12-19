import { ensureBsbSponsorRules, getCachedBsbOtaSponsorRegex } from './sponsorblock.js'

// Batch a page of comments. Untrusted patterns run off the UI thread and can
// only return flags. A slow or unavailable worker leaves the comments visible.
let batch = []

async function checkBatch() {
  try {
    await ensureBsbSponsorRules()
  } catch {
    // A previous ruleset may still be available offline.
  }
  const requests = batch
  batch = []
  let worker
  let timeout
  function finish(matches = []) {
    clearTimeout(timeout)
    worker?.terminate()
    requests.forEach(({ resolve }, index) => resolve(matches[index] === true))
  }
  try {
    const rules = getCachedBsbOtaSponsorRegex().map(({ id, regex }) => ({ id, regex }))
    if (!rules.length) {
      finish()
      return
    }
    worker = new Worker(new URL('./sponsorLinksWorker.js', import.meta.url), { type: 'module' })
    timeout = setTimeout(finish, 1000)
    worker.onmessage = ({ data }) => finish(data)
    worker.onerror = () => finish()
    worker.postMessage({ rules, texts: requests.map(item => item.text) })
  } catch {
    finish()
  }
}

/** @param {string} text */
export function checkSponsorLink(text) {
  return new Promise((resolve) => {
    batch.push({ text, resolve })
    if (batch.length === 1) {
      queueMicrotask(checkBatch)
    }
  })
}
