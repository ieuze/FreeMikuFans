<template>
  <FtSettingsSection
    :title="t('Settings.Data Settings.Data Settings')"
  >
    <h4 class="groupTitle">
      {{ t('Subscriptions.Subscriptions') }}
    </h4>
    <FtFlexBox class="box">
      <FtButton
        :label="t('Settings.Data Settings.Import Subscriptions')"
        @click="importSubscriptions"
      />
      <FtButton
        :label="t('Settings.Data Settings.Manage Subscriptions')"
        @click="openProfileSettings"
      />
      <FtButton
        :label="t('Settings.Data Settings.Export Subscriptions')"
        @click="exportSubscriptions"
      />
    </FtFlexBox>
    <h4 class="groupTitle">
      {{ t('History.History') }}
    </h4>
    <FtFlexBox class="box">
      <FtButton
        :label="t('Settings.Data Settings.Import History')"
        @click="importWatchHistory"
      />
      <FtButton
        :label="t('Settings.Data Settings.Export History')"
        @click="exportWatchHistory"
      />
    </FtFlexBox>
    <h4 class="groupTitle">
      {{ t('Playlists') }}
    </h4>
    <FtFlexBox class="box">
      <FtButton
        :label="t('Settings.Data Settings.Import Playlists')"
        @click="importPlaylists"
      />
      <FtButton
        :label="t('Settings.Data Settings.Export Playlists')"
        @click="exportPlaylists"
      />
    </FtFlexBox>
    <h4 class="groupTitle">
      {{ t('Settings.Data Settings.Search history') }}
    </h4>
    <FtFlexBox class="box">
      <FtButton
        :label="t('Settings.Data Settings.Import search history')"
        @click="importSearchHistory"
      />
      <FtButton
        :label="t('Settings.Data Settings.Export search history')"
        @click="exportSearchHistory"
      />
    </FtFlexBox>
    <h4 class="groupTitle">
      {{ t('Settings.Settings') }}
      <FtTooltip
        class="selectTooltip"
        position="top"
        :tooltip="t('Settings.Data Settings.Settings Tooltip')"
      />
    </h4>
    <FtFlexBox class="box">
      <FtButton
        :label="t('Settings.Data Settings.Import Settings')"
        @click="importSettings"
      />
      <FtButton
        :label="t('Settings.Data Settings.Export Settings')"
        @click="exportSettings"
      />
    </FtFlexBox>
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtSettingsSection from '../FtSettingsSection/FtSettingsSection.vue'
import FtTooltip from '../FtTooltip/FtTooltip.vue'

import store from '../../store/index'
import { defaultUpdaterId, NON_TRANSFERABLE_SETTINGS } from '../../store/modules/settings'

import { MAIN_PROFILE_ID } from '../../../constants'
import {
  deepCopy,
  getTodayDateStrLocalTimezone,
  readFileWithPicker,
  showToast,
  writeFileWithPicker,
} from '../../helpers/utils'
import { processToBeAddedPlaylistVideo } from '../../helpers/playlists'

const IMPORT_DIRECTORY_ID = 'data-settings-import'
const START_IN_DIRECTORY = 'downloads'
const DB_MIME_TYPE = 'application/x-freemikufans-db'

const { t } = useI18n()
const router = useRouter()

function openProfileSettings() {
  router.push('/settings/profile')
}

/**
 * @param {string} fileName
 * @param {string | Blob} content
 * @param {string} fileTypeDescription
 * @param {string} mimeType
 * @param {string} fileExtension
 * @param {string} successMessage
 */
async function promptAndWriteToFile(
  fileName,
  content,
  fileTypeDescription,
  mimeType,
  fileExtension,
  successMessage
) {
  try {
    const response = await writeFileWithPicker(
      fileName,
      content,
      fileTypeDescription,
      mimeType,
      fileExtension,
      'data-settings-export',
      START_IN_DIRECTORY
    )

    if (response) {
      showToast(successMessage)
    }
  } catch (error) {
    const message = t('Settings.Data Settings.Unable to write file')
    showToast(`${message}: ${error}`)
  }
}

const profileList = computed(() => store.getters.getProfileList)
const primaryProfile = computed(() => deepCopy(profileList.value[0]))

// #region subscriptions

async function importSubscriptions() {
  let response
  try {
    response = await readFileWithPicker(
      t('Settings.Data Settings.Subscription File'),
      {
        [DB_MIME_TYPE]: '.db'
      },
      IMPORT_DIRECTORY_ID,
      START_IN_DIRECTORY
    )
  } catch (err) {
    const message = t('Settings.Data Settings.Unable to read file')
    showToast(`${message}: ${err}`)
    return
  }

  if (response === null) {
    return
  }

  try {
    importDbSubscriptions(response.content)
  } catch (err) {
    console.error(err)
    const message = t('Settings.Data Settings.Invalid subscriptions file')
    showToast(`${message}: ${err}`)
  }
}

