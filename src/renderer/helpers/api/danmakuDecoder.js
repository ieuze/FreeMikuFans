const utf8Decoder = new TextDecoder('utf-8')

/**
 * Read an unsigned protobuf base-128 varint starting at `pos`.
 * @param {Uint8Array} bytes
 * @param {number} pos
 * @returns {[bigint, number]}
 */
function readVarint(bytes, pos) {
  let val = 0n
  let shift = 0n
  while (pos < bytes.length) {
    const b = bytes[pos++]
    val |= BigInt(b & 0x7f) << shift
    if ((b & 0x80) === 0) {
      return [val, pos]
    }
    shift += 7n
    if (shift > 70n) {
      throw new Error('Protobuf varint overflow')
    }
  }
  throw new Error('Truncated protobuf varint')
}

/**
 * Parse top-level protobuf wire fields within `[start, end)`.
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {number} end
 */
function parseFields(bytes, start = 0, end = bytes.length) {
  const fields = []
  let pos = start
  while (pos < end) {
    let tag
    ;[tag, pos] = readVarint(bytes, pos)
    const fieldNum = Number(tag >> 3n)
    const wireType = Number(tag & 7n)

    if (wireType === 0) {
      let val
      ;[val, pos] = readVarint(bytes, pos)
      fields.push({ fieldNum, wireType, val })
    } else if (wireType === 2) {
      let len
      ;[len, pos] = readVarint(bytes, pos)
      const n = Number(len)
      if (n < 0 || pos + n > end) {
        break
      }
      fields.push({ fieldNum, wireType, start: pos, end: pos + n })
      pos += n
    } else if (wireType === 5) {
      if (pos + 4 > end) {
        break
      }
      pos += 4
    } else if (wireType === 1) {
      if (pos + 8 > end) {
        break
      }
      pos += 8
    } else {
      break
    }
  }
  return fields
}

/**
 * Unescape XML character entities in danmaku XML text.
 * @param {string} str
 * @returns {string}
 */
function decodeXmlEntities(str) {
  if (!str) return ''
  return str.replaceAll(/&(?:#x([\da-f]+)|#(\d+)|([a-z]+));/gi, (match, hex, dec, named) => {
    if (hex) {
      const code = parseInt(hex, 16)
      return Number.isNaN(code) ? match : String.fromCodePoint(code)
    }
    if (dec) {
      const code = parseInt(dec, 10)
      return Number.isNaN(code) ? match : String.fromCodePoint(code)
    }
    switch (named.toLowerCase()) {
      case 'amp': return '&'
      case 'lt': return '<'
      case 'gt': return '>'
      case 'quot': return '"'
      case 'apos': return '\''
      case 'nbsp': return ' '
      default: return match
    }
  })
}

/**
 * Extract display text for Mode 7 (advanced danmaku) JSON arrays.
 * @param {number} mode
 * @param {string} content
 * @returns {string}
 */
function normalizeDanmakuContent(mode, content) {
  if (mode === 7 && content.startsWith('[')) {
    try {
      const parsed = JSON.parse(content)
      if (Array.isArray(parsed) && typeof parsed[4] === 'string') {
        return parsed[4]
      }
    } catch {}
  }
  return content
}

/**
 * Decode Bilibili `DmSegMobileReply` protobuf payload from `/x/v2/dm/web/seg.so`.
 * @param {ArrayBuffer | Uint8Array} buffer
 * @returns {{ state: number, elems: Array<{
 *   id: string,
 *   idStr: string,
 *   progress: number,
 *   timeSec: number,
 *   mode: number,
 *   fontsize: number,
 *   color: number,
 *   colorHex: string,
 *   midHash: string,
 *   content: string,
 *   ctime: number,
 *   weight: number,
 *   action: string,
 *   pool: number,
 *   attr: number
 * }> }}
 */
