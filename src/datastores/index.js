import Datastore from '@seald-io/nedb'

/**
 * Resolves the datastore path lazily so Electron main process identity/userData
 * initialization runs before any database path is computed.
 * @param {string} dbName
 */
function resolveDbPath(dbName) {
  if (process.env.IS_ELECTRON_MAIN) {
    const { app } = require('electron')
    const { join } = require('path')
    // this code only runs in the electron main process, so hopefully using sync fs code here should be fine 😬
    const { lstatSync, realpathSync } = require('fs')
    const userDataPath = app.getPath('userData') // This is based on the user's OS
    let filePath = join(userDataPath, `${dbName}.db`)

    // returns undefined if the path doesn't exist
    if (lstatSync(filePath, { throwIfNoEntry: false })?.isSymbolicLink()) {
      filePath = realpathSync(filePath)
    }

    return filePath
  } else {
    return `freemikufans-${dbName}.db`
  }
}

/**
 * @param {string} name
 */
function createDatastore(name) {
  return new Datastore({
    filename: resolveDbPath(name),
    autoload: !process.env.IS_ELECTRON_MAIN,
    // Automatically clean up corrupted data, instead of crashing
    corruptAlertThreshold: 1
  })
}

let settings
let profiles
let playlists
let history
let searchHistory
let subscriptionCache

let initialized = false

export function initDatastores() {
  if (initialized) {
    return
  }

  settings = createDatastore('settings')
  profiles = createDatastore('profiles')
  playlists = createDatastore('playlists')
  history = createDatastore('history')
  searchHistory = createDatastore('search-history')
  subscriptionCache = createDatastore('subscription-cache')
  initialized = true
}

if (!process.env.IS_ELECTRON_MAIN) {
  initDatastores()
}

export {
  settings,
  profiles,
  playlists,
  history,
  searchHistory,
  subscriptionCache,
}
