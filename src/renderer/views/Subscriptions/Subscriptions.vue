<template>
  <div>
    <FtCard class="card">
      <h2>
        <FontAwesomeIcon
          :icon="['fas', 'rss']"
          class="subscriptionIcon"
        />
        {{ $t("Subscriptions.Subscriptions") }}
      </h2>
      <SubscriptionsVideos
        v-if="!hideSubscriptionsVideos"
        id="subscriptionsPanel"
      />
      <p
        v-else
        class="message"
      >
        {{ $t("Subscriptions.All Subscription Tabs Hidden", {
          subsection: $t('Settings.Distraction Free Settings.Sections.Subscriptions Page'),
          settingsSection: $t('Settings.Distraction Free Settings.Distraction Free Settings')
        }) }}
      </p>
    </FtCard>
  </div>
</template>

<script setup>
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { computed } from 'vue'

import FtCard from '../../components/ft-card/ft-card.vue'
import SubscriptionsVideos from '../../components/SubscriptionsVideos.vue'

import store from '../../store/index'

/** @type {import('vue').ComputedRef<boolean>} */
const hideSubscriptionsVideos = computed(() => {
  return Boolean(store.getters.getHideSubscriptionsVideos)
})
</script>

<style scoped src="./Subscriptions.css" />
