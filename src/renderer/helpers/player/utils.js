import shaka from 'shaka-player'
import i18n from '../../i18n/index'
import store from '../../store/index'
import { fetchBsbSegments, getCategoryRecordKey } from '../sponsorblock.js'
import { KeyboardShortcuts } from '../../../constants.js'

/** @typedef {import('../sponsorblock').SponsorBlockCategory} SponsorBlockCategory */

/** @type {Map<string, string>} */
export const PLAYER_LOCALE_MAPPINGS = new Map(process.env.SHAKA_LOCALE_MAPPINGS)

/*
  Mapping of Shaka localization keys for control labels to FreeMikuFans shortcuts.
  See: https://github.com/shaka-project/shaka-player/blob/main/ui/locales/en.json
*/
export const SHAKA_CONTROL_KEYS_TO_SHORTCUTS = {
  MUTE: KeyboardShortcuts.VIDEO_PLAYER.GENERAL.MUTE,
  UNMUTE: KeyboardShortcuts.VIDEO_PLAYER.GENERAL.MUTE,
  PLAY: KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.PLAY,
  PAUSE: KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.PLAY,
  PICTURE_IN_PICTURE: KeyboardShortcuts.VIDEO_PLAYER.GENERAL.PICTURE_IN_PICTURE,
  ENTER_PICTURE_IN_PICTURE: KeyboardShortcuts.VIDEO_PLAYER.GENERAL.PICTURE_IN_PICTURE,
  EXIT_PICTURE_IN_PICTURE: KeyboardShortcuts.VIDEO_PLAYER.GENERAL.PICTURE_IN_PICTURE,
  CAPTIONS: KeyboardShortcuts.VIDEO_PLAYER.GENERAL.CAPTIONS,
  FULL_SCREEN: KeyboardShortcuts.VIDEO_PLAYER.GENERAL.FULLSCREEN,
  EXIT_FULL_SCREEN: KeyboardShortcuts.VIDEO_PLAYER.GENERAL.FULLSCREEN
}

/**
 * @param {shaka.util.Error} error
 * @param {string} context
 * @param {string} videoId
 * @param {object?} details
 */
export function logShakaError(error, context, videoId, details) {
  const { Severity, Category, Code } = shaka.util.Error

  /** @type {keyof Severity} */
  const severityText = Object.keys(Severity).find((/** @type {keyof Severity} */ key) => Severity[key] === error.severity)

  /** @type {keyof Category} */
  const categoryText = Object.keys(Category).find((/** @type {keyof Category} */ key) => Category[key] === error.category)

  /** @type {keyof Code} */
  const codeText = Object.keys(Code).find((/** @type {keyof Code} */ key) => Code[key] === error.code)

  const message =
    `Player Error (category and code explanations here: https://shaka-project.github.io/shaka-player/docs/api/shaka.util.Error.html#value%3A${error.code})\n` +
    `Video ID: "${videoId}"\n` +
    `FreeMikuFans player context: "${context}"\n\n` +
    `Severity: ${severityText} (${error.severity})\n` +
    `Category: ${categoryText} (${error.category})\n` +
    `Code: ${codeText} (${error.code})\n` +
    `Stack trace:\n${error.stack}`

  /** @type {*[]} */
  const args = [message]

  if (error.data && error.data.length > 0) {
    const dataText = JSON.stringify(error.data, (_, value) => {
      if (value instanceof Error) {
        return {
          name: value.name,
          message: value.message,
          stack: value.stack
        }
      }
      return value
    }, 2)
    args.push('\n\nshaka-player Data:', dataText)
  }

  if (details) {
    args.push(
      '\n\nFreeMikuFans data:',
      typeof details === 'object' ? JSON.stringify(details) : details
    )
  }

  console.error(...args)
}

/**
 * @param {string} videoId
 * @param {SponsorBlockCategory[] | null} categories
 * @param {number | string | null} [cid]
 * @param {{
 *   baseUrl?: string,
 *   actionTypes?: string[] | null,
 *   skipCache?: boolean,
 *   signal?: AbortSignal
 * }} [options]
 */
export async function getSponsorBlockSegments(videoId, categories, cid = null, options = {}) {
  const baseUrl = options.baseUrl ?? store.getters.getSponsorBlockUrl
  const segments = await fetchBsbSegments(videoId, cid, {
    baseUrl,
    categories,
    actionTypes: options.actionTypes,
    skipCache: options.skipCache,
    signal: options.signal
  })

  if (segments.length === 0) {
    return {
      segments: [],
      averageDuration: 0
    }
  }

  let durationSum = 0
  let durationCount = 0
  for (const segment of segments) {
    if (segment.videoDuration > 0) {
      durationSum += segment.videoDuration
      durationCount++
    }
  }
  const averageDuration = durationCount > 0 ? durationSum / durationCount : 0

  const mappedSegments = segments.map(({
    uuid,
    category,
    categoryKey,
    actionType,
    startTime,
    endTime,
    description,
    votes,
    locked,
    videoDuration
  }) => {
    return {
      uuid,
      category,
      categoryKey: categoryKey || getCategoryRecordKey(category),
      actionType: actionType || 'skip',
      source: 'bsb',
      startTime,
      endTime,
      description: description || '',
      votes: Number(votes) || 0,
      locked: Number(locked) || 0,
      videoDuration: Number(videoDuration) || 0
    }
  })

  mappedSegments.sort((a, b) => (a.startTime - b.startTime) || (a.endTime - b.endTime))

  return {
    segments: mappedSegments,
    averageDuration
  }
}

