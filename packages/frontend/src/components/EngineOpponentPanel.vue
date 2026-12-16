<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import GameSummary from './GameSummary.vue'
import type { EngineOpponent } from '@/analysis/opponent'
import type { EngineMatchSnapshot } from '@/analysis/engineMatch'
import { KAIROS_BUILD } from '@/analysis/kairos/build'
import GameButton from './GameButton.vue'
import GameIcon from './GameIcon.vue'
import GamePanel from './GamePanel.vue'

const props = defineProps<{ opponent: EngineOpponent, snapshot: EngineMatchSnapshot }>()
const emit = defineEmits<{ toggle: [], retry: [], upgrade: [], takeover: [], minHeightChange: [height: number] }>()
const unavailable = computed(() => props.opponent.build !== KAIROS_BUILD.sha256)
const { t } = useI18n()
const sourceUrl = new URL(`${import.meta.env.BASE_URL}assets/engines/kairos/README.txt`, window.location.href).href
const updateHeight = () => emit('minHeightChange', unavailable.value ? 220 : 150)
onMounted(updateHeight)
watch(unavailable, updateHeight)
</script>

<template>
  <GamePanel class="engine-opponent-panel" @keydown.stop>
    <div class="opponent-toolbar">
      <a :href="sourceUrl" target="_blank" rel="noopener" :title="t('engine.license')">Kairos</a>
      <span class="opponent-build">{{ KAIROS_BUILD.engine.slice(0, 7) }}</span>
      <GameButton shape="circle" size="tiny" :aria-label="t(opponent.paused ? 'opponent.resume' : 'opponent.pause')" :title="t(opponent.paused ? 'opponent.resume' : 'opponent.pause')" @click="emit('toggle')">
        <GameIcon :name="opponent.paused ? 'play' : 'stop'" />
      </GameButton>
      <GameButton v-if="snapshot.phase === 'error' && !unavailable" shape="circle" size="tiny" :title="t('opponent.retry')" :aria-label="t('opponent.retry')" @click="emit('retry')"><GameIcon name="reset" /></GameButton>
    </div>
    <div class="opponent-meta">{{ t(opponent.player === 0 ? 'axisView.white' : 'axisView.black') }} / {{ t('opponent.level', { level: opponent.skillLevel }) }} / {{ opponent.timeMode === 'automatic' ? t('opponent.automatic') : `${opponent.movetime / 1000}s` }}<span v-if="opponent.book"> / {{ t('opponent.book') }}</span></div>
    <div class="opponent-status" role="status">{{ t(`opponent.phase.${snapshot.phase}`) }}</div>
    <template v-if="unavailable">
      <div class="opponent-error" role="alert">{{ t('engine.error.version') }}</div>
      <GameButton size="tiny" @click="emit('upgrade')">{{ t('opponent.upgrade', { version: KAIROS_BUILD.engine.slice(0, 7) }) }}</GameButton>
    </template>
    <div v-else-if="snapshot.error" class="opponent-error" role="alert">
      {{ t(`engine.error.${snapshot.error.code}`) }}
      <details><GameSummary>{{ t('engine.details') }}</GameSummary><p>{{ snapshot.error.message }}</p></details>
    </div>
    <GameButton size="tiny" @click="emit('takeover')"><GameIcon name="members" /><span>{{ t('opponent.takeover') }}</span></GameButton>
  </GamePanel>
</template>

<style scoped>
.engine-opponent-panel { display: flex; flex-direction: column; gap: var(--button-content-gap); min-height: 0; overflow: auto; font-size: 16px; }
.opponent-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--button-content-gap); }
.opponent-toolbar a { color: var(--button-text-color); }
.opponent-build, .opponent-meta { opacity: 0.7; font-size: 14px; overflow-wrap: anywhere; }
.opponent-error { color: var(--button-danger-border-color, var(--button-text-color)); font-size: 14px; overflow-wrap: anywhere; }
.opponent-error p { margin: 4px 0; }
.engine-opponent-panel > button { align-self: flex-start; max-width: 100%; }
</style>
