import shaka from 'shaka-player'

import i18n from '../../../i18n/index'
import { KeyboardShortcuts, PlayerIcons } from '../../../../constants'
import { addKeyboardShortcutToActionTitle } from '../../../helpers/utils'

export class DanmakuToggle extends shaka.ui.Element {
  /**
   * @param {boolean} danmakuEnabled
   * @param {EventTarget} events
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(danmakuEnabled, events, parent, controls) {
    super(parent, controls)

    /** @private */
    this.button_ = document.createElement('button')
    this.button_.classList.add('danmaku-toggle', 'shaka-tooltip')

    /** @private */
    this.icon_ = new shaka.ui.Icon(
      this.button_,
      danmakuEnabled ? PlayerIcons.DANMAKU_ON : PlayerIcons.DANMAKU_OFF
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

    /** @private */
    this.danmakuEnabled_ = danmakuEnabled

    this.eventManager.listen(this.button_, 'click', () => {
      events.dispatchEvent(new CustomEvent('toggleDanmaku', {
        detail: !this.danmakuEnabled_
      }))
    })

    const handleDanmakuValueChange = (/** @type {CustomEvent} */ event) => {
      this.danmakuEnabled_ = event.detail
      this.updateLocalizedStrings()
    }

    this.eventManager.listen(events, 'setDanmaku', handleDanmakuValueChange)

    this.updateLocalizedStrings()
  }

  /** @override */
  updateLocalizedStrings() {
    this.nameSpan_.textContent = i18n.global.t('Video.Danmaku.Danmaku')

    this.icon_.use(this.danmakuEnabled_ ? PlayerIcons.DANMAKU_ON : PlayerIcons.DANMAKU_OFF)

    this.currentState_.textContent = this.localization.resolve(this.danmakuEnabled_ ? 'ON' : 'OFF')

    const baseAriaLabel = this.danmakuEnabled_
      ? i18n.global.t('Video.Danmaku.Danmaku is on')
      : i18n.global.t('Video.Danmaku.Danmaku is off')

    this.button_.ariaLabel = addKeyboardShortcutToActionTitle(
      baseAriaLabel,
      KeyboardShortcuts.VIDEO_PLAYER.GENERAL.DANMAKU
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
