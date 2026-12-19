import { matchesBsbOtaSponsorRegex } from './sponsorblock.js'

self.onmessage = ({ data: { rules, texts } }) => {
  self.postMessage(texts.map(text => matchesBsbOtaSponsorRegex(text, rules).matched))
}
