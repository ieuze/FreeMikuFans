<template>
  <FtSettingsSection
    :title="t('Settings.CdnAccelerator.Section Title')"
  >
    <div :data-settings-search-context="t('Settings.CdnAccelerator.Section Title')">
      <p class="cdnDescription">
        {{ t('Settings.CdnAccelerator.Description') }}
      </p>

      <FtFlexBox>
        <FtSelect
          :placeholder="t('Settings.CdnAccelerator.Mode')"
          :value="cdnAccelMode"
          :select-names="modeNames"
          :select-values="MODE_VALUES"
          :icon="['fas', 'bolt']"
          @change="handleUpdateMode"
        />
        <FtSelect
          :placeholder="t('Settings.CdnAccelerator.MCDN Mode')"
          :value="cdnAccelMcdnMode"
          :select-names="mcdnModeNames"
          :select-values="MCDN_MODE_VALUES"
          :icon="['fas', 'server']"
          @change="handleUpdateMcdnMode"
        />
      </FtFlexBox>

      <template v-if="cdnAccelMode === 'fixed'">
        <FtFlexBox>
          <FtSelect
            :placeholder="t('Settings.CdnAccelerator.Fixed Node')"
            :value="cdnAccelFixedHost"
            :select-names="fixedNodeSelectNames"
            :select-values="fixedNodeSelectValues"
            :icon="['fas', 'globe']"
            @change="handleUpdateFixedHost"
          />
          <FtInput
            ref="customHostInput"
            class="customHostInput"
            :label="t('Settings.CdnAccelerator.Custom Host')"
            :placeholder="t('Settings.CdnAccelerator.Custom Host Placeholder')"
            :show-action-button="false"
            :show-label="true"
            :value="cdnAccelCustomHost"
            @blur="handleUpdateCustomHost"
          />
        </FtFlexBox>
      </template>

      <FtFlexBox class="settingsFlexStart500px">
        <FtToggleSwitch
          :label="t('Settings.CdnAccelerator.Show Player Button')"
          :default-value="cdnAccelShowPlayerButton"
          @change="handleUpdateShowPlayerButton"
        />
        <FtToggleSwitch
          :label="t('Settings.CdnAccelerator.Prefer Overseas')"
          :default-value="cdnAccelPreferOverseas"
          @change="handleUpdatePreferOverseas"
        />
      </FtFlexBox>

      <div
        class="catalogCard"
        data-cdn-catalog-card="true"
      >
        <div class="catalogHeader">
          <span class="catalogTitle">
            <FontAwesomeIcon
              :icon="['fas', 'server']"
              aria-hidden="true"
            />
            {{ t('Settings.CdnAccelerator.Catalog Sync Title') }}
          </span>
          <span
            class="catalogBadge"
            :class="{ synced: catalog?.isOverride }"
            :data-cdn-catalog-override="String(Boolean(catalog?.isOverride))"
          >
            {{ catalogBadgeLabel }}
          </span>
        </div>

        <p class="catalogMeta">
          <span>
            {{ t('Settings.CdnAccelerator.Catalog Version Info', { version: catalogVersionText }) }}
          </span>
          <span v-if="formattedCatalogSyncedAt">
            • {{ t('Settings.CdnAccelerator.Catalog Synced Info', { time: formattedCatalogSyncedAt }) }}
          </span>
        </p>

        <FtToggleSwitch
          v-if="USING_ELECTRON"
          :label="t('Settings.CdnAccelerator.Auto Sync Catalog')"
          :default-value="store.getters.getCdnAccelAutoSyncCatalog"
          @change="store.dispatch('updateCdnAccelAutoSyncCatalog', $event)"
        />
        <div
          v-if="USING_ELECTRON"
          class="actionsRow"
        >
          <FtButton
            :label="isSyncingCatalog ? t('Settings.CdnAccelerator.Syncing Catalog') : t('Settings.CdnAccelerator.Sync Catalog')"
            :icon="['fas', 'sync']"
            :disabled="isSyncingCatalog"
            @click="handleSyncCatalog"
          />
          <FtButton
            v-if="catalog?.isOverride"
            :label="t('Settings.CdnAccelerator.Reset Catalog')"
            :icon="['fas', 'rotate-left']"
            text-color="var(--primary-text-color)"
            background-color="var(--card-bg-color)"
            :disabled="isSyncingCatalog"
            @click="handleResetCatalog"
          />
        </div>
        <p
          v-else
          class="mutedHint"
        >
          {{ t('Settings.CdnAccelerator.Electron Only') }}
        </p>
      </div>

      <div class="subSection">
        <h4 class="subSectionTitle">
          <FontAwesomeIcon
            :icon="['fas', 'gauge-high']"
            aria-hidden="true"
          />
          {{ t('Settings.CdnAccelerator.Learned Hosts Title') }}
        </h4>

        <p
          v-if="learnedHosts.length === 0"
          class="mutedHint"
        >
          {{ t('Settings.CdnAccelerator.Learned Hosts Empty') }}
        </p>
        <div
          v-else
          class="learnedTableWrapper"
        >
          <table class="learnedTable">
            <thead>
              <tr>
                <th class="learnedTableHead">
                  {{ t('Settings.CdnAccelerator.Host Column') }}
                </th>
                <th class="learnedTableHead">
                  {{ t('Settings.CdnAccelerator.Speed Column') }}
                </th>
                <th class="learnedTableHead">
                  {{ t('Settings.CdnAccelerator.Status Column') }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="entry in learnedHosts"
                :key="entry.host"
              >
                <td class="learnedTableCell hostCell">
                  {{ entry.host }}
                </td>
                <td class="learnedTableCell">
                  {{ formatHostSpeed(entry) }}
                </td>
                <td class="learnedTableCell">
                  <span
                    class="statusPill"
                    :class="entry.recentlyFailed ? 'penalized' : 'healthy'"
                  >
                    {{ entry.recentlyFailed ? t('Settings.CdnAccelerator.Status Penalized') : t('Settings.CdnAccelerator.Status Healthy') }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="actionsRow">
          <FtButton
            :label="t('Settings.CdnAccelerator.Clear Learned History')"
            :icon="['fas', 'trash']"
            text-color="var(--primary-text-color)"
            background-color="var(--secondary-card-bg-color)"
            @click="handleClearLearnedHistory"
          />
          <FtButton
            :label="t('Settings.CdnAccelerator.Copy Diagnostics')"
            :icon="['fas', 'copy']"
            text-color="var(--primary-text-color)"
            background-color="var(--secondary-card-bg-color)"
            @click="handleCopyDiagnostics"
          />
        </div>
      </div>
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsSection from '../FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'

import store from '../../store/index'
import { copyToClipboard, showToast } from '../../helpers/utils'
import {
  catalogEvents,
  clearLearnedHistory,
  getCdnCatalog,
  getFixedNodeChoices,
  getLearnedHosts,
  getSanitizedDiagnostics,
  resetCdnCatalogOverride,
  syncCdnCatalog
} from '../../helpers/cdnAccelerator/index.js'

const { t } = useI18n()

const USING_ELECTRON = Boolean(process.env.IS_ELECTRON)

const MODE_VALUES = ['auto', 'fixed', 'off']
const MCDN_MODE_VALUES = ['proxy-all', 'proxy-v1', 'replace']

const customHostInputRef = useTemplateRef('customHostInput')

const catalog = ref(null)
const fixedChoices = ref([])
const learnedHosts = ref([])
const isSyncingCatalog = ref(false)

const cdnAccelMode = computed(() => {
  const mode = store.getters.getCdnAccelMode
  if (mode === 'auto' || mode === 'fixed' || mode === 'off') {
    return mode
  }
  return store.getters.getCdnAccelEnabled === false ? 'off' : 'auto'
})

const cdnAccelFixedHost = computed(() => store.getters.getCdnAccelFixedHost || '')
const cdnAccelCustomHost = computed(() => store.getters.getCdnAccelCustomHost || '')
const cdnAccelMcdnMode = computed(() => store.getters.getCdnAccelMcdnMode || 'proxy-all')
const cdnAccelShowPlayerButton = computed(() => store.getters.getCdnAccelShowPlayerButton ?? true)
const cdnAccelPreferOverseas = computed(() => store.getters.getCdnAccelPreferOverseas ?? true)

const modeNames = computed(() => [
  t('Settings.CdnAccelerator.Mode Auto'),
  t('Settings.CdnAccelerator.Mode Fixed'),
  t('Settings.CdnAccelerator.Mode Off')
])

const mcdnModeNames = computed(() => [
  t('Settings.CdnAccelerator.MCDN Proxy All'),
  t('Settings.CdnAccelerator.MCDN Proxy V1'),
  t('Settings.CdnAccelerator.MCDN Replace')
])

const fixedNodeSelectValues = computed(() => [
  '',
  ...fixedChoices.value.map((choice) => choice.host)
])

const fixedNodeSelectNames = computed(() => [
  t('Settings.CdnAccelerator.Fixed Node Default'),
  ...fixedChoices.value.map((choice) => choice.label || choice.host)
])

const catalogVersionText = computed(() => {
  return catalog.value?.version || t('Settings.CdnAccelerator.Catalog Builtin')
})

const catalogBadgeLabel = computed(() => {
  if (catalog.value?.isOverride) {
    return catalog.value.version || t('Settings.CdnAccelerator.Catalog Sync Title')
  }
  return t('Settings.CdnAccelerator.Catalog Builtin')
})

const formattedCatalogSyncedAt = computed(() => {
  const raw = catalog.value?.syncedAt
  if (!raw) { return '' }
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? String(raw) : date.toLocaleString()
})

function refreshCatalogAndHistory() {
  try {
    catalog.value = getCdnCatalog()
    fixedChoices.value = getFixedNodeChoices()
    learnedHosts.value = getLearnedHosts()
  } catch (err) {
    console.warn('Failed to load CDN Accelerator state:', err)
  }
}

/**
 * @param {{ mbps?: number, bandMbps?: number }} entry
 * @returns {string}
 */
function formatHostSpeed(entry) {
  const speed = Number(entry?.bandMbps ?? entry?.mbps ?? 0)
  const formatted = Number.isFinite(speed) && speed > 0 ? speed.toFixed(1) : '0.0'
  return t('Settings.CdnAccelerator.Speed Mbps', { value: formatted })
}

async function handleSyncCatalog() {
  if (!USING_ELECTRON || typeof window.ftElectron?.cdnAccelSyncCatalog !== 'function' || isSyncingCatalog.value) {
    return
  }

  isSyncingCatalog.value = true
  try {
    const result = await syncCdnCatalog({ force: true })
    showToast(t('Settings.CdnAccelerator.Sync Success', {
      version: result.version || catalogVersionText.value
    }))
  } catch (err) {
    showToast(t('Settings.CdnAccelerator.Sync Failed', {
      error: err?.message || String(err)
    }))
  } finally {
    isSyncingCatalog.value = false
  }
}

function handleResetCatalog() {
  try {
    resetCdnCatalogOverride()
    refreshCatalogAndHistory()
    showToast(t('Settings.CdnAccelerator.Reset Catalog Success'))
  } catch (err) {
    console.warn('Failed to reset CDN catalog:', err)
  }
}

function handleClearLearnedHistory() {
  try {
    clearLearnedHistory()
    refreshCatalogAndHistory()
    showToast(t('Settings.CdnAccelerator.Clear History Success'))
  } catch (err) {
    console.warn('Failed to clear CDN learned history:', err)
  }
}

async function handleCopyDiagnostics() {
  try {
    const diagnostics = getSanitizedDiagnostics()
    await copyToClipboard(JSON.stringify(diagnostics, null, 2), {
      messageOnSuccess: t('Settings.CdnAccelerator.Diagnostics Copied'),
      messageOnError: t('Settings.CdnAccelerator.Diagnostics Failed')
    })
  } catch (err) {
    console.warn('Failed to copy CDN diagnostics:', err)
    showToast(t('Settings.CdnAccelerator.Diagnostics Failed'))
  }
}

onMounted(() => {
  catalogEvents.addEventListener('change', refreshCatalogAndHistory)
  refreshCatalogAndHistory()
})
onBeforeUnmount(() => catalogEvents.removeEventListener('change', refreshCatalogAndHistory))

/** @param {string} value */
function handleUpdateMode(value) {
  store.dispatch('updateCdnAccelMode', value)
  store.dispatch('updateCdnAccelEnabled', value !== 'off')
}

/** @param {string} value */
function handleUpdateFixedHost(value) {
  store.dispatch('updateCdnAccelFixedHost', String(value ?? '').trim())
}

/** @param {string} value */
function handleUpdateCustomHost(value) {
  const trimmed = String(value ?? '').trim()
  store.dispatch('updateCdnAccelCustomHost', trimmed)
  if (trimmed !== value) {
    customHostInputRef.value?.setText(trimmed)
  }
}

/** @param {string} value */
function handleUpdateMcdnMode(value) {
  store.dispatch('updateCdnAccelMcdnMode', value)
}

/** @param {boolean} value */
function handleUpdateShowPlayerButton(value) {
  store.dispatch('updateCdnAccelShowPlayerButton', value)
}

/** @param {boolean} value */
function handleUpdatePreferOverseas(value) {
  store.dispatch('updateCdnAccelPreferOverseas', value)
}
</script>

<style scoped src="./CdnAcceleratorSettings.css" />
