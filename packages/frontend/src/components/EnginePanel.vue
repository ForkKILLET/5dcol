<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { z } from 'zod'
import type { GameState } from '@5dcol/core'
import type { Game } from '@engine/game'
import { AnalysisSession } from '@/analysis/session'
import { KairosProvider } from '@/analysis/kairos/provider'
import { KAIROS_BUILD } from '@/analysis/kairos/build'
import type { AnalysisSnapshot, EngineCandidate, EngineScore } from '@/analysis/types'
import { useStorageRef } from '@/composables/storage'
import GameButton from './GameButton.vue'
import GameIcon from './GameIcon.vue'
import GamePanel from './GamePanel.vue'

const props = defineProps<{ game: Game | null, position: GameState | null, studyId: string }>()
const emit = defineEmits<{ minHeightChange: [height: number] }>()
const { t } = useI18n()
const snapshot = shallowRef<AnalysisSnapshot>({ phase: 'idle', positionKey: '', candidates: [], progress: {}, error: null })
const running = ref(false)
const previewRank = ref<number | null>(null)
const saved = ref<string[]>([])
const saveError = ref('')
const optionsSchema = z.object({
  movetime: z.number().min(250).max(10_000).catch(2_000),
  multiPV: z.number().int().min(1).max(3).catch(1),
})
const options = useStorageRef('5dcol.engineAnalysisOptions', { movetime: 2_000, multiPV: 1 }, {
  deep: true,
  parse: raw => optionsSchema.parse(JSON.parse(raw)),
})
const seconds = computed({
  get: () => options.value.movetime / 1_000,
  set: value => { options.value.movetime = Math.min(10_000, Math.max(250, Number(value) * 1_000 || 2_000)) },
})
const session = new AnalysisSession(() => new KairosProvider(), value => {
  snapshot.value = value
  if (value.phase === 'error') running.value = false
})
const sourceUrl = new URL(`${import.meta.env.BASE_URL}assets/engines/kairos/README.txt`, window.location.href).href
const progressText = computed(() => {
  const stats = snapshot.value.progress
  return [
    stats.depth === undefined ? '' : `${t('engine.depth')} ${stats.depth}`,
    stats.nodes === undefined ? '' : `${new Intl.NumberFormat(undefined, { notation: 'compact' }).format(stats.nodes)} ${t('engine.nodes')}`,
    stats.nps === undefined ? '' : `${new Intl.NumberFormat(undefined, { notation: 'compact' }).format(stats.nps)} n/s`,
    stats.time === undefined ? '' : `${(stats.time / 1_000).toFixed(1)}s`,
  ].filter(Boolean).join(' / ')
})

watch(() => [props.position, props.studyId] as const, ([state, id]) => session.setPosition(state, id), { immediate: true })
watch(options, value => { clearPreview(); session.setOptions(value) }, { deep: true, immediate: true })
watch(() => snapshot.value.candidates, candidates => {
  if (previewRank.value === null) return
  const candidate = candidates.find(item => item.rank === previewRank.value)
  if (candidate) props.game?.setAnalysisPreview(candidate.actions[0])
  else clearPreview()
})
watch(() => snapshot.value.positionKey, () => {
  clearPreview()
  saved.value = []
  saveError.value = ''
})
watch(() => props.game, (_game, oldGame) => oldGame?.setAnalysisPreview(null))
onMounted(() => emit('minHeightChange', 260))
onBeforeUnmount(() => { session.dispose(); clearPreview() })

function clearPreview() {
  props.game?.setAnalysisPreview(null)
  previewRank.value = null
}

function toggle() {
  running.value = ! running.value
  if (running.value) session.start()
  else session.stop()
}

function preview(candidate: EngineCandidate) {
  const next = previewRank.value === candidate.rank ? null : candidate.rank
  props.game?.setAnalysisPreview(next === null ? null : candidate.actions[0])
  previewRank.value = next
}

function signature(candidate: EngineCandidate) { return JSON.stringify(candidate.actions) }

function save(candidate: EngineCandidate) {
  try {
    const source = `Kairos ${KAIROS_BUILD.engine.slice(0, 7)}, ${t('engine.depth')} ${candidate.depth}, ${scoreText(candidate.score)}`
    if (! props.game?.saveAnalysisVariation(candidate.actions, snapshot.value.positionKey, source)) {
      throw new Error(t('engine.error.stale'))
    }
    saved.value = [...saved.value, signature(candidate)]
    saveError.value = ''
  }
  catch (error) { saveError.value = String(error).slice(0, 300) }
}

function scoreText(score: EngineScore | null) {
  if (! score) return t('engine.noScore')
  const value = score.value > 0 ? `+${score.value}` : String(score.value)
  const bound = score.bound === 'lower' ? '>= ' : score.bound === 'upper' ? '<= ' : ''
  return `${bound}${score.kind === 'mate' ? 'M' : 'cp '}${value}`
}
</script>

