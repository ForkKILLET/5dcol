<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { z } from 'zod'
import { Player, type GameState } from '@5dcol/core'
import type { StudyPosition } from '@5dcol/shared/protocol'
import { AnalysisSession } from '@/analysis/session'
import { BatchAnalysisSession, defaultBatchRange, isValidBatchRange, MAX_BATCH_POSITIONS, MAX_BATCH_SEARCH_MS, type BatchSnapshot } from '@/analysis/batch'
import type { AnalysisBranch } from '@/analysis/branch'
import type { AnalysisPreviewRequest, AnalysisSaveRequest } from '@/analysis/preview'
import type { DraftCompletion } from '@/analysis/draft'
import { scoreText as formatScore } from '@/analysis/score'
import { KairosProvider } from '@/analysis/kairos/provider'
import { KAIROS_BUILD } from '@/analysis/kairos/build'
import type { AnalysisSnapshot, EngineCandidate, EngineOptions, EngineScore, OpeningInfo } from '@/analysis/types'
import { useStorageRef } from '@/composables/storage'
import GameButton from './GameButton.vue'
import GameIcon from './GameIcon.vue'
import GamePanel from './GamePanel.vue'
import EngineEvaluationCurve from './EngineEvaluationCurve.vue'

const props = withDefaults(defineProps<{
  position: GameState | null
  studyId: string
  branch?: AnalysisBranch | null
  batchRequest?: { id: number, branch: AnalysisBranch } | null
  previewExitId?: number
  saveAnalysis: (request: AnalysisSaveRequest) => boolean | Promise<boolean>
  completeDraft: (request: DraftCompletion) => boolean
  canCompleteDraft: boolean
  saveDisabledReason?: string
  following?: boolean
}>(), { saveDisabledReason: '', following: false, branch: null, batchRequest: null })
const emit = defineEmits<{
  minHeightChange: [height: number]
  focusPosition: [position: StudyPosition]
  locateRecord: []
  preview: [request: AnalysisPreviewRequest | null]
}>()
const { t } = useI18n()
const snapshot = shallowRef<AnalysisSnapshot>({ phase: 'idle', positionKey: '', candidates: [], progress: {}, error: null })
const running = ref(false)
const draft = computed(() => props.position?.pendingMoves.length ? props.position.pendingMoves : undefined)
const draftBusy = computed(() => Boolean(draft.value) && ['loading', 'searching'].includes(snapshot.value.phase))
const showDraft = computed(() => draft.value && props.canCompleteDraft && !props.following)
const settingsOpen = ref(false)
const saveError = ref('')
const saving = ref(false)
const batchOpen = ref(false)
const range = ref({ from: 0, to: 0 })
const batchTarget = shallowRef<AnalysisBranch | null>(null)
const batchSnapshot = shallowRef<BatchSnapshot>({ phase: 'idle', points: [], completed: 0, cached: 0, error: null })
const expandedRanks = ref(new Set<number>())
type BookMove = OpeningInfo['moves'][number]
const browsing = shallowRef<{ candidate: EngineCandidate, offset: number } | { bookMove: BookMove, offset: number } | null>(null)
const opening = computed(() => snapshot.value.progress.opening)
const viewedLine = computed(() => browsing.value && 'candidate' in browsing.value ? browsing.value.candidate : null)
const viewedBookMove = computed(() => browsing.value && 'bookMove' in browsing.value ? browsing.value.bookMove : null)
const optionsSchema = z.object({
  movetime: z.number().min(250).max(10_000).catch(2_000),
  mode: z.enum(['depth', 'time']).catch('depth'),
  depth: z.number().int().min(1).max(64).catch(10),
  multiPV: z.number().int().min(1).max(3).catch(1),
  previewRank: z.number().int().min(1).max(3).nullable().catch(null),
})
const options = useStorageRef('5dcol.engineAnalysisOptions', { movetime: 2_000, mode: 'depth' as 'depth' | 'time', depth: 10, multiPV: 1, previewRank: null as number | null }, {
  deep: true, parse: raw => optionsSchema.parse(JSON.parse(raw)),
})
const seconds = computed({
  get: () => options.value.movetime / 1_000,
  set: value => { options.value.movetime = Math.min(10_000, Math.max(250, Number(value) * 1_000 || 2_000)) },
})
const searchOptions = computed<EngineOptions>(() => ({
  movetime: options.value.movetime, multiPV: options.value.multiPV,
  ...(options.value.mode === 'depth' ? { limit: { type: 'depth', depth: options.value.depth } } : {}),
}))
const session = new AnalysisSession(() => new KairosProvider(), value => {
  snapshot.value = value
  if (value.phase === 'error') running.value = false
})
const batch = new BatchAnalysisSession(() => new KairosProvider(), value => { batchSnapshot.value = value })
const branch = computed(() => batchTarget.value ?? props.branch)
const batchRunning = computed(() => batchSnapshot.value.phase === 'running')
const validRange = computed(() => Boolean(branch.value && isValidBatchRange(range.value, branch.value.actions.length, options.value.movetime)))
const currentBranchIndex = computed(() => (props.position?.actionIndex ?? 0) - (branch.value?.prefix.length ?? 0))
const curvePoints = computed(() => batchSnapshot.value.points.map(point => {
  const candidate = snapshot.value.candidates[0]
  return !draft.value && branch.value?.id === props.branch?.id && point.index === currentBranchIndex.value && snapshot.value.positionKey && candidate
    && (point.depth === null || candidate.depth > point.depth || !point.complete)
    ? { ...point, score: candidate.score, depth: candidate.depth, complete: snapshot.value.phase === 'complete' }
    : point
}))
const sourceUrl = new URL(`${import.meta.env.BASE_URL}assets/engines/kairos/README.txt`, window.location.href).href
const mainScore = computed(() => snapshot.value.candidates[0]?.score ?? null)
const progressText = computed(() => {
  const stats = snapshot.value.progress
  return [
    stats.depth === undefined ? '' : `${t('engine.depth')} ${stats.depth}${options.value.mode === 'depth' ? `/${options.value.depth}` : ''}`,
    stats.nps === undefined ? '' : `${new Intl.NumberFormat(undefined, { notation: 'compact' }).format(stats.nps)} n/s`,
  ].filter(Boolean).join(' · ')
})
const previewCandidate = computed(() => {
  if (!props.position || !snapshot.value.positionKey || (draft.value && !showDraft.value)) return null
  if (browsing.value) return viewedLine.value
  if (options.value.previewRank === null) return null
  return snapshot.value.candidates.find(candidate => candidate.rank === options.value.previewRank)
    ?? snapshot.value.candidates[0] ?? null
})
const displayedCandidates = computed(() => snapshot.value.candidates.map(candidate => (
  viewedLine.value?.rank === candidate.rank ? viewedLine.value : candidate
)))