/**
 * @param {string} textContent
 */
function importDbSubscriptions(textContent) {
  const profiles = textContent
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(data => JSON.parse(data))

  const requiredKeys = [
    '_id',
    'name',
    'bgColor',
    'textColor',
    'subscriptions'
  ]

  profiles.forEach((profileData) => {
    const profileObject = {}
    Object.keys(profileData).forEach((key) => {
      if (!requiredKeys.includes(key)) {
        const message = t('Settings.Data Settings.Unknown data key')
        showToast(`${message}: ${key}`)
      } else {
        profileObject[key] = profileData[key]
      }
    })

    if (Object.keys(profileObject).length < requiredKeys.length) {
      const message = t('Settings.Data Settings.Profile object has insufficient data, skipping item')
      showToast(message)
    } else {
      if (profileObject._id === MAIN_PROFILE_ID) {
        primaryProfile.value.subscriptions = primaryProfile.value.subscriptions.concat(profileObject.subscriptions)
        primaryProfile.value.subscriptions = primaryProfile.value.subscriptions.filter((sub, index) => {
          const profileIndex = primaryProfile.value.subscriptions.findIndex((x) => {
            return x.id === sub.id
          })

          return profileIndex === index
        })
        store.dispatch('updateProfile', primaryProfile.value)
      } else {
        const existingProfileIndex = profileList.value.findIndex((profile) => {
          return profile.name.includes(profileObject.name)
        })

        if (existingProfileIndex !== -1) {
          const existingProfile = deepCopy(profileList.value[existingProfileIndex])
          existingProfile.subscriptions = existingProfile.subscriptions.concat(profileObject.subscriptions)
          existingProfile.subscriptions = existingProfile.subscriptions.filter((sub, index) => {
            const profileIndex = existingProfile.subscriptions.findIndex((x) => {
              return x.id === sub.id
            })

            return profileIndex === index
          })
          store.dispatch('updateProfile', existingProfile)
        } else {
          store.dispatch('updateProfile', profileObject)
        }

        primaryProfile.value.subscriptions = primaryProfile.value.subscriptions.concat(profileObject.subscriptions)
        primaryProfile.value.subscriptions = primaryProfile.value.subscriptions.filter((sub, index) => {
          const profileIndex = primaryProfile.value.subscriptions.findIndex((x) => {
            return x.id === sub.id
          })

          return profileIndex === index
        })
        store.dispatch('updateProfile', primaryProfile.value)
      }
    }
  })

  showToast(t('Settings.Data Settings.All subscriptions and profiles have been successfully imported'))
}

async function exportSubscriptions() {
  const subscriptionsDb = profileList.value.map((profile) => {
    return JSON.stringify(profile)
  }).join('\n') + '\n' // a trailing line is expected
  const dateStr = getTodayDateStrLocalTimezone()
  const exportFileName = 'freemikufans-subscriptions-' + dateStr + '.db'

  await promptAndWriteToFile(
    exportFileName,
    subscriptionsDb,
    t('Settings.Data Settings.Subscription File'),
    DB_MIME_TYPE,
    '.db',
    t('Settings.Data Settings.Subscriptions have been successfully exported')
  )
}

// #endregion subscriptions

// #region watch history

const historyCacheById = computed(() => {
  return store.getters.getHistoryCacheById
})

const historyCacheSorted = computed(() => {
  return store.getters.getHistoryCacheSorted
})

async function importWatchHistory() {
  let response
  try {
    response = await readFileWithPicker(
      t('Settings.Data Settings.History File'),
      {
        [DB_MIME_TYPE]: '.db'
      },
      IMPORT_DIRECTORY_ID,
      START_IN_DIRECTORY
    )
  } catch (err) {
    const message = t('Settings.Data Settings.Unable to read file')
    showToast(`${message}: ${err}`)
    return
  }

  if (response === null) {
    return
  }

  try {
    await importDbWatchHistory(response.content.split('\n').filter(line => line.trim() !== ''))
  } catch (err) {
    console.error(err)
    const message = t('Settings.Data Settings.Invalid history file')
    showToast(`${message}: ${err}`)
  }
}

/**
 * @param {string[]} textDecode
 */
