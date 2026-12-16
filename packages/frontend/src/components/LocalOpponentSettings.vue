<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import GameSummary from './GameSummary.vue'
import GameToggle from './GameToggle.vue'
import GameSlider from './GameSlider.vue'
import GameTextInput from './GameTextInput.vue'

defineProps<{ error: string }>()
const type = defineModel<'human' | 'engine'>('type', { required: true })
const color = defineModel<'white' | 'black' | 'random'>('color', { required: true })
const skillLevel = defineModel<number>('skillLevel', { required: true })
const seconds = defineModel<number>('seconds', { required: true })
const timeMode = defineModel<'automatic' | 'fixed'>('timeMode', { required: true })
const book = defineModel<boolean>('book', { required: true })
const { t } = useI18n()
</script>

<template>
  <section class="local-opponent-settings" @keydown.stop>
    <div class="opponent-row">
      <span>{{ t('opponent.type') }}</span>
      <div class="opponent-options">
        <GameToggle v-model="type" type="radio" value="human"><span>{{ t('opponent.human') }}</span></GameToggle>
        <GameToggle v-model="type" type="radio" value="engine"><span>{{ t('opponent.engine') }}</span></GameToggle>
      </div>
    </div>
    <template v-if="type === 'engine'">
      <div class="opponent-row"><span>{{ t('button.engine') }}</span><span>Kairos</span></div>
      <div class="opponent-row">
        <span>{{ t('opponent.playAs') }}</span>
        <div class="opponent-options">
          <GameToggle v-model="color" type="radio" value="white"><span>{{ t('axisView.white') }}</span></GameToggle>
          <GameToggle v-model="color" type="radio" value="black"><span>{{ t('axisView.black') }}</span></GameToggle>
          <GameToggle v-model="color" type="radio" value="random"><span>{{ t('opponent.random') }}</span></GameToggle>
        </div>
      </div>
      <div class="opponent-row">
        <span>{{ t('opponent.skill') }}</span>
        <div class="opponent-skill">
          <GameSlider v-model="skillLevel" :aria-label="t('opponent.skill')" :min="1" :max="8" :step="1" />
          <span>{{ skillLevel }}</span>
        </div>
      </div>
      <details class="opponent-advanced">
        <GameSummary>{{ t('opponent.advanced') }}</GameSummary>
        <div class="opponent-row">
          <span>{{ t('opponent.timeMode') }}</span>
          <div class="opponent-options" role="radiogroup" :aria-label="t('opponent.timeMode')">
            <GameToggle v-model="timeMode" type="radio" name="opponent-time" value="automatic">{{ t('opponent.automatic') }}</GameToggle>
            <GameToggle v-model="timeMode" type="radio" name="opponent-time" value="fixed">{{ t('opponent.fixed') }}</GameToggle>
          </div>
        </div>
        <label v-if="timeMode === 'fixed'" class="opponent-row">
          <span>{{ t('opponent.time') }}</span>
          <span class="opponent-seconds"><GameTextInput v-model.number="seconds" type="number" min="0.25" max="10" step="0.25" /> s</span>
        </label>
        <div class="opponent-row"><span>{{ t('opponent.book') }}</span><GameToggle v-model="book" type="checkbox" :title="t('opponent.book')" :aria-label="t('opponent.book')" /></div>
      </details>
      <p v-if="error" class="opponent-error" role="alert">{{ error }}</p>
    </template>
  </section>
</template>

<style scoped>
.local-opponent-settings { display: flex; flex-direction: column; gap: calc(var(--button-content-gap) * 2); }
.opponent-row { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--button-content-gap); font-size: 20px; }
.opponent-options { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: calc(var(--button-content-gap) * 1.5); margin-left: auto; }
.opponent-skill, .opponent-seconds { display: flex; align-items: center; gap: var(--button-content-gap); margin-left: auto; }
.opponent-skill { padding-left: 12px; gap: 24px; font-variant-numeric: tabular-nums; }
.opponent-error { margin: 0; color: var(--button-danger-border-color, var(--button-text-color)); font-size: 16px; overflow-wrap: anywhere; }
.opponent-advanced > summary { font-size: 18px; }
.opponent-advanced .opponent-row { margin-top: 16px; }
</style>