watch(() => [props.position, props.studyId] as const, ([state, id]) => {
  if (session.setPosition(state, id, !props.following)) {
    browsing.value = null
    if (props.following) running.value = false
  }
  if (state?.pendingMoves.length || props.following) batch.stop()
}, { immediate: true })
watch(() => props.following, following => {
  if (following) { session.stop(); running.value = false; batch.stop() }
})
watch(searchOptions, value => {
  if (viewedBookMove.value || (viewedLine.value && viewedLine.value.rank > value.multiPV)) browsing.value = null
  session.setOptions(value)
}, { immediate: true, flush: 'sync' })
watch([previewCandidate, viewedBookMove, () => browsing.value?.offset ?? 0, () => snapshot.value.positionKey], ([candidate, bookMove, offset, position]) => {
  const actions = bookMove ? [bookMove.action] : candidate?.actions
  emit('preview', actions && position ? { position, actions, offset, draft: draft.value } : null)
}, { immediate: true })
watch(() => snapshot.value.positionKey, () => { saveError.value = '' })
watch(() => props.batchRequest, request => {
  if (!request) { batchTarget.value = null; return }
  batchTarget.value = request.branch
  batchOpen.value = true
}, { immediate: true })
watch(() => props.studyId, () => { batchTarget.value = null; browsing.value = null })
watch(() => props.previewExitId, exitPreview)
watch(() => props.branch, active => {
  if (active?.id === batchTarget.value?.id) batchTarget.value = active
})
watch(branch, value => { range.value = defaultBatchRange(value?.actions.length ?? 0, options.value.movetime) }, { immediate: true })
watch([batchOpen, branch, () => range.value.from, () => range.value.to, () => options.value.movetime, () => options.value.multiPV], () => {
  batch.setBranch(batchOpen.value ? branch.value : null, range.value, { movetime: options.value.movetime, multiPV: options.value.multiPV })
}, { immediate: true })
watch([batchOpen, settingsOpen], () => emit('minHeightChange', batchOpen.value ? 440 : settingsOpen.value ? 360 : 240))
onMounted(() => emit('minHeightChange', 240))
onBeforeUnmount(() => { session.dispose(); batch.dispose(); emit('preview', null) })