async function importDbWatchHistory(textDecode) {
  const requiredKeys = [
    'author',
    'authorId',
    'isLive',
    'lengthSeconds',
    'published',
    'timeWatched',
    'title',
    'type',
    'videoId',
    'watchProgress',
  ]

  const optionalKeys = [
    // `_id` absent if marked as watched manually
    '_id',
    'lastViewedPlaylistId',
    'lastViewedPlaylistItemId',
    'lastViewedPlaylistType',
    'viewCount',
    'description',
    'videoThumbnails',
    'danmakuCount',
    'page',
  ]

  const ignoredKeys = [
    'paid',
  ]

  // deep copy so we don't get errors from Electron when we try to pass reactive objects through the IPC channels
  const historyItems = new Map(deepCopy(Object.entries(historyCacheById.value)))

  textDecode.forEach((history) => {
    const historyData = JSON.parse(history)
    const historyObject = {}

    Object.keys(historyData).forEach((key) => {
      if (requiredKeys.includes(key) || optionalKeys.includes(key)) {
        historyObject[key] = historyData[key]
      } else if (!ignoredKeys.includes(key)) {
        const message = t('Settings.Data Settings.Unknown data key')
        showToast(`${message}: ${key}`)
      }
      // Else do not import the key
    })

    const historyObjectKeysSet = new Set(Object.keys(historyObject))
    const missingKeys = requiredKeys.filter(x => !historyObjectKeysSet.has(x))
    if (missingKeys.length > 0) {
      showToast(t('Settings.Data Settings.History object has insufficient data, skipping item'))
      console.error('Missing Keys: ', missingKeys, historyData)
    } else {
      // History export does not have this data if the video was marked as watched manually, setting default value
      historyObject.description = historyObject.description ?? ''

      historyItems.set(historyObject.videoId, historyObject)
    }
  })

  await store.dispatch('overwriteHistory', historyItems)

  showToast(t('Settings.Data Settings.All watched history has been successfully imported'))
}

async function exportWatchHistory() {
  const historyDb = historyCacheSorted.value.map((historyEntry) => {
    return JSON.stringify(historyEntry)
  }).join('\n') + '\n'
  const dateStr = getTodayDateStrLocalTimezone()
  const exportFileName = 'freemikufans-watch-history-' + dateStr + '.db'

  await promptAndWriteToFile(
    exportFileName,
    historyDb,
    t('Settings.Data Settings.History File'),
    DB_MIME_TYPE,
    '.db',
    t('Settings.Data Settings.All watched history has been successfully exported')
  )
}

// #endregion watch history

// #region playlists

const allPlaylists = computed(() => store.getters.getAllPlaylists)

