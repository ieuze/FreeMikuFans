const CHINESE_DIGITS = {
  零: 0,
  〇: 0,
  一: 1,
  壹: 1,
  二: 2,
  两: 2,
  贰: 2,
  三: 3,
  叁: 3,
  四: 4,
  肆: 4,
  五: 5,
  伍: 5,
  六: 6,
  陆: 6,
  七: 7,
  柒: 7,
  八: 8,
  捌: 8,
  九: 9,
  玖: 9
}

const CHINESE_NUMERAL_RUN_RE = /[零〇一二三四五六七八九两壹贰叁肆伍陆柒捌玖十拾]+/g
const LARGE_CHINESE_UNIT_RE = /[百千万亿]/

const FLASH_DROP_KEYWORD_RE = /空降|跳伞|指路|拉到|快进|高能|核能|正片|片头|片尾|广告|恰饭|指挥部|跳过|进度条|防剧透|降落|坐标/
const MEASUREMENT_SUFFIX_RE = /^(?:\s*(?:英寸|寸|克|斤|公斤|千米|厘米|毫米|米|元|块|万|亿|%|倍|级|代|版|fps|hz|ghz|mhz|gb|mb|tb|kb|px|kg|cm|mm|nm|mah|wh|w|v|a|℃|度))/i
const VERSION_PREFIX_RE = /[a-z]$/i

// Clean colon time: H:MM:SS or MM:SS (strictly 2-digit seconds, not embedded in decimals/letters)
const STRICT_COLON_TIME_RE = /(?<![\d.a-z])(?:(\d{1,2})\s*[:：]\s*)?(\d{1,2})\s*[:：]\s*(\d{2})(?![\d.])/gi

// Chinese unit time: e.g. 1小时02分30秒, 2分30秒, 2分30, 2分整, 2分半
const CHINESE_UNIT_TIME_RE = /(?<![\d.])(?:(\d{1,2})\s*(?:小时|时)\s*)?(\d{1,2})\s*(?:分钟|分)\s*(?:(\d{1,2})\s*秒?|(整|半))/g

// Bare minutes / seconds ONLY valid with explicit flash-drop keyword
const KEYWORD_MIN_ONLY_RE = /(?<![\d.])(\d{1,2})\s*(?:分钟|分)(?!\s*\d)/g
const KEYWORD_SEC_ONLY_RE = /(?<![\d.])(\d{1,3})\s*秒/g

// Loose separator (`.`, `-`, `—`, `;`, `；`, `m`) ONLY valid with explicit flash-drop keyword
const KEYWORD_LOOSE_TIME_RE = /(?<![\d.a-z])(?:(\d{1,2})\s*[.;；\-—]\s*)?(\d{1,2})\s*(?:[.;；\-—]|m)\s*(\d{2})(?:\s*s)?(?![\d.])/gi

// Hardened relative arrow-key offset: MUST include explicit direction token (rejects bare "一次吃到撑" and "右100下")
const DIRECTION_PREFIX_OFFSET_RE = /(?:(?:向右|往右|右滑|右移|右方向|右向|右下|右箭头|方向键右|右键|按右|右)\s*(?:按|点|敲|拍|快进)?\s*(\d+)(?!\d)\s*(?:下|次|遍|格)|(?:→|⇒|⇢|⇨|⮕|🡆|🠺|🠾|🢒|👉)\s*(?:按|点|敲|拍|快进)?\s*(\d+)(?!\d)\s*(?:下|次|遍|格)?)/g
const DIRECTION_SUFFIX_OFFSET_RE = /(?<!\d)(\d+)\s*(?:下|次|遍|格)\s*(?:向右|往右|右键|右方向|右箭头|右|→|⇒|⇢|⇨|👉)/g

const MIN_JUMP_DELTA_SEC = 5
const MAX_OFFSET_PRESSES = 60
const SECONDS_PER_ARROW_PRESS = 5
const EXISTING_SEGMENT_SUPPRESS_SEC = 5
const CLUSTER_TARGET_TOLERANCE_SEC = 5
const CLUSTER_START_WINDOW_SEC = 25