function toggle() {
  batch.stop()
  running.value = !running.value
  if (running.value) session.start()
  else session.stop()
}

function searchDraft() {
  if (!showDraft.value) return
  batch.stop()
  settingsOpen.value = false
  saveError.value = ''
  session.analyseDraft()
}

function complete(candidate: EngineCandidate) {
  if (!draft.value || !showDraft.value) return
  if (!props.completeDraft({ position: snapshot.value.positionKey, draft: draft.value, action: candidate.actions[0] })) {
    saveError.value = t('engine.error.stale')
    return
  }
  browsing.value = null
  saveError.value = ''
}

function deepen() {
  batch.stop()
  options.value.depth = Math.min(64, Math.max(options.value.depth, snapshot.value.progress.depth ?? 0) + 2)
  options.value.mode = 'depth'
  if (draft.value) { searchDraft(); return }
  running.value = true
  session.start()
}

function toggleBatch() {
  if (batchRunning.value) { batch.stop(); return }
  session.stop()
  running.value = false
  batch.start()
}

function selectBatchPoint(index: number) {
  const position = branch.value?.positions[index]
  if (position && !props.position?.pendingMoves.length) emit('focusPosition', position)
}

function preview(candidate: EngineCandidate) {
  const wasPreviewing = previewCandidate.value?.rank === candidate.rank
  browsing.value = null
  options.value.previewRank = wasPreviewing ? null : candidate.rank
}

function browse(candidate: EngineCandidate, offset: number) { browsing.value = { candidate, offset } }
function exitPreview() {
  if (!browsing.value) options.value.previewRank = null
  browsing.value = null
}
function stepPreview(direction: number) {
  if (!browsing.value) return
  browsing.value = { ...browsing.value, offset: Math.min(viewedLine.value?.actions.length ?? 1, Math.max(0, browsing.value.offset + direction)) }
}
function toggleExpanded(rank: number) {
  const ranks = new Set(expandedRanks.value)
  if (ranks.has(rank)) ranks.delete(rank)
  else ranks.add(rank)
  expandedRanks.value = ranks
}

async function save(candidate: EngineCandidate, mode: 'line' | 'next') {
  if (saving.value || props.saveDisabledReason) return
  const studyId = props.studyId
  const position = snapshot.value.positionKey
  saving.value = true
  try {
    const source = `Kairos ${KAIROS_BUILD.engine.slice(0, 7)}, ${t('engine.depth')} ${candidate.depth}, ${scoreText(candidate.score)}`
    if (!await props.saveAnalysis({ actions: candidate.actions, position, source, mode })) throw new Error(t('engine.error.stale'))
    saveError.value = ''
  }
  catch (error) {
    if (props.studyId === studyId && snapshot.value.positionKey === position) saveError.value = String(error).slice(0, 300)
  }
  finally { saving.value = false }
}

function scoreText(score: EngineScore | null) { return formatScore(score) || t('engine.noScore') }
</script>

