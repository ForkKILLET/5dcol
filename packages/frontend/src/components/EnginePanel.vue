<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { z } from 'zod'
import type { GameState } from '@5dcol/core'
import type { StudyPosition } from '@5dcol/shared/protocol'
import type { Game } from '@engine/game'
import { AnalysisSession } from '@/analysis/session'
import { BatchAnalysisSession, defaultBatchRange, isValidBatchRange, MAX_BATCH_POSITIONS, MAX_BATCH_SEARCH_MS, type BatchSnapshot } from '@/analysis/batch'
import type { AnalysisBranch } from '@/analysis/branch'
import { scoreText as formatScore } from '@/analysis/score'
import { KairosProvider } from '@/analysis/kairos/provider'
import { KAIROS_BUILD } from '@/analysis/kairos/build'
import type { AnalysisSnapshot, EngineCandidate, EngineScore } from '@/analysis/types'
import { useStorageRef } from '@/composables/storage'
import GameButton from './GameButton.vue'
import GameIcon from './GameIcon.vue'
import GamePanel from './GamePanel.vue'
import EngineEvaluationCurve from './EngineEvaluationCurve.vue'

const props = withDefaults(defineProps<{
  game: Game | null
  position: GameState | null
  studyId: string
  branch?: AnalysisBranch | null
  saveDisabledReason?: string
  following?: boolean
}>(), { saveDisabledReason: '', following: false, branch: null })
const emit = defineEmits<{ minHeightChange: [height: number], focusPosition: [position: StudyPosition] }>()
const { t } = useI18n()
const snapshot = shallowRef<AnalysisSnapshot>({ phase: 'idle', positionKey: '', candidates: [], progress: {}, error: null })
const running = ref(false)
const saveError = ref('')
const saving = ref(false)
const batchOpen = ref(false)
const range = ref({ from: 0, to: 0 })
const batchSnapshot = shallowRef<BatchSnapshot>({ phase: 'idle', points: [], completed: 0, cached: 0, error: null })
const optionsSchema = z.object({
  movetime: z.number().min(250).max(10_000).catch(2_000),
  multiPV: z.number().int().min(1).max(3).catch(1),
  previewRank: z.number().int().min(1).max(3).nullable().catch(null),
})
const options = useStorageRef('5dcol.engineAnalysisOptions', { movetime: 2_000, multiPV: 1, previewRank: null as number | null }, {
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
const batch = new BatchAnalysisSession(() => new KairosProvider(), value => { batchSnapshot.value = value })
const batchRunning = computed(() => batchSnapshot.value.phase === 'running')
const validRange = computed(() => Boolean(props.branch && isValidBatchRange(range.value, props.branch.actions.length, options.value.movetime)))
const currentBranchIndex = computed(() => (props.position?.actionIndex ?? 0) - (props.branch?.prefix.length ?? 0))
const curvePoints = computed(() => batchSnapshot.value.points.map(point => {
  const candidate = snapshot.value.candidates[0]
  return point.index === currentBranchIndex.value && snapshot.value.positionKey && candidate
    && (point.depth === null || candidate.depth > point.depth || !point.complete)
    ? { ...point, score: candidate.score, depth: candidate.depth, complete: snapshot.value.phase === 'complete' }
    : point
}))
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
const previewCandidate = computed(() => {
  if (options.value.previewRank === null || !props.position || props.position.pendingMoves.length > 0
    || !snapshot.value.positionKey) return null
  return snapshot.value.candidates.find(candidate => candidate.rank === options.value.previewRank)
    ?? snapshot.value.candidates[0] ?? null
})

watch(() => [props.position, props.studyId] as const, ([state, id]) => {
  if (session.setPosition(state, id, !props.following) && props.following) running.value = false
  if (state?.pendingMoves.length || props.following) batch.stop()
}, { immediate: true })
watch(() => props.following, following => {
  if (following) { session.stop(); running.value = false; batch.stop() }
})
watch(() => ({ movetime: options.value.movetime, multiPV: options.value.multiPV }), value => session.setOptions(value), { immediate: true })
watch([() => props.game, previewCandidate], ([game, candidate], [oldGame]) => {
  if (oldGame !== game) oldGame?.setAnalysisPreview(null)
  game?.setAnalysisPreview(candidate?.actions[0] ?? null)
}, { immediate: true })
watch(() => snapshot.value.positionKey, () => {
  saveError.value = ''
})
watch(() => props.branch, branch => { range.value = defaultBatchRange(branch?.actions.length ?? 0, options.value.movetime) }, { immediate: true })
watch([batchOpen, () => props.branch, () => props.studyId, () => range.value.from, () => range.value.to, () => options.value.movetime, () => options.value.multiPV], () => {
  batch.setBranch(batchOpen.value ? props.branch : null, range.value, { movetime: options.value.movetime, multiPV: options.value.multiPV })
})
watch(batchOpen, open => emit('minHeightChange', open ? 440 : 260))
onMounted(() => emit('minHeightChange', 260))
onBeforeUnmount(() => { session.dispose(); batch.dispose(); props.game?.setAnalysisPreview(null) })

function toggle() {
  batch.stop()
  running.value = ! running.value
  if (running.value) session.start()
  else session.stop()
}

function toggleBatch() {
  if (batchRunning.value) { batch.stop(); return }
  session.stop()
  running.value = false
  batch.start()
}

function selectBatchPoint(index: number) {
  const position = props.branch?.positions[index]
  if (position && !props.position?.pendingMoves.length) emit('focusPosition', position)
}

function preview(candidate: EngineCandidate) {
  options.value.previewRank = previewCandidate.value?.rank === candidate.rank ? null : candidate.rank
}

async function save(candidate: EngineCandidate, mode: 'line' | 'next') {
  if (saving.value || props.saveDisabledReason) return
  const targetGame = props.game
  const studyId = props.studyId
  const position = snapshot.value.positionKey
  saving.value = true
  try {
    const source = `Kairos ${KAIROS_BUILD.engine.slice(0, 7)}, ${t('engine.depth')} ${candidate.depth}, ${scoreText(candidate.score)}`
    if (! await targetGame?.saveAnalysisVariation(candidate.actions, position, source, mode)) {
      throw new Error(t('engine.error.stale'))
    }
    saveError.value = ''
  }
  catch (error) {
    if (props.game === targetGame && props.studyId === studyId && snapshot.value.positionKey === position) {
      saveError.value = String(error).slice(0, 300)
    }
  }
  finally { saving.value = false }
}

function scoreText(score: EngineScore | null) {
  return formatScore(score) || t('engine.noScore')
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
      <details v-if="branch" class="engine-batch" @toggle="batchOpen = ($event.target as HTMLDetailsElement).open">
        <summary>{{ t('engine.batch.title') }}</summary>
        <template v-if="batchOpen">
          <div class="engine-batch-settings">
            <label>{{ t('engine.batch.from') }} <input v-model.number="range.from" type="number" min="0" :max="branch.actions.length" step="1" /></label>
            <label>{{ t('engine.batch.to') }} <input v-model.number="range.to" type="number" min="0" :max="branch.actions.length" step="1" /></label>
            <GameButton
              shape="circle" size="tiny" :title="t(batchRunning ? 'engine.batch.stop' : 'engine.batch.start')"
              :aria-label="t(batchRunning ? 'engine.batch.stop' : 'engine.batch.start')"
              :disabled="!batchRunning && (!validRange || Boolean(position?.pendingMoves.length) || following)" @click="toggleBatch"
            ><GameIcon :name="batchRunning ? 'stop' : 'play'" /></GameButton>
          </div>
          <div class="engine-batch-budget">{{ t('engine.batch.budget', { count: Math.max(0, range.to - range.from + 1), seconds: Math.max(0, range.to - range.from + 1) * seconds }) }}</div>
          <p v-if="!validRange" class="engine-error">{{ t('engine.batch.limit', { count: MAX_BATCH_POSITIONS, seconds: MAX_BATCH_SEARCH_MS / 1000 }) }}</p>
          <div class="engine-batch-status" aria-live="polite">
            {{ t(`engine.batch.phase.${batchSnapshot.phase}`, { done: batchSnapshot.completed, total: batchSnapshot.points.length }) }}
            <span v-if="batchSnapshot.cached"> · {{ t('engine.batch.cached', { count: batchSnapshot.cached }) }}</span>
          </div>
          <p v-if="batchSnapshot.error" class="engine-error" role="alert">{{ t(`engine.error.${batchSnapshot.error}`) }}</p>
          <EngineEvaluationCurve
            :points="curvePoints" :current="currentBranchIndex" :disabled="Boolean(position?.pendingMoves.length)"
            @select="selectBatchPoint"
          />
        </template>
      </details>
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
            shape="pill" size="tiny" :title="t('engine.preview')" :aria-label="t('engine.preview')"
            :pressed="previewCandidate?.rank === candidate.rank" :disabled="!snapshot.positionKey"
            @click="preview(candidate)"
          ><GameIcon name="eye" /></GameButton>
          <GameButton
            shape="circle" size="tiny" :title="saveDisabledReason || t('engine.save')" :aria-label="t('engine.save')"
            :disabled="!snapshot.positionKey || saving || Boolean(saveDisabledReason)"
            @click="save(candidate, 'line')"
          ><GameIcon name="branch" /></GameButton>
          <GameButton
            shape="circle" size="tiny" :title="saveDisabledReason || t('engine.insertNext')" :aria-label="t('engine.insertNext')"
            :disabled="!snapshot.positionKey || saving || Boolean(saveDisabledReason)"
            @click="save(candidate, 'next')"
          ><GameIcon name="jump" /></GameButton>
        </div>
        <div class="engine-moves">{{ candidate.notation[0] }}</div>
        <details v-if="candidate.notation.length > 1" class="engine-pv">
          <summary>{{ t(candidate.truncated ? 'engine.continuationLimited' : 'engine.continuation', { count: candidate.notation.length }) }}</summary>
          <ol><li v-for="(action, index) in candidate.notation.slice(1)" :key="index">{{ action }}</li></ol>
        </details>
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
.engine-settings input, .engine-settings select, .engine-batch-settings input { box-sizing: border-box; min-width: 48px; max-width: 72px; height: 28px; border: 1px solid var(--button-border-color); border-radius: 4px; padding: 2px 4px; background: var(--button-fill-color); color: inherit; font: inherit; }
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
.engine-batch { border-top: 1px solid var(--button-border-color); padding: 8px 0 0; font-size: 14px; }
.engine-batch > summary { cursor: pointer; }
.engine-batch-settings { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.engine-batch-settings label { display: flex; align-items: center; gap: 6px; }
.engine-batch-settings > button { margin-left: auto; }
.engine-batch-budget, .engine-batch-status { margin-top: 8px; line-height: 1.4; overflow-wrap: anywhere; }
.engine-batch-budget { opacity: 0.7; }
</style>