/**
 * Convert a Chinese numeral token (0..99) to digits. Returns `null` if invalid.
 * @param {string} token
 * @returns {number | null}
 */
function chineseTokenToInt(token) {
  if (!token) {
    return null
  }
  const normalized = token.replaceAll('拾', '十')
  const tenIdx = normalized.indexOf('十')

  if (tenIdx !== -1) {
    if (normalized.indexOf('十', tenIdx + 1) !== -1) {
      return null
    }
    const left = normalized.slice(0, tenIdx)
    const right = normalized.slice(tenIdx + 1)
    let tens = 1
    if (left.length > 0) {
      if (left.length !== 1 || !(left in CHINESE_DIGITS)) {
        return null
      }
      tens = CHINESE_DIGITS[left]
    }
    let ones = 0
    if (right.length > 0) {
      if (right.length !== 1 || !(right in CHINESE_DIGITS)) {
        return null
      }
      ones = CHINESE_DIGITS[right]
    }
    return tens * 10 + ones
  }

  // Digit-by-digit sequence (e.g. "零三" -> 3, "两" -> 2)
  if (normalized.length > 2) {
    return null
  }
  let value = 0
  for (const ch of normalized) {
    if (!(ch in CHINESE_DIGITS)) {
      return null
    }
    value = value * 10 + CHINESE_DIGITS[ch]
  }
  return value
}

/**
 * Stage 1: Normalize Chinese numerals (0..99) in a danmaku string to Arabic digits.
 * Skips numerals adjacent to large units (`百`/`千`/`万`/`亿`).
 * @param {string} text
 * @returns {string}
 */
export function parseChineseNumber(text) {
  if (typeof text !== 'string' || !text) {
    return ''
  }

  return text.replaceAll(CHINESE_NUMERAL_RUN_RE, (match, offset, fullStr) => {
    const prevChar = offset > 0 ? fullStr[offset - 1] : ''
    const nextChar = fullStr[offset + match.length] || ''
    if (LARGE_CHINESE_UNIT_RE.test(prevChar) || LARGE_CHINESE_UNIT_RE.test(nextChar)) {
      return match
    }
    const num = chineseTokenToInt(match)
    return num === null ? match : String(num)
  })
}

/**
 * Validate whether a regex match at `[index, index + matchLen]` is free of version prefixes
 * and measurement suffixes (e.g. rejects `gpt6.3`, `12.5英寸`).
 * @param {string} text
 * @param {number} index
 * @param {number} matchLen
 * @returns {boolean}
 */
function hasCleanBoundary(text, index, matchLen) {
  const before = index > 0 ? text.slice(Math.max(0, index - 1), index) : ''
  if (before && VERSION_PREFIX_RE.test(before)) {
    return false
  }
  const after = text.slice(index + matchLen)
  if (after && MEASUREMENT_SUFFIX_RE.test(after)) {
    return false
  }
  return true
}

/**
 * Stage 2: Parse an absolute target timestamp (in seconds) from danmaku text.
 * Hardened against false positives like `gpt6.3`, `12.5英寸`, `这个4.1离谱`, `12.18`.
 * @param {string} rawText
 * @returns {number | null}
 */
