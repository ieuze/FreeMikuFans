import shaka from 'shaka-player'

import i18n from '../../../i18n/index'
import { KeyboardShortcuts, PlayerIcons } from '../../../../constants'
import { addKeyboardShortcutToActionTitle } from '../../../helpers/utils'

const FALLBACK_FRAMEGEN_ICON = 'M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm120-80h80v-320h-80v320Zm160 0h80v-320h-80v320Zm160 0 160-160-160-160v320Z'

const FRAMEGEN_STATES = ['off', 'preparing', 'active', 'passthrough', 'unavailable', 'not-installed']

/**
 * Normalizes incoming state payloads (boolean, string, or status event object).
 *
 * @param {any} input
 * @returns {'off' | 'preparing' | 'active' | 'passthrough' | 'unavailable' | 'not-installed'}
 */
function normalizeFramegenState(input) {
  if (typeof input === 'boolean') {
    return input ? 'active' : 'off'
  }
  if (input && typeof input === 'object' && typeof input.state === 'string') {
    return normalizeFramegenState(input.state)
  }
  if (typeof input === 'string' && FRAMEGEN_STATES.includes(input)) {
    return /** @type {'off' | 'preparing' | 'active' | 'passthrough' | 'unavailable' | 'not-installed'} */ (input)
  }
  return 'off'
}

export class FramegenToggle extends shaka.ui.Element {
  /**
   * @param {boolean | string | { state?: string }} initialState
   * @param {EventTarget} events
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(initialState, events, parent, controls) {
    super(parent, controls)

    /** @private */
    this.state_ = normalizeFramegenState(initialState)

    /** @private */
    this.button_ = document.createElement('button')
    this.button_.classList.add('framegen-toggle', 'shaka-tooltip')

    /** @private */
    this.icon_ = new shaka.ui.Icon(
      this.button_,
      PlayerIcons.FRAMEGEN || FALLBACK_FRAMEGEN_ICON
    )

    const label = document.createElement('label')
    label.classList.add(
      'shaka-overflow-button-label',
      'shaka-overflow-menu-only',
      'shaka-simple-overflow-button-label-inline'
    )

    /** @private */
    this.nameSpan_ = document.createElement('span')
    label.appendChild(this.nameSpan_)

    /** @private */
    this.currentState_ = document.createElement('span')
    this.currentState_.classList.add('shaka-current-selection-span')
    label.appendChild(this.currentState_)

    this.button_.appendChild(label)
    this.parent.appendChild(this.button_)

    this.eventManager.listen(this.button_, 'click', () => {
      const nextEnabled = !this.isEnabled_()
      events.dispatchEvent(new CustomEvent('toggleFramegen', {
        detail: nextEnabled
      }))
    })

    const handleStateChange = (/** @type {CustomEvent} */ event) => {
      this.state_ = normalizeFramegenState(event.detail)
      this.updateLocalizedStrings()
    }

    this.eventManager.listen(events, 'setFramegenState', handleStateChange)

    this.updateLocalizedStrings()
  }

  /**
   * @private
   * @returns {boolean}
   */
  isEnabled_() {
    return this.state_ === 'active' || this.state_ === 'preparing' || this.state_ === 'passthrough'
  }

  /**
   * @private
   */
  updateStateClasses_() {
    for (const state of FRAMEGEN_STATES) {
      this.button_.classList.toggle(`framegen-state-${state}`, this.state_ === state)
    }
    this.button_.dataset.framegenState = this.state_
    this.button_.setAttribute('aria-pressed', String(this.isEnabled_()))
  }

  /** @override */
  updateLocalizedStrings() {
    this.icon_.use(PlayerIcons.FRAMEGEN || FALLBACK_FRAMEGEN_ICON)
    this.updateStateClasses_()

    const labelText = i18n.global.t('Video.Player.Framegen.Label')
    this.nameSpan_.textContent = labelText

    let stateText
    switch (this.state_) {
      case 'active':
        stateText = i18n.global.t('Video.Player.Framegen.On')
        break
      case 'preparing':
        stateText = i18n.global.t('Video.Player.Framegen.Preparing')
        break
      case 'passthrough':
        stateText = i18n.global.t('Video.Player.Framegen.Passthrough')
        break
      case 'unavailable':
        stateText = i18n.global.t('Video.Player.Framegen.Unavailable')
        break
      case 'not-installed':
        stateText = i18n.global.t('Video.Player.Framegen.Not Installed')
        break
      default:
        stateText = i18n.global.t('Video.Player.Framegen.Off')
        break
    }

    this.currentState_.textContent = stateText

    const shortcut = KeyboardShortcuts.VIDEO_PLAYER?.GENERAL?.FRAMEGEN || 'g'
    this.button_.ariaLabel = addKeyboardShortcutToActionTitle(
      `${labelText}: ${stateText}`,
      shortcut
    )
  }

  /** @override */
  checkAvailability() {
    if (this.isSubMenuOpened) {
      this.button_.classList.add('shaka-hidden')
    } else {
      this.button_.classList.remove('shaka-hidden')
    }
  }
}