<template>
  <GamePanel class="engine-panel" @keydown.stop>
    <div class="engine-toolbar">
      <a class="engine-name" :href="sourceUrl" target="_blank" rel="noopener" :title="t('engine.license')">Kairos</a>
      <span class="engine-build">{{ KAIROS_BUILD.engine.slice(0, 7) }}</span>
      <GameButton
        shape="circle" size="tiny" class="engine-run"
        :title="t(running ? 'engine.stop' : 'engine.start')"
        :aria-label="t(running ? 'engine.stop' : 'engine.start')"
        :disabled="!position || (!running && position.pendingMoves.length > 0)"
        @click="toggle"
      ><GameIcon :name="running ? 'stop' : 'play'" /></GameButton>
    </div>
    <div class="engine-settings">
      <label>{{ t('engine.time') }} <input v-model="seconds" type="number" min="0.25" max="10" step="0.25" /> s</label>
      <label>{{ t('engine.lines') }} <select v-model.number="options.multiPV"><option v-for="count in 3" :key="count" :value="count">{{ count }}</option></select></label>
    </div>
    <div class="engine-status" role="status">{{ t(`engine.phase.${snapshot.phase}`) }}</div>
    <div v-if="progressText" class="engine-stats">{{ progressText }}</div>
    <div class="engine-results">
      <div v-if="snapshot.error" class="engine-error" role="alert">
        {{ t(`engine.error.${snapshot.error.code}`) }}
        <details><summary>{{ t('engine.details') }}</summary><p>{{ snapshot.error.message }}</p></details>
      </div>
      <article v-for="candidate in snapshot.candidates" :key="candidate.rank" class="engine-candidate">
        <div class="engine-candidate-header">
          <span class="engine-rank">{{ candidate.rank }}.</span>
          <strong class="engine-score" :title="t(candidate.score?.kind === 'mate' ? 'engine.mateHint' : 'engine.scoreHint')">{{ scoreText(candidate.score) }}</strong>
          <span class="engine-candidate-depth">{{ t('engine.depth') }} {{ candidate.depth }}</span>
          <GameButton
            shape="circle" size="tiny" :title="t('engine.preview')" :aria-label="t('engine.preview')"
            :pressed="previewRank === candidate.rank" :disabled="!snapshot.positionKey"
            @click="preview(candidate)"
          ><GameIcon name="eye" /></GameButton>
          <GameButton
            shape="circle" size="tiny" :title="t('engine.save')" :aria-label="t('engine.save')"
            :disabled="saved.includes(signature(candidate)) || !snapshot.positionKey"
            @click="save(candidate)"
          ><GameIcon name="branch" /></GameButton>
        </div>
        <div class="engine-moves">{{ candidate.notation[0] }}</div>
        <details v-if="candidate.notation.length > 1" class="engine-pv">
          <summary>{{ t(candidate.truncated ? 'engine.continuationLimited' : 'engine.continuation', { count: candidate.notation.length }) }}</summary>
          <ol><li v-for="(action, index) in candidate.notation.slice(1)" :key="index">{{ action }}</li></ol>
        </details>
        <span v-if="saved.includes(signature(candidate))" class="engine-saved">{{ t('engine.saved') }}</span>
      </article>
      <p v-if="snapshot.phase === 'complete' && !snapshot.candidates.length">{{ t('engine.noResult') }}</p>
      <p v-if="saveError" class="engine-error" role="alert">{{ saveError }}</p>
    </div>
  </GamePanel>
</template>

<style scoped>
.engine-panel { flex: 1 1 auto; min-width: 0; min-height: 0; gap: 10px; padding: 12px; font-size: 16px; }
.engine-toolbar, .engine-settings, .engine-candidate-header { display: flex; align-items: center; gap: 8px; min-width: 0; }
.engine-name { color: inherit; font-size: 22px; text-decoration-thickness: 1px; text-underline-offset: 4px; }
.engine-build, .engine-stats, .engine-candidate-depth, .engine-rank { opacity: 0.7; font-size: 14px; }
.engine-run { margin-left: auto; }
.engine-settings { flex-wrap: wrap; justify-content: space-between; }
.engine-settings label { display: flex; align-items: center; gap: 6px; }
.engine-settings input, .engine-settings select { box-sizing: border-box; min-width: 48px; max-width: 72px; height: 28px; border: 1px solid var(--button-border-color); border-radius: 4px; padding: 2px 4px; background: var(--button-fill-color); color: inherit; font: inherit; }
.engine-status { font-size: 15px; min-height: 18px; }
.engine-results { flex: 1 1 auto; min-height: 0; overflow: auto; padding-right: var(--scrollbar-content-gap); padding-bottom: var(--scrollbar-content-bottom-gap); }
.engine-candidate { padding: 10px 0; border-top: 1px solid var(--button-border-color); }
.engine-candidate-header { flex-wrap: wrap; }
.engine-score { font-size: 18px; font-weight: 400; font-variant-numeric: tabular-nums; }
.engine-candidate-depth { margin-right: auto; }
.engine-moves { margin-top: 8px; overflow-wrap: anywhere; line-height: 1.4; }
.engine-pv { margin-top: 8px; }
.engine-pv summary, .engine-error summary { cursor: pointer; }
.engine-pv ol { padding-left: 22px; margin: 8px 0; }
.engine-pv li { overflow-wrap: anywhere; padding-bottom: 8px; }
.engine-error { color: var(--button-danger-border-color, var(--button-text-color)); overflow-wrap: anywhere; }
.engine-error p { margin: 8px 0; }
.engine-saved { display: block; padding-top: 6px; font-size: 14px; }
</style>