export function parseAbsoluteTimestamp(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return null
  }

  const text = parseChineseNumber(rawText.trim())
  const hasKeyword = FLASH_DROP_KEYWORD_RE.test(rawText) || FLASH_DROP_KEYWORD_RE.test(text)

  // 1. Strict colon timestamps (`MM:SS`, `MM：SS`, `H:MM:SS`)
  STRICT_COLON_TIME_RE.lastIndex = 0
  let match = STRICT_COLON_TIME_RE.exec(text)
  while (match !== null) {
    if (hasCleanBoundary(text, match.index, match[0].length)) {
      const hours = match[1] ? Number.parseInt(match[1], 10) : 0
      const minutes = Number.parseInt(match[2], 10)
      const seconds = Number.parseInt(match[3], 10)
      const validMinutes = match[1] ? minutes < 60 : minutes < 240
      if (hours < 24 && validMinutes && seconds < 60) {
        return hours * 3600 + minutes * 60 + seconds
      }
    }
    match = STRICT_COLON_TIME_RE.exec(text)
  }

  // 2. Chinese unit timestamps (`2分30秒`, `2分30`, `2分整`, `2分半`, `1小时05分20秒`)
  CHINESE_UNIT_TIME_RE.lastIndex = 0
  match = CHINESE_UNIT_TIME_RE.exec(text)
  while (match !== null) {
    if (hasCleanBoundary(text, match.index, match[0].length)) {
      const hours = match[1] ? Number.parseInt(match[1], 10) : 0
      const minutes = Number.parseInt(match[2], 10)
      let seconds = 0
      if (match[3] !== undefined) {
        seconds = Number.parseInt(match[3], 10)
      } else if (match[4] === '半') {
        seconds = 30
      }
      const validMinutes = match[1] ? minutes < 60 : minutes < 240
      if (hours < 24 && validMinutes && seconds < 60) {
        return hours * 3600 + minutes * 60 + seconds
      }
    }
    match = CHINESE_UNIT_TIME_RE.exec(text)
  }

  if (!hasKeyword) {
    return null
  }

  // 3. Keyword-gated loose separator timestamps (`空降 2.30`, `指路 03-15`, `跳伞 2m30s`)
  KEYWORD_LOOSE_TIME_RE.lastIndex = 0
  match = KEYWORD_LOOSE_TIME_RE.exec(text)
  while (match !== null) {
    if (hasCleanBoundary(text, match.index, match[0].length)) {
      const hours = match[1] ? Number.parseInt(match[1], 10) : 0
      const minutes = Number.parseInt(match[2], 10)
      const seconds = Number.parseInt(match[3], 10)
      const validMinutes = match[1] ? minutes < 60 : minutes < 240
      if (hours < 24 && validMinutes && seconds < 60) {
        return hours * 3600 + minutes * 60 + seconds
      }
    }
    match = KEYWORD_LOOSE_TIME_RE.exec(text)
  }

  // 4. Keyword-gated bare minutes (`空降3分钟`) or bare seconds (`快进到45秒`)
  KEYWORD_MIN_ONLY_RE.lastIndex = 0
  match = KEYWORD_MIN_ONLY_RE.exec(text)
  if (match && hasCleanBoundary(text, match.index, match[0].length)) {
    const minutes = Number.parseInt(match[1], 10)
    if (minutes > 0 && minutes < 240) {
      return minutes * 60
    }
  }

  KEYWORD_SEC_ONLY_RE.lastIndex = 0
  match = KEYWORD_SEC_ONLY_RE.exec(text)
  if (match && hasCleanBoundary(text, match.index, match[0].length)) {
    const seconds = Number.parseInt(match[1], 10)
    if (seconds >= MIN_JUMP_DELTA_SEC && seconds < 3600) {
      return seconds
    }
  }

  return null
}

/**
 * Stage 3: Parse relative right-arrow offset expressions (`右3下`, `右三下`, `→4`, `👉2下`).
 * Requires an explicit direction token so ordinary text like `一次吃到撑` is rejected.
 * @param {string} rawText
 * @param {number} currentTimeSec
 * @returns {number | null}
 */