async function importPlaylists() {
  let playlists
  try {
    const response = await readFileWithPicker(
      t('Settings.Data Settings.Playlist File'),
      {
        [DB_MIME_TYPE]: '.db'
      },
      IMPORT_DIRECTORY_ID,
      START_IN_DIRECTORY
    )

    if (response === null) {
      return
    }

    const data = response.content
    const trimmedData = data.trim()

    if (trimmedData.startsWith('[') && trimmedData.endsWith(']')) {
      playlists = JSON.parse(trimmedData)
    } else {
      playlists = data
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(playlistJson => JSON.parse(playlistJson))
    }
  } catch (err) {
    console.error(err)
    const message = t('Settings.Data Settings.Unable to read file')
    showToast(`${message}: ${err}`)
    return
  }

  const requiredKeys = [
    'playlistName',
    'videos',
  ]

  const optionalKeys = [
    '_id',
    'description',
    'createdAt',
  ]

  const ignoredKeys = [
    'title',
    'type',
    'protected',
    'lastUpdatedAt',
    'lastPlayedAt',
    'removeOnWatched',

    'thumbnail',
    'channelName',
    'channelId',
    'playlistId',
    'videoCount',
  ]

  const knownKeys = new Set([...requiredKeys, ...optionalKeys, ...ignoredKeys])

  const requiredVideoKeys = [
    'videoId',
    'title',
    'lengthSeconds',
    'timeAdded',
  ]

  const newPlaylists = []
  let importedPlaylistCount = 0

  playlists.forEach((playlistData) => {
    const playlistObject = {}
    const videoIdToBeAddedSet = new Set()

    Object.keys(playlistData).forEach((key) => {
      if (!knownKeys.has(key)) {
        const message = `${t('Settings.Data Settings.Unknown data key')}: ${key}`
        showToast(message)
      } else if (key === 'videos') {
        const videoArray = []
        playlistData.videos.forEach((video) => {
          if (requiredVideoKeys.every((k) => Object.hasOwn(video, k))) {
            videoArray.push(video)
            videoIdToBeAddedSet.add(video.videoId)
          }
        })

        playlistObject.videos = videoArray
      } else if (!ignoredKeys.includes(key)) {
        // Do nothing for keys to be ignored
        playlistObject[key] = playlistData[key]
      }
    })

    const allVideosSkipped = playlistData.videos?.length > 0 && playlistObject.videos.length === 0
    if (!requiredKeys.every((k) => Object.hasOwn(playlistObject, k)) || allVideosSkipped) {
      const message = t('Settings.Data Settings.Playlist insufficient data', { playlist: playlistData.playlistName })
      showToast(message)
      return
    }

    const existingPlaylist = allPlaylists.value.find((playlist) => {
      if (playlistObject._id != null && playlist._id === playlistObject._id) {
        return true
      }

      return playlist.playlistName === playlistObject.playlistName
    })

    if (existingPlaylist === undefined) {
      newPlaylists.push(playlistObject)
      importedPlaylistCount++
      return
    }

    /** @type {Set<string> | undefined} */
    let existingVideoIdSet

    let shouldAddDuplicateVideos = playlistObject.videos.length > videoIdToBeAddedSet.size

    if (!shouldAddDuplicateVideos) {
      existingVideoIdSet = existingPlaylist.videos.reduce((set, video) => set.add(video.videoId), new Set())
      shouldAddDuplicateVideos = existingPlaylist.videos.length > existingVideoIdSet.size
    }

    const playlistVideos = deepCopy(existingPlaylist.videos)

    playlistObject.videos.forEach((video) => {
      let videoExists = false
      if (shouldAddDuplicateVideos) {
        if (video.playlistItemId != null) {
          // Find by `playlistItemId` if present
          videoExists = playlistVideos.some((x) => {
            // Allow duplicate (by videoId) videos to be added
            return x.videoId === video.videoId && x.playlistItemId === video.playlistItemId
          })
        } else {
          // Older playlist exports have no `playlistItemId` but have `timeAdded`
          // Which might be duplicate for copied playlists with duplicate `videoId`
          videoExists = playlistVideos.some((x) => {
            // Allow duplicate (by videoId) videos to be added
            return x.videoId === video.videoId && x.timeAdded === video.timeAdded
          })
        }
      } else {
        // Disallow duplicate (by videoId) videos to be added

        if (existingVideoIdSet.has(video.videoId)) {
          videoExists = true
        } else {
          existingVideoIdSet.add(video.videoId)
        }
      }

      if (!videoExists) {
        // Keep original `timeAdded` value
        processToBeAddedPlaylistVideo(video)
        playlistVideos.push(video)
      }
    })

    // Update playlist's `lastUpdatedAt` & other attributes
    store.dispatch('updatePlaylist', {
      _id: existingPlaylist._id,
      // Only these attributes would be updated (besides videos)
      playlistName: playlistObject.playlistName,
      description: playlistObject.description,
      videos: playlistVideos
    })
    importedPlaylistCount++
  })

  if (newPlaylists.length > 0) {
    store.dispatch('addPlaylists', newPlaylists)
  }

  if (importedPlaylistCount > 0) {
    showToast(t('Settings.Data Settings.Playlists have been successfully imported', { count: importedPlaylistCount, total: playlists.length }, importedPlaylistCount))
  }
}

async function exportPlaylists() {
  const dateStr = getTodayDateStrLocalTimezone()
  const exportFileName = 'freemikufans-playlists-' + dateStr + '.db'

  const playlistsDb = allPlaylists.value.map(playlist => {
    return JSON.stringify(playlist)
  }).join('\n') + '\n' // a trailing line is expected

  await promptAndWriteToFile(
    exportFileName,
    playlistsDb,
    t('Settings.Data Settings.Playlist File'),
    DB_MIME_TYPE,
    '.db',
    t('Settings.Data Settings.All playlists has been successfully exported')
  )
}

// #endregion playlists

// #region search history

/** @type {import('vue').ComputedRef<{ _id: string, lastUpdatedAt: number }[]>} */
const searchHistoryEntries = computed(() => {
  return store.getters.getSearchHistoryEntries
})

async function importSearchHistory() {
  let response
  try {
    response = await readFileWithPicker(
      t('Settings.Data Settings.Search history file'),
      {
        [DB_MIME_TYPE]: '.db'
      },
      IMPORT_DIRECTORY_ID,
      START_IN_DIRECTORY
    )
  } catch (err) {
    const message = t('Settings.Data Settings.Unable to read file')
    showToast(`${message}: ${err}`)
    return
  }

  if (response === null) {
    return
  }

  try {
    await importDbSearchHistory(response.content.split('\n').filter(line => line.trim() !== ''))
  } catch (err) {
    console.error(err)
    const message = t('Settings.Data Settings.Invalid history file')
    showToast(`${message}: ${err}`)
  }
}

