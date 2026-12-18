import { getBilibiliChannelInfo } from './api/bilibili'

/**
 * Check whether an ID is a valid numeric Bilibili UP主 `mid`.
 * @param {string | number} id
 * @returns {boolean}
 */
export function checkBilibiliChannelId(id) {
  return /^\d+$/.test(String(id ?? '').trim())
}

/**
 * Look up a Bilibili UP主's display name, avatar, and route link for tag chips
 * (hidden channels & SponsorBlock excluded channels).
 * @param {string | number} id
 * @returns {Promise<{ icon: string, iconHref: string, preferredName: string } | { invalidId: boolean }>}
 */
export async function findChannelTagInfo(id) {
  const trimmed = String(id ?? '').trim()
  if (!checkBilibiliChannelId(trimmed)) {
    return { invalidId: true }
  }

  try {
    const channel = await getBilibiliChannelInfo(trimmed)
    if (!channel || !channel.name) {
      return { invalidId: true }
    }

    return {
      preferredName: channel.name,
      icon: channel.thumbnail || '',
      iconHref: `/channel/${channel.id}`,
    }
  } catch (err) {
    if (err.biliCode === -404) {
      return { invalidId: true }
    }
    console.error(err)
    return { preferredName: '', icon: '', iconHref: '', err }
  }
}
