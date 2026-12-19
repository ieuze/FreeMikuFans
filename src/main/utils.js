/**
 * @param {string | URL} url
 */
export function isFreeTubeUrl(url) {
  let url_

  if (url instanceof URL) {
    url_ = url
  } else {
    url_ = URL.parse(url)
  }

  if (process.env.NODE_ENV === 'development') {
    return url_ !== null && url_.protocol === 'http:' && url_.host === 'localhost:9080' && (url_.pathname === '/' || url_.pathname === '/index.html')
  } else {
    return url_ !== null && url_.protocol === 'app:' && url_.host === 'bundle' && (url_.pathname === '/' || url_.pathname === '/index.html')
  }
}

const ALLOWED_BILI_FETCH_EXACT_HOSTS = new Set([
  'bilibili.com',
  'bsbsb.top',
  'bsb.prts.cc',
  'bsb.mugendaimewtype.com',
  'eo.bsb.9612306.xyz',
  'bsb.0doo.dev',
])

const ALLOWED_BILI_FETCH_SUFFIXES = [
  '.bilibili.com',
  '.hdslb.com',
  '.bilivideo.com',
  '.bilivideo.cn',
  '.bilivideo.net',
  '.akamaized.net',
  '.bsbsb.top',
  '.bsb.9612306.xyz',
]

/**
 * Validates that a URL is HTTP(S) and targets an allowed Bilibili or BilibiliSponsorBlock host.
 * @param {string} rawUrl
 * @returns {URL | null}
 */
export function parseAllowedBiliUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return null
  }

  const parsed = URL.parse(rawUrl)
  if (parsed === null || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    return null
  }

  const host = parsed.hostname.toLowerCase()
  if (
    ALLOWED_BILI_FETCH_EXACT_HOSTS.has(host) ||
    ALLOWED_BILI_FETCH_SUFFIXES.some(suffix => host.endsWith(suffix))
  ) {
    return parsed
  }

  return null
}

/**
 * Validates that a URL is an allowed Bilibili short-link redirect host (b23.tv / bili2233.cn).
 * @param {string} rawUrl
 * @returns {URL | null}
 */
export function parseAllowedBiliRedirectUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return null
  }

  const parsed = URL.parse(rawUrl)
  if (parsed === null || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    return null
  }

  const host = parsed.hostname.toLowerCase()
  if (
    host === 'b23.tv' ||
    host.endsWith('.b23.tv') ||
    host === 'bili2233.cn' ||
    host.endsWith('.bili2233.cn')
  ) {
    return parsed
  }

  return null
}

const BILIBILI_MEDIA_CDN_EXACT_HOSTS = new Set([
  'bilivideo.com',
  'bilivideo.cn',
  'bilivideo.net',
  'szbdyd.com',
  'mountaintoys.cn',
  'acgvideo.com',
])

const BILIBILI_MEDIA_CDN_SUFFIXES = [
  '.bilivideo.com',
  '.bilivideo.cn',
  '.bilivideo.net',
  '.szbdyd.com',
  '.mountaintoys.cn',
  '.acgvideo.com',
]

/**
 * Returns true if the URL targets a Bilibili video/audio media CDN host
 * (e.g. `*.bilivideo.com`, `*.bilivideo.cn`, `*.bilivideo.net`, `*.szbdyd.com`,
 * `*.mountaintoys.cn`, `*.acgvideo.com`, or `*.akamaized.net` matching `/upos-` or `/upgcxcode/`).
 * @param {string | URL} url
 * @returns {boolean}
 */
export function isBilibiliMediaCdnUrl(url) {
  const urlObj = url instanceof URL
    ? url
    : (typeof url === 'string' ? URL.parse(url) : null)
  if (urlObj === null) {
    return false
  }

  const host = urlObj.hostname.toLowerCase()

  if (
    BILIBILI_MEDIA_CDN_EXACT_HOSTS.has(host) ||
    BILIBILI_MEDIA_CDN_SUFFIXES.some(suffix => host.endsWith(suffix))
  ) {
    return true
  }

  if (host.endsWith('.akamaized.net')) {
    const href = urlObj.href
    return href.includes('/upos-') || href.includes('/upgcxcode/')
  }

  return false
}

const BILIBILI_WEB_REQUEST_SUFFIXES = [
  '.bilibili.com',
  '.hdslb.com',
  '.biliplus.com',
  '.b23.tv',
]

/**
 * Returns true if the URL belongs to a Bilibili API, image, or DASH media CDN host
 * that requires Bilibili Referer / Origin / header forwarding in Electron webRequest hooks.
 * @param {URL} urlObj
 * @returns {boolean}
 */
export function isBilibiliWebRequestUrl(urlObj) {
  const host = urlObj.hostname.toLowerCase()

  if (
    host === 'bilibili.com' ||
    host === 'hdslb.com' ||
    host === 'b23.tv' ||
    BILIBILI_WEB_REQUEST_SUFFIXES.some(suffix => host.endsWith(suffix))
  ) {
    return true
  }

  return isBilibiliMediaCdnUrl(urlObj)
}