<template>
  <GamePanel class="engine-panel" @keydown.stop @keydown.esc="exitPreview">
    <div class="engine-toolbar">
      <GameButton v-if="showDraft" shape="pill" size="tiny" class="engine-run"
        :title="t(draftBusy ? 'engine.stop' : 'engine.start')" :aria-label="t(draftBusy ? 'engine.stop' : 'engine.start')"
        @click="draftBusy ? session.cancelDraft() : searchDraft()"
      ><GameIcon :name="draftBusy ? 'stop' : 'play'" /></GameButton>
      <GameButton v-else shape="pill" size="tiny" class="engine-run" :pressed="running"
        :title="t(running ? 'engine.stop' : 'engine.start')" :aria-label="t(running ? 'engine.stop' : 'engine.start')"
        :disabled="!position || (!running && position.pendingMoves.length > 0)" @click="toggle"
      ><GameIcon :name="running ? 'stop' : 'play'" /></GameButton>
      <strong class="engine-main-score" :title="`${mainScore ? scoreText(mainScore) + ': ' : ''}${t(mainScore?.kind === 'mate' ? 'engine.mateHint' : 'engine.scoreHint')}`">{{ mainScore ? scoreText(mainScore) : '-' }}</strong>
      <div class="engine-identity">
        <a class="engine-name" :href="sourceUrl" target="_blank" rel="noopener" :title="t('engine.license')">Kairos</a>
        <span class="engine-build">{{ KAIROS_BUILD.engine.slice(0, 7) }}</span>
      </div>
      <GameButton shape="circle" size="tiny" :title="t('engine.deeper')" :aria-label="t('engine.deeper')"
        :disabled="!position || (draft && !showDraft) || (options.mode === 'depth' && options.depth >= 64)" @click="deepen"
      ><GameIcon name="plus" /></GameButton>
      <GameButton shape="circle" size="tiny" :title="t('engine.settings')" :aria-label="t('engine.settings')"
        :aria-expanded="settingsOpen" @click="settingsOpen = !settingsOpen"
      ><GameIcon name="ellipsis" /></GameButton>
      <div class="engine-stats" :title="progressText">
        <span v-if="showDraft" class="engine-draft-label">{{ t('engine.remaining') }}</span>
        {{ progressText || (draft ? t('engine.pending', { count: draft.length }) : t('engine.linesCount', { count: options.multiPV })) }}
      </div>
    </div>
    <div class="engine-context">
      <button type="button" class="engine-position" :disabled="!position" :title="t('engine.locate')" @click="emit('locateRecord')">
        <GameIcon name="record" />{{ t('engine.position', { index: position?.actionIndex ?? 0 }) }}
      </button>
      <span class="engine-status" role="status">{{ showDraft && snapshot.phase === 'paused' ? t('engine.ready') : t(`engine.phase.${snapshot.phase}`) }}</span>
    </div>
    <div class="engine-results">
      <GameButton v-if="showDraft && !draftBusy && !snapshot.candidates.length" size="small" class="engine-find"
        @click="searchDraft"><GameIcon name="engine" />{{ t('engine.findMoves') }}</GameButton>
      <div v-if="settingsOpen" class="engine-settings">
        <label>{{ t('engine.limit') }} <select v-model="options.mode" class="engine-search-mode"><option value="depth">{{ t('engine.depth') }}</option><option value="time">{{ t('engine.time') }}</option></select></label>
        <label v-if="options.mode === 'depth'">{{ t('engine.depth') }} <input v-model.number="options.depth" type="number" min="1" max="64" step="1" /></label>
        <label v-else>{{ t('engine.time') }} <span><input v-model="seconds" type="number" min="0.25" max="10" step="0.25" /> s</span></label>
        <label>{{ t('engine.lines') }} <select v-model.number="options.multiPV" class="engine-lines-select"><option v-for="count in 3" :key="count" :value="count">{{ count }}</option></select></label>
      </div>
      <div v-if="browsing" class="engine-preview-bar" role="group" :aria-label="t('engine.previewLine')">
        <GameButton shape="circle" size="tiny" :disabled="browsing.offset === 0" :title="t('engine.previousPreview')" :aria-label="t('engine.previousPreview')" @click="stepPreview(-1)"><GameIcon name="chevron-left" /></GameButton>
        <span>{{ t('engine.previewStep', { index: browsing.offset, total: viewedLine?.actions.length ?? 1 }) }}</span>
        <GameButton shape="circle" size="tiny" :disabled="browsing.offset === (viewedLine?.actions.length ?? 1)" :title="t('engine.nextPreview')" :aria-label="t('engine.nextPreview')" @click="stepPreview(1)"><GameIcon name="chevron-right" /></GameButton>
        <GameButton shape="circle" size="tiny" :title="t('engine.exitPreview')" :aria-label="t('engine.exitPreview')" @click="exitPreview"><GameIcon name="x" /></GameButton>
      </div>
      <div v-if="snapshot.error" class="engine-error" role="alert">
        {{ t(`engine.error.${snapshot.error.code}`) }}
        <details><summary>{{ t('engine.details') }}</summary><p>{{ snapshot.error.message }}</p></details>
      </div>
      <article v-for="candidate in displayedCandidates" :key="candidate.rank" class="engine-candidate">
        <div class="engine-line">
          <strong class="engine-score" :title="t(candidate.score?.kind === 'mate' ? 'engine.mateHint' : 'engine.scoreHint')">{{ scoreText(candidate.score) }}</strong>
          <div class="engine-moves" @keydown.left.prevent="stepPreview(-1)" @keydown.right.prevent="stepPreview(1)">
            <button v-for="(action, index) in candidate.notation.slice(0, expandedRanks.has(candidate.rank) ? undefined : 3)" :key="index"
              type="button" class="engine-pv-action" :class="[
                ((position?.player ?? Player.W) + index) % 2 === Player.W ? 'engine-pv-action--white' : 'engine-pv-action--black',
                { 'engine-pv-action--current': viewedLine === candidate && browsing?.offset === index + 1 },
              ]"
              :title="t('engine.previewAt', { index: index + 1 })" :disabled="!snapshot.positionKey"
              @click="browse(candidate, index + 1)"
            >{{ action }}</button>
          </div>
          <button v-if="candidate.notation.length > 1" type="button" class="engine-pv" :aria-expanded="expandedRanks.has(candidate.rank)"
            :title="t(candidate.truncated ? 'engine.continuationLimited' : 'engine.continuation', { count: candidate.notation.length })"
            :aria-label="t('engine.expandLine')" @click="toggleExpanded(candidate.rank)"
          ><GameIcon :name="expandedRanks.has(candidate.rank) ? 'chevron-up' : 'chevron-down'" /></button>
        </div>
        <div class="engine-candidate-tools">
          <span class="engine-candidate-depth">{{ t('engine.depth') }} {{ candidate.depth }}</span>
          <GameButton shape="pill" size="tiny" :title="t('engine.preview')" :aria-label="t('engine.preview')"
            :pressed="previewCandidate?.rank === candidate.rank" :disabled="!snapshot.positionKey" @click="preview(candidate)"
          ><GameIcon name="eye" /></GameButton>
          <GameButton v-if="draft" size="tiny" class="engine-apply" :disabled="!showDraft" @click="complete(candidate)">
            <GameIcon name="plus" />{{ t('engine.addMoves') }}
          </GameButton>
          <GameButton v-if="!draft" shape="circle" size="tiny" :title="saveDisabledReason || t('engine.save')" :aria-label="t('engine.save')"
            :disabled="!snapshot.positionKey || saving || Boolean(saveDisabledReason)" @click="save(candidate, 'line')"
          ><GameIcon name="branch" /></GameButton>
          <GameButton v-if="!draft" shape="circle" size="tiny" :title="saveDisabledReason || t('engine.insertNext')" :aria-label="t('engine.insertNext')"
            :disabled="!snapshot.positionKey || saving || Boolean(saveDisabledReason)" @click="save(candidate, 'next')"
          ><GameIcon name="jump" /></GameButton>
        </div>
      </article>
      <p v-if="snapshot.phase === 'complete' && !snapshot.candidates.length">{{ t(draft ? 'engine.noCompletion' : 'engine.noResult') }}</p>
      <p v-if="saveError" class="engine-error" role="alert">{{ saveError }}</p>
      <details v-if="!draft && opening !== undefined" class="engine-book">
        <summary>{{ t('engine.book') }}<span v-if="opening?.name"> · {{ opening.name }}</span></summary>
        <p v-if="!opening" class="engine-error">{{ t('engine.bookError') }}</p>
        <p v-else-if="!opening.moves.length">{{ t(opening.name ? 'engine.noBookMoves' : 'engine.outOfBook') }}</p>
        <template v-else>
          <div class="engine-book-heading">{{ t('engine.bookWeight') }}</div>
          <button v-for="move in opening.moves" :key="move.notation" type="button" class="engine-book-move"
            :aria-pressed="viewedBookMove === move && browsing?.offset === 1" :title="t('engine.preview')"
            @click="viewedBookMove === move && browsing?.offset === 1 ? exitPreview() : browsing = { bookMove: move, offset: 1 }">
            <span class="engine-pv-action" :class="position?.player === Player.W ? 'engine-pv-action--white' : 'engine-pv-action--black'">{{ move.notation }}</span>
            <span class="engine-book-bar"><span :style="{ width: (100 * move.weight / opening.moves[0].weight) + '%' }" /></span>
            <span>{{ move.weight }}</span>
          </button>
        </template>
      </details>
      <details v-if="branch" v-show="!showDraft" class="engine-batch" :open="batchOpen" @toggle="batchOpen = ($event.target as HTMLDetailsElement).open">
        <summary>{{ t('engine.batch.title') }}</summary>
        <template v-if="batchOpen">
          <div class="engine-batch-settings">
            <label>{{ t('engine.batch.from') }} <input v-model.number="range.from" type="number" min="0" :max="branch.actions.length" step="1" /></label>
            <label>{{ t('engine.batch.to') }} <input v-model.number="range.to" type="number" min="0" :max="branch.actions.length" step="1" /></label>
            <label>{{ t('engine.batch.time') }} <span><input v-model="seconds" type="number" min="0.25" max="10" step="0.25" /> s</span></label>
            <GameButton shape="circle" size="tiny" :title="t(batchRunning ? 'engine.batch.stop' : 'engine.batch.start')" :aria-label="t(batchRunning ? 'engine.batch.stop' : 'engine.batch.start')"
              :disabled="!batchRunning && (!validRange || Boolean(position?.pendingMoves.length) || following)" @click="toggleBatch"
            ><GameIcon :name="batchRunning ? 'stop' : 'play'" /></GameButton>
          </div>
          <div class="engine-batch-budget">{{ t('engine.batch.budget', { count: Math.max(0, range.to - range.from + 1), seconds: Math.max(0, range.to - range.from + 1) * seconds }) }}</div>
          <p v-if="!validRange" class="engine-error">{{ t('engine.batch.limit', { count: MAX_BATCH_POSITIONS, seconds: MAX_BATCH_SEARCH_MS / 1000 }) }}</p>
          <div class="engine-batch-status" aria-live="polite">{{ t(`engine.batch.phase.${batchSnapshot.phase}`, { done: batchSnapshot.completed, total: batchSnapshot.points.length }) }}<span v-if="batchSnapshot.cached"> · {{ t('engine.batch.cached', { count: batchSnapshot.cached }) }}</span></div>
          <p v-if="batchSnapshot.error" class="engine-error" role="alert">{{ t(`engine.error.${batchSnapshot.error}`) }}</p>
          <EngineEvaluationCurve :points="curvePoints" :current="branch.id === props.branch?.id ? currentBranchIndex : -1"
            :disabled="Boolean(position?.pendingMoves.length)" @select="selectBatchPoint" />
        </template>
      </details>
    </div>
  </GamePanel>