/**
 * @param {SponsorBlockCategory | string} category
 */
export function translateSponsorBlockCategory(category) {
  const normalized = typeof category === 'string' && category.startsWith('aigc_')
    ? 'aigc'
    : category

  switch (normalized) {
    case 'sponsor':
      return i18n.global.t('Video.Sponsor Block category.sponsor')
    case 'intro':
      return i18n.global.t('Video.Sponsor Block category.intro')
    case 'outro':
      return i18n.global.t('Video.Sponsor Block category.outro')
    case 'preview':
    case 'recap':
      return i18n.global.t('Video.Sponsor Block category.recap')
    case 'selfpromo':
      return i18n.global.t('Video.Sponsor Block category.self-promotion')
    case 'interaction':
      return i18n.global.t('Video.Sponsor Block category.interaction')
    case 'music_offtopic':
      return i18n.global.t('Video.Sponsor Block category.music offtopic')
    case 'filler':
      return i18n.global.t('Video.Sponsor Block category.filler')
    case 'poi_highlight':
      return i18n.global.t('Video.Sponsor Block category.poi_highlight')
    case 'padding':
      return i18n.global.t('Video.Sponsor Block category.padding')
    case 'jumpscare':
      return i18n.global.t('Video.Sponsor Block category.jumpscare')
    case 'exclusive_access':
      return i18n.global.t('Video.Sponsor Block category.exclusive_access')
    case 'aigc':
      return i18n.global.t('Video.Sponsor Block category.aigc')
    case 'flash_drop':
      return i18n.global.t('Video.Sponsor Block category.flash_drop')
    case 'uploader_intro':
      return i18n.global.t('Video.Sponsor Block category.uploader_intro')
    default:
      console.error(`Unknown translation for SponsorBlock category ${category}`)
      return category
  }
}

/**
 * Moves the captions that are the most similar to the display language to the top
 * and sorts the remaining ones alphabetically.
 * @param {{
 *   url: string,
 *   label: string,
 *   language: string,
 *   mimeType: string,
 *   isAutotranslated?: boolean
 * }[]} captions
 */
export function sortCaptions(captions) {
  const currentLocale = i18n.global.locale.value
  const userLocale = currentLocale.split('-')

  const collator = new Intl.Collator([currentLocale, 'en'])

  return captions.sort((captionA, captionB) => {
    const aCode = captionA.language.split('-')
    const bCode = captionB.language.split('-')
    const aName = captionA.label
    const bName = captionB.label
    const aIsAutotranslated = !!captionA.isAutotranslated
    const bIsAutotranslated = !!captionB.isAutotranslated
    if (aCode[0] === userLocale[0]) {
      if (bCode[0] === userLocale[0]) {
        if (bName.includes('auto')) {
          return -1
        } else if (aName.includes('auto')) {
          return 1
        } else if (bIsAutotranslated) {
          return -1
        } else if (aIsAutotranslated) {
          return 1
        } else if (aCode[1] === userLocale[1]) {
          return -1
        } else if (bCode[1] === userLocale[1]) {
          return 1
        } else if (aCode[1] === undefined) {
          return -1
        } else if (bCode[1] === undefined) {
          return 1
        }
      } else {
        return -1
      }
    } else if (bCode[0] === userLocale[0]) {
      return 1
    }
    return collator.compare(aName, bName)
  })
}

/**
 * @param {shaka.extern.TrackList} variants
 * @param {number} bandwidthToMatch
 */
export function findMostSimilarAudioBandwidth(variants, bandwidthToMatch) {
  let closestAudioBandwidthDifference = Infinity
  let closestVariant

  for (const variant of variants) {
    const difference = Math.abs(variant.audioBandwidth - bandwidthToMatch)

    if (difference < closestAudioBandwidthDifference) {
      closestAudioBandwidthDifference = difference
      closestVariant = variant
    }
  }

  return closestVariant
}

/**
 * @param {shaka.extern.AudioTrack[]} tracks
 */
export function deduplicateAudioTracks(tracks) {
  /** @type {Map<string, shaka.extern.AudioTrack>} */
  const knownTracks = new Map()

  for (const track of tracks) {
    const id = `${track.label}_${track.language}_${track.channelsCount}_${track.spatialAudio}`

    if (!knownTracks.has(id) || track.active) {
      knownTracks.set(id, track)
    }
  }

  return knownTracks
}

