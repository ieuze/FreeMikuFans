import store from '../store/index'

const DEFAULT_BSB_URL = 'https://bsbsb.top'

async function getVideoHash(videoId) {
  const videoIdBuffer = new TextEncoder().encode(videoId)

  const hashBuffer = await crypto.subtle.digest('SHA-256', videoIdBuffer)
  const hashArray = new Uint8Array(hashBuffer)

  return hashArray[0].toString(16).padStart(2, '0') +
    hashArray[1].toString(16).padStart(2, '0')
}

/**
 * @typedef {'sponsor' | 'selfpromo' | 'interaction' | 'intro' | 'outro' | 'preview' | 'music_offtopic' | 'filler'} SponsorBlockCategory
 */

/**
 * Fetch skip segments from BilibiliSponsorBlock (`https://bsbsb.top` by default).
 * Supports passing optional `cid` for multi-P Bilibili videos.
 * @param {string} videoId Bilibili BV ID
 * @param {SponsorBlockCategory[]} categories
 * @param {number | string | null} [cid]
 * @returns {Promise<{
 *   UUID: string,
 *   actionType: string,
 *   category: SponsorBlockCategory,
 *   description: string,
 *   locked: 1|0,
 *   segment: [number, number],
 *   videoDuration: number,
 *   votes: number
 * }[]>}
 */
export async function sponsorBlockSkipSegments(videoId, categories, cid = null) {
  const videoIdHashPrefix = await getVideoHash(videoId)
  const baseUrl = (store.getters.getSponsorBlockUrl || DEFAULT_BSB_URL).replace(/\/+$/, '')
  let requestUrl = `${baseUrl}/api/skipSegments/${videoIdHashPrefix}?categories=${encodeURIComponent(JSON.stringify(categories))}`
  if (cid != null && cid !== '') {
    requestUrl += `&cid=${encodeURIComponent(String(cid))}`
  }

  try {
    const response = await fetch(requestUrl)

    // 404 means that there are no segments registered for the video
    if (response.status === 404) {
      return []
    }

    // Sometimes the BilibiliSponsorBlock server goes down or returns other errors
    if (!response.ok) {
      throw new Error(await response.text())
    }

    const json = await response.json()
    if (!Array.isArray(json)) {
      return []
    }

    const emptyArray = []
    return json.flatMap((result) => {
      if (result.videoID !== videoId) {
        return emptyArray
      }
      if (cid != null && cid !== '' && result.cid != null && String(result.cid) !== String(cid)) {
        return emptyArray
      }
      return Array.isArray(result.segments) ? result.segments : emptyArray
    })
  } catch (error) {
    console.error('failed to fetch BilibiliSponsorBlock segments', requestUrl, error)
    throw error
  }
}
