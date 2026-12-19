import shaka from 'shaka-player'

import i18n from '../../../i18n/index'
import { PlayerIcons } from '../../../../constants'

const FALLBACK_CDN_ICON = 'm422-232 207-248H469l29-227-185 267h139l-30 208ZM320-80l40-280H160l360-520h80l-40 320h240L400-80h-80Z'

export class CdnAcceleratorButton extends shaka.ui.Element {
  /**
   * @param {boolean} isOpen
   * @param {EventTarget} events
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(isOpen, events, parent, controls) {
    super(parent, controls)

    /** @private */
    this.panelOpen_ = Boolean(isOpen)
    /** @private */
    this.racing_ = false
    /** @private */
    this.active_ = false

    /** @private */
    this.button_ = document.createElement('button')
    this.button_.classList.add('cdn-accelerator-button', 'shaka-tooltip')
    this.button_.setAttribute('aria-haspopup', 'dialog')

    /** @private */
    this.icon_ = new shaka.ui.Icon(
      this.button_,
      PlayerIcons.CDN_ACCELERATOR || FALLBACK_CDN_ICON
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
      events.dispatchEvent(new CustomEvent('toggleCdnPanel', {
        detail: !this.panelOpen_
      }))
    })

    this.eventManager.listen(events, 'setCdnPanelOpen', (/** @type {CustomEvent} */ event) => {
      this.panelOpen_ = Boolean(event.detail)
      this.updateLocalizedStrings()
    })

    this.eventManager.listen(events, 'setCdnPanelState', (/** @type {CustomEvent} */ event) => {
      const detail = event.detail
      if (detail && typeof detail === 'object') {
        if (typeof detail.open === 'boolean') {
          this.panelOpen_ = detail.open
        }
        if (typeof detail.racing === 'boolean') {
          this.racing_ = detail.racing
        }
        if (typeof detail.active === 'boolean') {
          this.active_ = detail.active
        }
        this.updateLocalizedStrings()
      }
    })

    this.updateLocalizedStrings()
  }

  /** @override */
  updateLocalizedStrings() {
    this.icon_.use(PlayerIcons.CDN_ACCELERATOR || FALLBACK_CDN_ICON)

    const buttonLabel = i18n.global.t('Video.Player.CdnAccelerator.Button Label')
    this.nameSpan_.textContent = buttonLabel
    this.currentState_.textContent = this.localization.resolve(this.panelOpen_ ? 'ON' : 'OFF')

    this.button_.ariaLabel = buttonLabel
    this.button_.setAttribute('aria-expanded', String(this.panelOpen_))
    this.button_.dataset.cdnPanelOpen = String(this.panelOpen_)
    this.button_.classList.toggle('cdn-panel-open', this.panelOpen_)
    this.button_.classList.toggle('cdn-racing', this.racing_)
    this.button_.classList.toggle('cdn-active', this.active_)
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
