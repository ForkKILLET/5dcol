<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import GameToggle from './GameToggle.vue'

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
      <label class="opponent-row">
        <span>{{ t('opponent.skill') }}</span>
        <select v-model.number="skillLevel"><option v-for="level in 8" :key="level" :value="level">{{ level }}</option></select>
      </label>
      <details class="opponent-advanced">
        <summary>{{ t('opponent.advanced') }}</summary>
        <label class="opponent-row">
          <span>{{ t('opponent.timeMode') }}</span>
          <select v-model="timeMode"><option value="automatic">{{ t('opponent.automatic') }}</option><option value="fixed">{{ t('opponent.fixed') }}</option></select>
        </label>
        <label v-if="timeMode === 'fixed'" class="opponent-row">
          <span>{{ t('opponent.time') }}</span>
          <span><input v-model.number="seconds" type="number" min="0.25" max="10" step="0.25" /> s</span>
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
.opponent-options { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: calc(var(--button-content-gap) * 1.5); }
select, input { box-sizing: border-box; height: 32px; max-width: 100%; padding: 2px 8px; border: var(--button-small-border) solid var(--button-border-color); border-radius: 4px; background: var(--button-fill-color); color: var(--button-text-color); font: inherit; }
select { min-width: 76px; }
input { width: 96px; }
.opponent-error { margin: 0; color: var(--button-danger-border-color, var(--button-text-color)); font-size: 16px; overflow-wrap: anywhere; }
.opponent-advanced > summary { cursor: pointer; font-size: 18px; }
.opponent-advanced .opponent-row { margin-top: 16px; }
</style>