export function parseOffsetTime(rawText, currentTimeSec) {
  if (typeof rawText !== 'string' || !rawText.trim() || !Number.isFinite(Number(currentTimeSec))) {
    return null
  }

  const text = parseChineseNumber(rawText.trim())

  DIRECTION_PREFIX_OFFSET_RE.lastIndex = 0
  let match = DIRECTION_PREFIX_OFFSET_RE.exec(text)
  while (match !== null) {
    const rawCount = match[1] ?? match[2]
    const count = Number.parseInt(rawCount, 10)
    if (count >= 1 && count <= MAX_OFFSET_PRESSES && hasCleanBoundary(text, match.index, match[0].length)) {
      return Number(currentTimeSec) + count * SECONDS_PER_ARROW_PRESS
    }
    match = DIRECTION_PREFIX_OFFSET_RE.exec(text)
  }

  DIRECTION_SUFFIX_OFFSET_RE.lastIndex = 0
  match = DIRECTION_SUFFIX_OFFSET_RE.exec(text)
  while (match !== null) {
    const count = Number.parseInt(match[1], 10)
    if (count >= 1 && count <= MAX_OFFSET_PRESSES && hasCleanBoundary(text, match.index, match[0].length)) {
      return Number(currentTimeSec) + count * SECONDS_PER_ARROW_PRESS
    }
    match = DIRECTION_SUFFIX_OFFSET_RE.exec(text)
  }

  return null
}

/**
 * Format seconds as `MM:SS` or `H:MM:SS`.
 * @param {number} seconds
 * @returns {string}
 */
