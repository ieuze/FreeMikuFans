// cleanup expired images once every 5 mins
const CLEANUP_INTERVAL = 300_000

// images expire after 2 hours if no expiry information is found in the http headers
const FALLBACK_MAX_AGE = 7200

// cap in-memory image cache size to prevent unbounded memory growth
const MAX_CACHE_ENTRIES = 500

export class ImageCache {
  constructor(maxEntries = MAX_CACHE_ENTRIES) {
    this._cache = new Map()
    this._maxEntries = maxEntries

    const timer = setInterval(this._cleanup.bind(this), CLEANUP_INTERVAL)
    timer.unref?.()
  }

  add(url, mimeType, data, expiry) {
    if (this._cache.has(url)) {
      this._cache.delete(url)
    }

    this._cache.set(url, { mimeType, data, expiry })

    while (this._cache.size > this._maxEntries) {
      const oldestKey = this._cache.keys().next().value
      this._cache.delete(oldestKey)
    }
  }

  has(url) {
    return this._cache.has(url)
  }

  get(url) {
    const entry = this._cache.get(url)

    if (!entry) {
      // this should never happen as the `has` method should be used to check for the existence first
      throw new Error(`No image cache entry for ${url}`)
    }

    // refresh LRU recency
    this._cache.delete(url)
    this._cache.set(url, entry)

    return {
      data: entry.data,
      mimeType: entry.mimeType
    }
  }

  _cleanup() {
    // seconds since 1970-01-01 00:00:00
    const now = Math.trunc(Date.now() / 1000)

    for (const [key, entry] of this._cache.entries()) {
      if (entry.expiry <= now) {
        this._cache.delete(key)
      }
    }
  }
}

/**
 * Extracts the cache expiry timestamp of image from HTTP headers
 * @param {Record<string, string>} headers
 * @returns a timestamp in seconds
 */
export function extractExpiryTimestamp(headers) {
  const maxAgeRegex = /max-age=(\d+)/

  const cacheControl = headers['cache-control']
  if (cacheControl && maxAgeRegex.test(cacheControl)) {
    let maxAge = parseInt(cacheControl.match(maxAgeRegex)[1])

    if (headers.age) {
      maxAge -= parseInt(headers.age)
    }

    // we don't need millisecond precision, so we can store it as seconds to use less memory
    return Math.trunc(Date.now() / 1000) + maxAge
  } else if (headers.expires) {
    // https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Expires

    return Math.trunc(Date.parse(headers.expires) / 1000)
  } else {
    return Math.trunc(Date.now() / 1000) + FALLBACK_MAX_AGE
  }
}

/**
 * Returns required HTTP request headers for fetching an image via imagecache://
 * (e.g. Referer for Bilibili's *.hdslb.com CDN, which returns 403 without it).
 * @param {string} url
 * @returns {Record<string, string>}
 */
export function getImageRequestHeaders(url) {
  const parsed = URL.parse(url)
  if (parsed !== null) {
    const host = parsed.hostname.toLowerCase()
    if (host === 'hdslb.com' || host.endsWith('.hdslb.com')) {
      return {
        Referer: 'https://www.bilibili.com/'
      }
    }
  }

  return {}
}