/**
 * @param {string[]} textDecode
 */
async function importDbSearchHistory(textDecode) {
  // deep copy so we don't get errors from Electron when we try to pass reactive objects through the IPC channels
  const historyItems = new Map(deepCopy(searchHistoryEntries.value).map(entry => [entry._id, entry]))

  textDecode.forEach((rawEntry) => {
    const entry = JSON.parse(rawEntry)

    if (typeof entry._id !== 'string' || typeof entry.lastUpdatedAt !== 'number') {
      showToast(t('Settings.Data Settings.History object has insufficient data, skipping item'))
      console.error('Missing keys:', entry)
    } else {
      const existingEntry = historyItems.get(entry._id)

      if (existingEntry == null || entry.lastUpdatedAt > existingEntry.lastUpdatedAt) {
        let newEntry

        if (Object.keys(entry).length === 2) {
          newEntry = entry
        } else {
          newEntry = { _id: entry._id, lastUpdatedAt: entry.lastUpdatedAt }
        }

        historyItems.set(entry._id, newEntry)
      }
    }
  })

  const newSearchHistoryEntries = Array.from(historyItems.values())

  await store.dispatch('overwriteSearchHistory', newSearchHistoryEntries)

  showToast(t('Settings.Data Settings.All search history has been successfully imported'))
}

async function exportSearchHistory() {
  const historyDb = searchHistoryEntries.value.map((entry) => {
    return JSON.stringify(entry)
  }).join('\n') + '\n'
  const dateStr = getTodayDateStrLocalTimezone()
  const exportFileName = 'freemikufans-search-history-' + dateStr + '.db'

  await promptAndWriteToFile(
    exportFileName,
    historyDb,
    t('Settings.Data Settings.Search history file'),
    DB_MIME_TYPE,
    '.db',
    t('Settings.Data Settings.All search history has been successfully exported')
  )
}

// #endregion search history

// #region settings

async function importSettings() {
  let response
  try {
    response = await readFileWithPicker(
      t('Settings.Data Settings.Settings File'),
      {
        [DB_MIME_TYPE]: '.db'
      },
      IMPORT_DIRECTORY_ID,
      START_IN_DIRECTORY
    )
  } catch (err) {
    const message = t('Settings.Data Settings.Unable to read file')
    showToast(`${message}: ${err}`)
    return
  }

  if (response === null) {
    return
  }

  const textDecode = response.content.split('\n').filter(line => line.trim() !== '')

  const currentSettings = store.state.settings

  textDecode.forEach((rawEntry) => {
    const entry = JSON.parse(rawEntry)
    if (typeof entry._id !== 'string' || !Object.hasOwn(entry, 'value')) {
      showToast(t('Settings.Data Settings.Setting object has insufficient data, skipping item'))
      console.error('Missing keys:', entry)
    } else if (!Object.hasOwn(currentSettings, entry._id)) {
      const message = t('Settings.Data Settings.Unknown setting key', { key: entry._id })
      showToast(message)
    } else if (NON_TRANSFERABLE_SETTINGS.has(entry._id)) {
      const message = t('Settings.Data Settings.Non-transferable setting key', { key: entry._id })
      showToast(message)
    } else {
      const currentValue = currentSettings[entry._id]
      const areValuesEqual = currentValue === entry.value ||
        (typeof entry.value === 'object' && JSON.stringify(currentValue) === JSON.stringify(entry.value))
      if (!areValuesEqual) {
        const updaterId = defaultUpdaterId(entry._id)
        store.dispatch(updaterId, entry.value)
      }
    }
  })

  showToast(t('Settings.Data Settings.All settings have been successfully imported'))
}

async function exportSettings() {
  const settingDb = Object.entries(store.state.settings)
    .filter(([_id]) => !NON_TRANSFERABLE_SETTINGS.has(_id))
    .map(([_id, value]) => JSON.stringify({ _id, value }))
    .join('\n') + '\n'
  const dateStr = getTodayDateStrLocalTimezone()
  const exportFileName = 'freemikufans-settings-' + dateStr + '.db'

  await promptAndWriteToFile(
    exportFileName,
    settingDb,
    t('Settings.Data Settings.Settings File'),
    DB_MIME_TYPE,
    '.db',
    t('Settings.Data Settings.All settings have been successfully exported')
  )
}

// #endregion settings
</script>

<style scoped src="./DataSettings.css" />
