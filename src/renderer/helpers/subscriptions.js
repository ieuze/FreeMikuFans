import store from '../store/index'
import { fixUrl, getBilibiliChannelVideos } from './api/bilibili'

const CHUNK_SIZE = 3
const CHUNK_DELAY_MS = 400

/**
 * Sort subscription feed videos newest-first, deduplicating by `videoId`
 * while preserving `videoThumbnails`.
 * @param {any[]} videos
 * @returns {any[]}
 */
export function updateVideoListAfterProcessing(videos) {
  const seen = new Set()
  const videoList = []

  for (const item of videos) {
    if (!item || !item.videoId || seen.has(item.videoId)) continue
    seen.add(item.videoId)
    videoList.push(item)
  }

  videoList.sort((a, b) => {
    return (b.published || 0) - (a.published || 0)
  })

  return videoList
}

/**
 * Fetch the latest uploaded videos for a single subscribed Bilibili UP主 (`mid`)
 * via the Android cursor API (`order: 'pubdate'`), preserving `videoThumbnails`.
 * @param {{ id: string, name?: string, thumbnail?: string }} channel
 * @returns {Promise<{ videos: any[], name: string | null, thumbnailUrl: string | null }>}
 */
export async function fetchBilibiliChannelFeed(channel) {
  const { videos } = await getBilibiliChannelVideos(channel.id, { order: 'pubdate' })

  const normalizedVideos = videos.map((v) => ({
    ...v,
    author: v.author || channel.name || '',
    authorId: String(v.authorId || channel.id),
    videoThumbnails: Array.isArray(v.videoThumbnails) && v.videoThumbnails.length > 0
      ? v.videoThumbnails.map((t) => ({ ...t, url: fixUrl(t.url) }))
      : [],
  }))

  const latestAuthor = normalizedVideos.find((v) => v.author)?.author || null
  const latestThumb = normalizedVideos.find((v) => v.authorThumbnail)?.authorThumbnail || null

  return {
    videos: normalizedVideos,
    name: latestAuthor,
    thumbnailUrl: latestThumb ? fixUrl(latestThumb) : null,
  }
}

/**
 * Fetch latest videos for all subscribed Bilibili UP主 channels with polite throttling
 * (`CHUNK_SIZE = 3`, `CHUNK_DELAY_MS = 400`), updating `subscription-cache.db` (preserving `videoThumbnails`).
 * @param {Array<{ id: string, name?: string, thumbnail?: string }>} channels
 * @param {{
 *   onProgress?: (completed: number, total: number) => void,
 *   onChannelResult?: (channel: any, result: { videos: any[], name: string | null, thumbnailUrl: string | null }) => void,
 *   onChannelError?: (channel: any, error: Error) => void,
 *   updateCache?: boolean
 * }} [options]
 * @returns {Promise<{ videos: any[], subscriptionUpdates: any[], errorChannels: any[] }>}
 */
export async function fetchBilibiliSubscriptionsVideos(
  channels,
  { onProgress, onChannelResult, onChannelError, updateCache = true } = {}
) {
  if (!Array.isArray(channels) || channels.length === 0) {
    return { videos: [], subscriptionUpdates: [], errorChannels: [] }
  }

  const allVideos = []
  const subscriptionUpdates = []
  const errorChannels = []
  let completed = 0

  const processChannel = async (channel) => {
    try {
      const result = await fetchBilibiliChannelFeed(channel)

      if (updateCache) {
        await store.dispatch('updateSubscriptionVideosCacheByChannel', {
          channelId: channel.id,
          videos: result.videos,
        })
      }

      if (result.name || result.thumbnailUrl) {
        subscriptionUpdates.push({
          channelId: channel.id,
          channelName: result.name,
          channelThumbnailUrl: result.thumbnailUrl,
        })
      }

      if (typeof onChannelResult === 'function') {
        onChannelResult(channel, result)
      }

      return result.videos
    } catch (error) {
      console.error(`Failed to fetch Bilibili subscription feed for mid=${channel.id}:`, error)
      errorChannels.push(channel)
      if (typeof onChannelError === 'function') {
        onChannelError(channel, error)
      }
      return []
    } finally {
      completed++
      if (typeof onProgress === 'function') {
        onProgress(completed, channels.length)
      }
    }
  }

  for (let i = 0; i < channels.length; i += CHUNK_SIZE) {
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS))
    }

    const chunk = channels.slice(i, i + CHUNK_SIZE)
    const chunkResults = await Promise.all(chunk.map(processChannel))
    allVideos.push(...chunkResults.flat())
  }

  return {
    videos: updateVideoListAfterProcessing(allVideos),
    subscriptionUpdates,
    errorChannels,
  }
}