</template>

<style scoped>
.engine-panel { flex: 1 1 auto; min-width: 0; min-height: 0; gap: 8px; padding: 10px; font-size: 16px; }
.engine-toolbar, .engine-context, .engine-candidate-tools, .engine-preview-bar { display: flex; align-items: center; gap: 6px; min-width: 0; }
.engine-toolbar { display: grid; grid-template-columns: auto 80px minmax(0, 1fr) auto auto; row-gap: 4px; }
.engine-main-score { min-width: 0; font-size: 20px; font-weight: 400; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.engine-identity { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.engine-name { color: inherit; font-size: 17px; text-underline-offset: 3px; }
.engine-build { margin-left: 6px; opacity: 0.6; font-size: 12px; }
.engine-stats, .engine-candidate-depth, .engine-status { font-size: 13px; opacity: 0.7; overflow-wrap: anywhere; }
.engine-stats { grid-column: 1 / -1; min-width: 0; height: 18px; line-height: 18px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.engine-context { justify-content: space-between; flex-wrap: wrap; font-size: 13px; }
.engine-draft-label { padding-right: 6px; margin-right: 4px; border-right: 1px solid currentColor; }
.engine-find { margin: 6px 0 12px; width: 100%; }
.engine-candidate-tools { flex-wrap: wrap; }
.engine-position, .engine-pv, .engine-pv-action { border: 0; padding: 2px; background: none; color: inherit; font: inherit; cursor: pointer; border-radius: 3px; }
.engine-position { display: inline-flex; align-items: center; gap: 4px; }
.engine-position .game-icon, .engine-pv .game-icon { width: 16px; height: 16px; }
.engine-position:hover, .engine-pv:hover { background: var(--button-border-color); }
.engine-position:focus-visible, .engine-pv:focus-visible, .engine-pv-action:focus-visible { outline: 2px solid var(--button-border-color); outline-offset: 1px; }
.engine-pv-action:not(:disabled):hover, .engine-pv-action:focus-visible { outline: 1px solid currentColor; outline-offset: 1px; }
.engine-pv-action--current { box-shadow: inset 0 -2px currentColor; }
.engine-results { flex: 1 1 auto; min-height: 0; overflow: auto; padding-right: var(--scrollbar-content-gap); padding-bottom: var(--scrollbar-content-bottom-gap); }
.engine-settings { display: grid; gap: 8px; padding: 10px 0; border-top: 1px solid var(--button-border-color); font-size: 14px; }
.engine-settings label { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.engine-settings input, .engine-settings select, .engine-batch-settings input { box-sizing: border-box; min-width: 48px; max-width: 100%; width: 70px; height: 28px; border: 1px solid var(--button-border-color); border-radius: 4px; padding: 2px 4px; background: var(--button-fill-color); color: inherit; font: inherit; }
.engine-settings .engine-search-mode { width: 110px; }
.engine-candidate { padding: 8px 0; border-top: 1px solid var(--button-border-color); }
.engine-line { display: flex; align-items: flex-start; gap: 6px; min-width: 0; }
.engine-score { flex: 0 0 56px; font-size: 16px; font-weight: 400; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; padding-top: 2px; }
.engine-moves { flex: 1; min-width: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; font-family: var(--latin-serif-font); line-height: 1.35; }
.engine-pv-action { box-sizing: border-box; padding: 2px var(--button-content-gap); border-radius: 8px; text-align: left; overflow-wrap: anywhere; max-width: 100%; }
.engine-pv-action--white { background: var(--record-white-bg); color: var(--record-white-text); }
.engine-pv-action--black { background: var(--record-black-bg); color: var(--record-black-text); }
.engine-pv { flex: 0 0 20px; width: 20px; height: 24px; padding: 0; }
.engine-candidate-tools { margin-top: 4px; }
.engine-candidate-depth { margin-right: auto; }
.engine-preview-bar { flex-wrap: wrap; padding: 8px 0; font-size: 13px; }
.engine-preview-bar span { flex: 1; text-align: center; }
.engine-error { color: var(--button-danger-border-color, var(--button-text-color)); overflow-wrap: anywhere; font-size: 14px; }
.engine-error p { margin: 8px 0; }
.engine-book, .engine-batch { border-top: 1px solid var(--button-border-color); padding: 8px 0 0; font-size: 14px; }
.engine-book { margin-bottom: 8px; overflow-wrap: anywhere; }
.engine-book > summary, .engine-batch > summary, .engine-error summary { cursor: pointer; }
.engine-book-heading { text-align: right; margin: 4px; opacity: 0.75; font-size: 13px; }
.engine-book-move { display: grid; grid-template-columns: minmax(0, 1fr) 32% 3ch; align-items: center; gap: 8px; width: 100%; background: none; color: inherit; border: 0; padding: 4px; font: inherit; font-variant-numeric: tabular-nums; text-align: right; cursor: pointer; border-radius: 4px; }
.engine-book-move:hover, .engine-book-move[aria-pressed=true] { background: var(--button-border-color); }
.engine-book-move .engine-pv-action { justify-self: start; font-size: 16px; }
.engine-book-bar { height: 5px; background: var(--button-border-color); }
.engine-book-bar span { display: block; height: 100%; background: currentColor; opacity: 0.65; }
.engine-batch-settings { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.engine-batch-settings label { display: flex; align-items: center; gap: 6px; }
.engine-batch-settings > button { margin-left: auto; }
.engine-batch-budget, .engine-batch-status { margin-top: 8px; line-height: 1.4; overflow-wrap: anywhere; }
.engine-batch-budget { opacity: 0.7; }

@container (max-width: 300px) {
  .engine-build { display: none; }
}
</style>