function formatTimestamp(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/**
 * Choose the highest-consensus target timestamp among clustered danmaku candidates.
 * @param {Array<{ start: number, target: number, text: string }>} items
 * @returns {{ startTime: number, targetTime: number, sampleText: string }}
 */
function pickClusterConsensus(items) {
  const sortedTargets = items.map(i => i.target).sort((a, b) => a - b)
  const medianTarget = sortedTargets[Math.floor((sortedTargets.length - 1) / 2)]

  const exactCounts = new Map()
  for (const item of items) {
    const rounded = Math.round(item.target)
    exactCounts.set(rounded, (exactCounts.get(rounded) || 0) + 1)
  }

  let bestItem = items[0]
  let bestAgreeCount = -1
  let bestExactCount = -1
  let bestMedianDist = Infinity

  for (const item of items) {
    let agreeCount = 0
    for (const other of items) {
      if (Math.abs(other.target - item.target) <= 2) {
        agreeCount++
      }
    }
    const exactCount = exactCounts.get(Math.round(item.target)) || 1
    const medianDist = Math.abs(item.target - medianTarget)

    if (
      agreeCount > bestAgreeCount ||
      (agreeCount === bestAgreeCount && exactCount > bestExactCount) ||
      (agreeCount === bestAgreeCount && exactCount === bestExactCount && medianDist < bestMedianDist)
    ) {
      bestAgreeCount = agreeCount
      bestExactCount = exactCount
      bestMedianDist = medianDist
      bestItem = item
    }
  }

  const targetTime = bestItem.target
  const validStarts = items
    .map(i => i.start)
    .filter(s => s <= targetTime - MIN_JUMP_DELTA_SEC)
    .sort((a, b) => a - b)
  const startTime = validStarts.length > 0 ? validStarts[0] : items[0].start

  return {
    startTime,
    targetTime,
    sampleText: bestItem.text
  }
}

/**
 * Extract hardened BiliFlashDrop segments from loaded Bilibili danmaku items.
 * - Runs 3-stage parser (`parseChineseNumber` -> `parseAbsoluteTimestamp` -> `parseOffsetTime`).
 * - Filters valid jumps (`target >= start + 5 && target <= durationSec`).
 * - Suppresses targets within ±5s of existing crowdsourced/AI segments.
 * - Clusters & deduplicates danmaku targeting similar timestamps, picking highest consensus.
 * @param {Array<{ timeSec?: number, progress?: number, content?: string, text?: string }>} danmakuItems
 * @param {{
 *   durationSec?: number,
 *   existingSegments?: Array<{ startTime: number, endTime?: number, actionType?: string }>,
 *   skipMode?: 'autoSkip' | 'promptToSkip' | 'fastForward' | 'mute' | 'showInSeekBar' | 'doNothing',
 *   color?: string
 * }} [options]
 * @returns {Array<{
 *   uuid: string,
 *   source: 'flashDrop',
 *   category: 'flash_drop',
 *   categoryKey: 'flash_drop',
 *   actionType: 'skip',
 *   skipMode: string,
 *   startTime: number,
 *   endTime: number,
 *   targetTime: number,
 *   color: string,
 *   label: string,
 *   description: string,
 *   votes: number,
 *   isFlashDrop: true
 * }>}
 */
export function extractFlashDropSegments(
  danmakuItems,
  { durationSec = 0, existingSegments = [], skipMode = 'promptToSkip', color = 'Pink' } = {}
) {
  if (!Array.isArray(danmakuItems) || danmakuItems.length === 0 || skipMode === 'doNothing') {
    return []
  }

  const safeDuration = Number.isFinite(Number(durationSec)) && Number(durationSec) > 0
    ? Number(durationSec)
    : 0
  const existing = Array.isArray(existingSegments)
    ? existingSegments.filter(seg => seg && seg.actionType !== 'full' && Number.isFinite(Number(seg.startTime)))
    : []

  /** @type {Array<{ start: number, target: number, text: string }>} */
  const candidates = []

  for (const item of danmakuItems) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const rawContent = typeof item.content === 'string'
      ? item.content
      : (typeof item.text === 'string' ? item.text : '')
    const content = rawContent.trim()
    if (!content) {
      continue
    }

    const start = Number.isFinite(Number(item.timeSec))
      ? Number(item.timeSec)
      : (Number.isFinite(Number(item.progress)) ? Number(item.progress) / 1000 : NaN)

    if (!Number.isFinite(start) || start < 0) {
      continue
    }

    let target = parseAbsoluteTimestamp(content)
    if (target === null) {
      target = parseOffsetTime(content, start)
    }
    if (target === null || !Number.isFinite(target)) {
      continue
    }

    if (target < start + MIN_JUMP_DELTA_SEC) {
      continue
    }
    if (safeDuration > 0 && target > safeDuration) {
      continue
    }

    // Suppress candidates near already-known crowdsourced/AI segments
    const coveredByExisting = existing.some((seg) => {
      const segStart = Number(seg.startTime)
      const segEnd = Number.isFinite(Number(seg.endTime)) ? Number(seg.endTime) : segStart
      const nearTarget = Math.abs(segEnd - target) <= EXISTING_SEGMENT_SUPPRESS_SEC
      const nearStart =
        start >= segStart - EXISTING_SEGMENT_SUPPRESS_SEC &&
        start <= segEnd + EXISTING_SEGMENT_SUPPRESS_SEC
      return nearTarget || nearStart
    })
    if (coveredByExisting) {
      continue
    }

    candidates.push({ start, target, text: content })
  }

  if (candidates.length === 0) {
    return []
  }

  candidates.sort((a, b) => (a.start - b.start) || (a.target - b.target))

  /** @type {Array<{ anchorTarget: number, maxStart: number, items: Array<{ start: number, target: number, text: string }> }>} */
  const clusters = []

  for (const candidate of candidates) {
    let matchedCluster = null
    for (const cluster of clusters) {
      if (
        Math.abs(candidate.target - cluster.anchorTarget) <= CLUSTER_TARGET_TOLERANCE_SEC &&
        candidate.start <= cluster.maxStart + CLUSTER_START_WINDOW_SEC
      ) {
        matchedCluster = cluster
        break
      }
    }

    if (matchedCluster) {
      matchedCluster.items.push(candidate)
      matchedCluster.maxStart = Math.max(matchedCluster.maxStart, candidate.start)
    } else {
      clusters.push({
        anchorTarget: candidate.target,
        maxStart: candidate.start,
        items: [candidate]
      })
    }
  }

  const segments = clusters.map((cluster) => {
    const { startTime, targetTime, sampleText } = pickClusterConsensus(cluster.items)
    const roundedStart = Math.round(startTime * 100) / 100
    const roundedTarget = Math.round(targetTime * 100) / 100
    const snippet = sampleText.length > 36 ? `${sampleText.slice(0, 36)}…` : sampleText

    return {
      uuid: `flashDrop:${Math.round(roundedStart)}-${Math.round(roundedTarget)}`,
      source: /** @type {const} */ ('flashDrop'),
      category: /** @type {const} */ ('flash_drop'),
      categoryKey: /** @type {const} */ ('flash_drop'),
      actionType: /** @type {const} */ ('skip'),
      skipMode,
      startTime: roundedStart,
      endTime: roundedTarget,
      targetTime: roundedTarget,
      color,
      label: formatTimestamp(roundedTarget),
      description: snippet,
      votes: cluster.items.length,
      isFlashDrop: /** @type {const} */ (true)
    }
  })

  segments.sort((a, b) => (a.startTime - b.startTime) || (a.endTime - b.endTime))
  return segments
}

