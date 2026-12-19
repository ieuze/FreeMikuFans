import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { load as loadYaml } from 'js-yaml'

const errors = []

// vue-i18n literal interpolations such as {'|'} are text, not arguments.
function placeholders(message) {
  return [...new Set(message.match(/\{[^{}']+\}/g))].sort().join(',')
}

function checkMessages(reference, translation, fileName, path = []) {
  if (translation === '') { return }
  if (typeof reference === 'object' && reference !== null &&
      typeof translation === 'object' && translation !== null && !Array.isArray(translation)) {
    for (const [key, value] of Object.entries(translation)) {
      if (Object.hasOwn(reference, key)) {
        checkMessages(reference[key], value, fileName, [...path, key])
      }
    }
    return
  }

  if (typeof reference !== 'string' || typeof translation !== 'string' ||
      placeholders(reference) !== placeholders(translation)) {
    errors.push({
      fileName,
      key: path.join('.'),
      error: 'Unexpected message type or interpolation',
      defaultValue: reference,
      value: translation,
    })
  }
}

for (const folder of ['locales', 'locales-extensions']) {
  const dir = join(import.meta.dirname, '..', 'static', folder)
  const readLocale = file => loadYaml(readFileSync(join(dir, file), 'utf8'))
  const reference = readLocale('en-US.yaml')
  for (const file of readdirSync(dir)) {
    if (file !== 'en-US.yaml' && file.endsWith('.yaml')) {
      checkMessages(reference, readLocale(file), `${folder}/${file}`)
    }
  }
}

writeFileSync('locale-errors.json', JSON.stringify(errors, null, 2))
if (errors.length > 0) {
  console.error(errors)
  process.exitCode = 1
} else {
  console.log('no issues found')
}