export function decodeDmSegMobileReply(buffer) {
  if (!buffer) {
    return { state: 0, elems: [] }
  }
  const bytes = buffer instanceof Uint8Array
    ? buffer
    : new Uint8Array(buffer)

  if (bytes.length === 0) {
    return { state: 0, elems: [] }
  }

  const elems = []
  let state = 0

  for (const field of parseFields(bytes)) {
    if (field.fieldNum === 2 && field.wireType === 0) {
      state = Number(field.val)
    } else if (field.fieldNum === 1 && field.wireType === 2) {
      const dm = {
        id: '',
        idStr: '',
        progress: 0,
        timeSec: 0,
        mode: 1,
        fontsize: 25,
        color: 0xffffff,
        colorHex: '#ffffff',
        midHash: '',
        content: '',
        ctime: 0,
        weight: 0,
        action: '',
        pool: 0,
        attr: 0,
      }

      for (const ef of parseFields(bytes, field.start, field.end)) {
        switch (ef.fieldNum) {
          case 1:
            if (ef.wireType === 0) {
              dm.id = ef.val.toString()
            }
            break
          case 2:
            if (ef.wireType === 0) {
              dm.progress = Number(ef.val)
            }
            break
          case 3:
            if (ef.wireType === 0) {
              dm.mode = Number(ef.val)
            }
            break
          case 4:
            if (ef.wireType === 0) {
              dm.fontsize = Number(ef.val)
            }
            break
          case 5:
            if (ef.wireType === 0) {
              dm.color = Number(ef.val) >>> 0
            }
            break
          case 6:
            if (ef.wireType === 2) {
              dm.midHash = utf8Decoder.decode(bytes.subarray(ef.start, ef.end))
            }
            break
          case 7:
            if (ef.wireType === 2) {
              dm.content = utf8Decoder.decode(bytes.subarray(ef.start, ef.end))
            }
            break
          case 8:
            if (ef.wireType === 0) {
              dm.ctime = Number(ef.val)
            }
            break
          case 9:
            if (ef.wireType === 0) {
              dm.weight = Number(ef.val)
            }
            break
          case 10:
            if (ef.wireType === 2) {
              dm.action = utf8Decoder.decode(bytes.subarray(ef.start, ef.end))
            }
            break
          case 11:
            if (ef.wireType === 0) {
              dm.pool = Number(ef.val)
            }
            break
          case 12:
            if (ef.wireType === 2) {
              dm.idStr = utf8Decoder.decode(bytes.subarray(ef.start, ef.end))
            }
            break
          case 13:
            if (ef.wireType === 0) {
              dm.attr = Number(ef.val)
            }
            break
        }
      }

      if (dm.idStr) {
        dm.id = dm.idStr
      } else {
        dm.idStr = dm.id
      }

      dm.content = normalizeDanmakuContent(dm.mode, dm.content)

      // Skip code danmaku (mode 8) and empty strings
      if (dm.mode !== 8 && dm.content) {
        dm.colorHex = '#' + (dm.color & 0xffffff).toString(16).padStart(6, '0')
        dm.timeSec = dm.progress / 1000
        elems.push(Object.freeze(dm))
      }
    }
  }

  elems.sort((a, b) => a.progress - b.progress)
  return { state, elems }
}

/**
 * Decode Bilibili `DmWebViewReply` protobuf payload from `/x/v2/dm/web/view`.
 * @param {ArrayBuffer | Uint8Array} buffer
 * @returns {{ state: number, pageSize: number, totalSegments: number, count: number }}
 */
export function decodeDmWebViewReply(buffer) {
  const result = { state: 0, pageSize: 360000, totalSegments: 1, count: 0 }
  if (!buffer) return result

  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  for (const field of parseFields(bytes)) {
    if (field.fieldNum === 1 && field.wireType === 0) {
      result.state = Number(field.val)
    } else if (field.fieldNum === 4 && field.wireType === 2) {
      for (const sf of parseFields(bytes, field.start, field.end)) {
        if (sf.fieldNum === 1 && sf.wireType === 0) {
          result.pageSize = Number(sf.val) || 360000
        } else if (sf.fieldNum === 2 && sf.wireType === 0) {
          result.totalSegments = Number(sf.val) || 1
        }
      }
    } else if (field.fieldNum === 8 && field.wireType === 0) {
      result.count = Number(field.val)
    }
  }
  return result
}

/**
 * Parse Bilibili XML danmaku payload from `/x/v1/dm/list.so` or `comment.bilibili.com/{cid}.xml`.
 * Works identically in Electron renderer and Node test environments.
 * @param {string} xmlString
 * @returns {{ state: number, elems: Array<{
 *   id: string,
 *   idStr: string,
 *   progress: number,
 *   timeSec: number,
 *   mode: number,
 *   fontsize: number,
 *   color: number,
 *   colorHex: string,
 *   midHash: string,
 *   content: string,
 *   ctime: number,
 *   weight: number,
 *   action: string,
 *   pool: number,
 *   attr: number
 * }> }}
 */
export function parseDanmakuXml(xmlString) {
  if (!xmlString || typeof xmlString !== 'string') {
    return { state: 0, elems: [] }
  }

  let state = 0
  const stateMatch = xmlString.match(/<state>(\d+)<\/state>/)
  if (stateMatch) {
    state = parseInt(stateMatch[1], 10) || 0
  }

  const elems = []
  const tagRegex = /<d\s+p="([^"]+)">([\s\S]*?)<\/d>/g
  let match
  let idx = 0

  while ((match = tagRegex.exec(xmlString)) !== null) {
    idx++
    const parts = match[1].split(',')
    if (parts.length < 4) continue

    const timeSec = parseFloat(parts[0])
    if (Number.isNaN(timeSec)) continue

    const progress = Math.max(0, Math.round(timeSec * 1000))
    const mode = parseInt(parts[1], 10) || 1
    const fontsize = parseInt(parts[2], 10) || 25
    const color = (parseInt(parts[3], 10) || 0xffffff) >>> 0
    const ctime = parseInt(parts[4], 10) || 0
    const pool = parseInt(parts[5], 10) || 0
    const midHash = parts[6] || ''
    const idStr = parts[7] || `xml_${idx}_${progress}`
    const weight = parseInt(parts[8], 10) || 0

    // Skip code danmaku (mode 8) and voting pool (pool 3)
    if (mode === 8 || pool === 3) continue

    const rawText = decodeXmlEntities(match[2])
    const content = normalizeDanmakuContent(mode, rawText)
    if (!content) continue

    elems.push(Object.freeze({
      id: idStr,
      idStr,
      progress,
      timeSec: progress / 1000,
      mode,
      fontsize,
      color,
      colorHex: '#' + (color & 0xffffff).toString(16).padStart(6, '0'),
      midHash,
      content,
      ctime,
      weight,
      action: '',
      pool,
      attr: 0,
    }))
  }

  elems.sort((a, b) => a.progress - b.progress)
  return { state, elems }
}