/**
 * @param {shaka.extern.xml.Node} adaptationSet
 */
function getCodecsPrefix(adaptationSet) {
  const codecs = adaptationSet.attributes.codecs ??
    adaptationSet.children
      .find(child => typeof child !== 'string' && child.tagName === 'Representation')?.attributes.codecs ?? ''

  return codecs.split('.')[0]
}

/**
 * @param {shaka.extern.xml.Node[]} periods
 */
function sortAdaptationSetsByCodec(periods) {
  const codecPriorities = [
    // audio
    'opus',
    'mp4a',
    'ec-3',
    'ac-3',

    // video
    'av01',
    'hev1',
    'hvc1',
    'vp09',
    'vp9',
    'avc1'
  ]

  for (const period of periods) {
    period.children
      ?.sort((
        /** @type {shaka.extern.xml.Node | string} */ a,
        /** @type {shaka.extern.xml.Node | string} */ b
      ) => {
        if (typeof a === 'string' || a.tagName !== 'AdaptationSet' ||
          typeof b === 'string' || b.tagName !== 'AdaptationSet') {
          return 0
        }

        const typeA = a.attributes.contentType || a.attributes.mimeType.split('/')[0]
        const typeB = b.attributes.contentType || b.attributes.mimeType.split('/')[0]

        // always place image and text tracks AdaptationSets last in the manifest
        if (typeA !== 'video' && typeA !== 'audio') {
          return 1
        }
        if (typeB !== 'video' && typeB !== 'audio') {
          return -1
        }

        const codecsPrefixA = getCodecsPrefix(a)
        const codecsPrefixB = getCodecsPrefix(b)

        const idxA = codecPriorities.indexOf(codecsPrefixA)
        const idxB = codecPriorities.indexOf(codecsPrefixB)
        return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB)
      })
  }
}

/**
 * Sort audio AdaptationSets so that streams with higher bitrates come first.
 * Workaround that makes the player select high-quality audio.
 * @param {shaka.extern.xml.Node[]} periods
 */
function sortAudioAdaptationSetsByBitrate(periods) {
  for (const period of periods) {
    period.children
      ?.forEach(child => {
        if (
          typeof child !== 'string' && child.tagName === 'AdaptationSet' &&
          (child.attributes.contentType === 'audio' || child.attributes.mimeType.startsWith('audio/'))
        ) {
          child.children.sort((a, b) => {
            if (a.tagName === 'AudioChannelConfiguration' && b.tagName !== 'AudioChannelConfiguration') {
              return -1
            } else if (b.tagName === 'AudioChannelConfiguration' && a.tagName !== 'AudioChannelConfiguration') {
              return 1
            } else if (a.tagName === 'Representation' && b.tagName === 'Representation') {
              return b.attributes.bandwidth - a.attributes.bandwidth
            } else {
              return 0
            }
          })
        }
      })
  }
}

/**
 * @param {shaka.extern.xml.Node} mpdNode
 */
export function manifestPreprocessorTXml(mpdNode) {
  /** @type {shaka.extern.xml.Node[]} */
  const periods = mpdNode.children?.filter(child => typeof child !== 'string' && child.tagName === 'Period') ?? []

  sortAdaptationSetsByCodec(periods)
  sortAudioAdaptationSetsByBitrate(periods)

  if (mpdNode.attributes.type === 'dynamic') {
    const match = mpdNode.attributes.minimumUpdatePeriod?.match(/^PT(\d+(?:\.\d+)?)S$/)
    if (match) {
      const minimumUpdatePeriod = parseFloat(match[1])
      mpdNode.attributes.suggestedPresentationDelay = `PT${(minimumUpdatePeriod * 2).toFixed(3)}S`
    }

    for (const period of periods) {
      /** @type {shaka.extern.xml.Node[]} */
      const representations = []

      for (const periodChild of period.children) {
        if (typeof periodChild !== 'string' && periodChild.tagName === 'AdaptationSet') {
          for (const adaptationSetChild of periodChild.children) {
            if (typeof adaptationSetChild !== 'string' && adaptationSetChild.tagName === 'Representation') {
              representations.push(adaptationSetChild)
            }
          }
        }
      }

      const knownIds = new Set()
      let counter = 0
      for (const representation of representations) {
        const id = representation.attributes.id

        if (knownIds.has(id)) {
          const newId = `${id}-fmf-fix-${counter}`

          representation.attributes.id = newId
          knownIds.add(newId)
          counter++
        } else {
          knownIds.add(id)
        }
      }
    }
  }
}

export function stopPowerSaveBlocker() {
  if (process.env.IS_ELECTRON) {
    window.ftElectron.stopPowerSaveBlocker()
  }
}