/**
 * Safely parse local per-uploader intro skip rules from JSON string or array.
 * @param {string | any[] | null | undefined} uploaderRulesJson
 * @returns {Array<{ mid: string, name: string, seconds: number, enabled: boolean }>}
 */
export function parseUploaderIntroRules(uploaderRulesJson) {
  let rawList = []
  if (Array.isArray(uploaderRulesJson)) {
    rawList = uploaderRulesJson
  } else if (typeof uploaderRulesJson === 'string' && uploaderRulesJson.trim()) {
    try {
      const parsed = JSON.parse(uploaderRulesJson)
      if (Array.isArray(parsed)) {
        rawList = parsed
      }
    } catch {
      return []
    }
  } else {
    return []
  }

  /** @type {Array<{ mid: string, name: string, seconds: number, enabled: boolean }>} */
  const normalized = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const mid = String(item.mid ?? item.uploaderID ?? '').trim()
    const seconds = Number(item.seconds)
    if (!mid || !Number.isFinite(seconds) || seconds <= 0) {
      continue
    }
    normalized.push({
      mid,
      name: typeof item.name === 'string' ? item.name.trim() : '',
      seconds,
      enabled: item.enabled !== false
    })
  }
  return normalized
}

/**
 * Build a one-shot local `uploaderIntro` segment for the given UP主 `channelId` (`mid`).
 * Respects `enabled` and `seconds > 0 && seconds < videoLengthSeconds - 5`.
 * @param {string | number | null | undefined} channelId
 * @param {number} videoLengthSeconds
 * @param {string | any[] | null | undefined} uploaderRulesJson
 * @param {{
 *   skipMode?: 'autoSkip' | 'promptToSkip' | 'fastForward' | 'mute' | 'showInSeekBar' | 'doNothing',
 *   color?: string
 * }} [options]
 * @returns {{
 *   uuid: string,
 *   source: 'uploaderIntro',
 *   category: 'uploader_intro',
 *   categoryKey: 'uploader_intro',
 *   actionType: 'skip',
 *   skipMode: string,
 *   startTime: number,
 *   endTime: number,
 *   color: string,
 *   label: string,
 *   oneShot: true
 * } | null}
 */
export function buildUploaderIntroSegment(
  channelId,
  videoLengthSeconds,
  uploaderRulesJson,
  { skipMode = 'autoSkip', color = 'Cyan' } = {}
) {
  const cleanMid = String(channelId ?? '').trim()
  if (!cleanMid || skipMode === 'doNothing') {
    return null
  }

  const rules = parseUploaderIntroRules(uploaderRulesJson)
    .filter(rule => rule.enabled && rule.mid === cleanMid)

  if (rules.length === 0) {
    return null
  }

  let bestRule = rules[0]
  for (const rule of rules) {
    if (rule.seconds > bestRule.seconds) {
      bestRule = rule
    }
  }

  const seconds = bestRule.seconds
  const duration = Number(videoLengthSeconds)
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return null
  }
  if (Number.isFinite(duration) && duration > 0 && seconds >= duration - 5) {
    return null
  }

  return {
    uuid: `uploaderIntro:${cleanMid}:${seconds}`,
    source: 'uploaderIntro',
    category: 'uploader_intro',
    categoryKey: 'uploader_intro',
    actionType: 'skip',
    skipMode,
    startTime: 0,
    endTime: seconds,
    color,
    label: bestRule.name || '',
    oneShot: true
  }
}
