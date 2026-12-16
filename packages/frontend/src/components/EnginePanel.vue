<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import GameSummary from './GameSummary.vue'
import { z } from 'zod'
import { Player, type GameState } from '@5dcol/core'
import type { StudyPosition } from '@5dcol/shared/protocol'
import { AnalysisSession } from '@/analysis/session'
import { BatchAnalysisSession, defaultBatchRange, isValidBatchRange, MAX_BATCH_POSITIONS, MAX_BATCH_SEARCH_MS, type BatchSnapshot } from '@/analysis/batch'
import type { AnalysisBranch } from '@/analysis/branch'
import { candidateId, changedLine, reconcileCandidates, type CandidateRow } from '@/analysis/candidates'
import { previewColors, type AnalysisPreviewRequest, type AnalysisSaveRequest } from '@/analysis/preview'
import type { DraftCompletion } from '@/analysis/draft'
import { scoreText as formatScore } from '@/analysis/score'
import { KairosProvider } from '@/analysis/kairos/provider'
import { KAIROS_BUILD } from '@/analysis/kairos/build'
import type { AnalysisSnapshot, EngineCandidate, EngineOptions, EngineScore, OpeningInfo } from '@/analysis/types'
import { useStorageRef } from '@/composables/storage'
import GameButton from './GameButton.vue'
import GameIcon from './GameIcon.vue'
import GameToggle from './GameToggle.vue'
import GameTextInput from './GameTextInput.vue'
import GamePanel from './GamePanel.vue'
import EngineEvaluationCurve from './EngineEvaluationCurve.vue'

const props = withDefaults(defineProps<{
  position: GameState | null
  studyId: string
  branch?: AnalysisBranch | null
  batchRequest?: { id: number, branch: AnalysisBranch } | null
  previewExitId?: number
  navigation?: { direction: number, candidate: boolean }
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
type BookMove = OpeningInfo['moves'][number]
type BrowseTarget = ({ candidate: EngineCandidate } | { bookMove: BookMove }) & {
  offset: number, color?: number, focus?: AnalysisPreviewRequest['focus']
}
const browsing = shallowRef<BrowseTarget | null>(null)
const opening = computed(() => snapshot.value.progress.opening)
const viewedLine = computed(() => browsing.value && 'candidate' in browsing.value ? browsing.value.candidate : null)
const viewedBookMove = computed(() => browsing.value && 'bookMove' in browsing.value ? browsing.value.bookMove : null)
const optionsSchema = z.object({
  movetime: z.number().min(250).max(10_000).catch(2_000),
  mode: z.enum(['depth', 'time']).catch('depth'),
  depth: z.number().int().min(1).max(64).catch(10),
  multiPV: z.number().int().min(1).max(3).catch(1),
  expand: z.boolean().catch(false),
  arrows: z.array(z.number().int().min(1).max(3)).catch([1, 2, 3]),
})
const options = useStorageRef('5dcol.engineAnalysisOptions', optionsSchema.parse({}), {
  deep: true, parse: raw => {
    const old = JSON.parse(raw)
    if (old && typeof old === 'object' && 'previewRank' in old && !old.arrows) old.arrows = old.previewRank ? [old.previewRank] : []
    return optionsSchema.parse(old)
  },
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
const rows = shallowRef<CandidateRow[]>([])
const expanded = ref(new Set<string>())
const collapsed = ref(new Set<string>())
const retainedArrows = ref(new Set<string>())
const hovered = ref('')
const results = ref<HTMLElement>()
const viewedId = computed(() => viewedLine.value ? candidateId(viewedLine.value) : '')
const pinned = computed(() => new Set([...expanded.value, viewedId.value]))
watch([() => snapshot.value.candidates, pinned], ([incoming, keep]) => {
  rows.value = reconcileCandidates(rows.value, incoming, keep)
  if (!rows.value.some(row => row.id === hovered.value)) hovered.value = ''
}, { immediate: true })
const displayedRows = computed(() => rows.value.map(row => {
  const frozen = row.id === viewedId.value ? viewedLine.value : null
  return {
    ...row,
    candidate: frozen ?? row.candidate,
    update: frozen && changedLine(frozen, row.candidate) ? row.candidate : null,
    open: expanded.value.has(row.id) || (options.value.expand && !collapsed.value.has(row.id)),
  }
}))
const previewRanks = computed(() => Array.from({ length: options.value.multiPV }, (_, i) => i + 1))
const allEnabled = computed(() => previewRanks.value.every(rank => options.value.arrows.includes(rank)))
const anyEnabled = computed(() => previewRanks.value.some(rank => options.value.arrows.includes(rank)))
function arrowEnabled(row: CandidateRow) {
  return row.retained ? retainedArrows.value.has(row.id) : options.value.arrows.includes(row.candidate.rank)
}
function toggleAll() {
  options.value.arrows = allEnabled.value ? [] : previewRanks.value
  retainedArrows.value.clear()
}
function toggleArrow(row: CandidateRow) {
  if (row.retained) {
    if (arrowEnabled(row)) retainedArrows.value.delete(row.id)
    else retainedArrows.value.add(row.id)
  } else {
    const rank = row.candidate.rank
    options.value.arrows = arrowEnabled(row) ? options.value.arrows.filter(r => r !== rank) : [...options.value.arrows, rank]
  }
}
// Live depth/score updates must not reapply the frozen line or reset its camera.
const previewPosition = computed(() => snapshot.value.positionKey)
const previewRequest = computed<AnalysisPreviewRequest | null>(() => {
  const position = previewPosition.value
  if (!props.position || !position || (draft.value && !showDraft.value)) return null
  if (browsing.value) {
    const { offset } = browsing.value
    const actions = 'candidate' in browsing.value ? browsing.value.candidate.actions : [browsing.value.bookMove.action]
    return { position, draft: draft.value, actions, offset, browsing: true, focus: browsing.value.focus, color: browsing.value.color }
  }
  const comparison = rows.value.filter(row => arrowEnabled(row) || row.id === hovered.value)
    .map(row => ({
      action: row.candidate.actions[0], color: row.color,
      opacity: hovered.value ? row.id === hovered.value ? 0.98 : 0.3 : 0.76,
    })).sort((a, b) => a.opacity - b.opacity)
  if (!comparison.length) return null
  return { position, draft: draft.value, actions: [comparison[0].action], offset: 0, comparison }
})
watch(previewRequest, value => emit('preview', value), { immediate: true })
watch(settingsOpen, async open => {
  if (open) { await nextTick(); results.value?.scrollTo({ top: 0 }) }
})
watch(() => options.value.expand, () => { expanded.value.clear(); collapsed.value.clear() })

watch(() => [props.position, props.studyId] as const, ([state, id]) => {
  if (session.setPosition(state, id, !props.following)) {
    browsing.value = null
    rows.value = []
    expanded.value.clear()
    collapsed.value.clear()
    retainedArrows.value.clear()
    hovered.value = ''
    if (props.following) running.value = false
  }
  if (state?.pendingMoves.length || props.following) batch.stop()
}, { immediate: true })
watch(() => props.following, following => {
  if (following) { session.stop(); running.value = false; batch.stop() }
})
watch(searchOptions, value => {
  if (viewedBookMove.value) browsing.value = null
  session.setOptions(value)
}, { immediate: true, flush: 'sync' })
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
onMounted(() => emit('minHeightChange', 158))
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

function browse(candidate: EngineCandidate, offset: number, focus?: AnalysisPreviewRequest['focus']) {
  const id = candidateId(candidate)
  const color = rows.value.find(row => row.id === id)?.color
  browsing.value = { candidate, offset, color, focus }
}
function focusMove(candidate: EngineCandidate, index: number, moveIndex: number, source: boolean) {
  const id = candidateId(candidate)
  if (!options.value.expand || collapsed.value.has(id)) expanded.value.add(id)
  const skip = index === 0 ? draft.value?.length ?? 0 : 0
  browse(candidate, source ? index : index + 1, { source, moveIndex: moveIndex + skip })
}
function exitPreview() {
  browsing.value = null
}
function stepPreview(direction: number) {
  if (!browsing.value) return
  const offset = Math.min(viewedLine.value?.actions.length ?? 1, Math.max(0, browsing.value.offset + direction))
  if (offset !== browsing.value.offset) browsing.value = { ...browsing.value, offset, focus: undefined }
}
function switchCandidate(direction: number) {
  if (!viewedId.value || !browsing.value) return
  const row = rows.value[rows.value.findIndex(item => item.id === viewedId.value) + direction]
  if (row) browse(row.candidate, Math.min(browsing.value.offset, row.candidate.actions.length))
}
function scrollCompactMoves(event: WheelEvent) {
  // Preserve native horizontal gestures and let the results scroll at either end.
  if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return
  const strip = event.currentTarget as HTMLElement
  const remaining = event.deltaY > 0 ? strip.scrollWidth - strip.clientWidth - strip.scrollLeft : strip.scrollLeft
  if (remaining < 1) return
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth
    : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
  event.preventDefault()
  event.stopPropagation()
  strip.scrollLeft += event.deltaY * unit
}

function toggleExpanded(row: CandidateRow & { open: boolean }) {
  if (row.open) {
    expanded.value.delete(row.id)
    collapsed.value.add(row.id)
  } else {
    expanded.value.add(row.id)
    collapsed.value.delete(row.id)
  }
}
watch(() => props.navigation, command => {
  if (command?.candidate) switchCandidate(command.direction)
  else if (command) stepPreview(command.direction)
})
watch([browsing, () => expanded.value.has(viewedId.value), () => collapsed.value.has(viewedId.value)], async () => {
  await nextTick()
  const target = results.value?.querySelector<HTMLElement>('.engine-cursor--current, .engine-compact .engine-pv-action--current')
  target?.scrollIntoView({ block: 'nearest', inline: 'center' })
})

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
  <GamePanel class="engine-panel" @keydown.esc.stop="exitPreview" @keydown.enter.stop @keydown.space.stop>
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
      <GameButton shape="circle" size="tiny" :title="t('engine.allArrows')" :aria-label="t('engine.allArrows')"
        :aria-pressed="allEnabled ? 'true' : anyEnabled ? 'mixed' : 'false'" class="engine-all" @click="toggleAll"
      ><GameIcon name="eye" /></GameButton>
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
    <div v-if="browsing" class="engine-preview-bar" role="group" :aria-label="t('engine.previewLine')">
      <GameButton shape="circle" size="tiny" :disabled="browsing.offset === 0" :title="t('engine.previousPreview')" :aria-label="t('engine.previousPreview')" @click="stepPreview(-1)"><GameIcon name="chevron-left" /></GameButton>
      <span>{{ t('engine.previewStep', { index: browsing.offset, total: viewedLine?.actions.length ?? 1 }) }}</span>
      <GameButton shape="circle" size="tiny" :disabled="browsing.offset === (viewedLine?.actions.length ?? 1)" :title="t('engine.nextPreview')" :aria-label="t('engine.nextPreview')" @click="stepPreview(1)"><GameIcon name="chevron-right" /></GameButton>
      <GameButton shape="circle" size="tiny" :title="t('engine.exitPreview')" :aria-label="t('engine.exitPreview')" @click="exitPreview"><GameIcon name="x" /></GameButton>
    </div>
    <div ref="results" class="engine-results">
      <div v-if="settingsOpen" class="engine-settings">
        <div class="engine-setting">
          <span>{{ t('engine.limit') }}</span>
          <div class="engine-options" role="radiogroup" :aria-label="t('engine.limit')">
            <GameToggle v-model="options.mode" type="radio" name="engine-limit" size="small" value="depth">{{ t('engine.depth') }}</GameToggle>
            <GameToggle v-model="options.mode" type="radio" name="engine-limit" size="small" value="time">{{ t('engine.time') }}</GameToggle>
          </div>
        </div>
        <label v-if="options.mode === 'depth'" class="engine-setting">
          {{ t('engine.depth') }}
          <GameTextInput v-model.number="options.depth" size="tiny" type="number" min="1" max="64" step="1" />
        </label>
        <label v-else class="engine-setting">
          {{ t('engine.time') }}
          <span class="engine-seconds"><GameTextInput v-model="seconds" size="tiny" type="number" min="0.25" max="10" step="0.25" /> s</span>
        </label>
        <div class="engine-setting">
          <span>{{ t('engine.lines') }}</span>
          <div class="engine-options" role="radiogroup" :aria-label="t('engine.lines')">
            <GameToggle v-for="count in 3" :key="count" v-model="options.multiPV" type="radio" name="engine-lines" size="small" :value="count">
              {{ count }}
            </GameToggle>
          </div>
        </div>
        <GameToggle v-model="options.expand" size="small">{{ t('engine.expandDefault') }}</GameToggle>
      </div>
      <div class="engine-context">
        <button type="button" class="engine-position" :disabled="!position" :title="t('engine.locate')" @click="emit('locateRecord')">
          <GameIcon name="record" />{{ t('engine.position', { index: position?.actionIndex ?? 0 }) }}
        </button>
        <span class="engine-status" role="status">{{ showDraft && snapshot.phase === 'paused' ? t('engine.ready') : t(`engine.phase.${snapshot.phase}`) }}</span>
      </div>
      <GameButton v-if="showDraft && !draftBusy && !snapshot.candidates.length" size="small" class="engine-find"
        @click="searchDraft"><GameIcon name="engine" />{{ t('engine.findMoves') }}</GameButton>
      <div v-if="snapshot.error" class="engine-error" role="alert">
        {{ t(`engine.error.${snapshot.error.code}`) }}
        <details><GameSummary>{{ t('engine.details') }}</GameSummary><p>{{ snapshot.error.message }}</p></details>
      </div>
      <article v-for="row in displayedRows" :key="row.id" class="engine-candidate"
        :class="{ 'engine-compact': !row.open, 'engine-retained': row.retained, 'engine-hover': hovered === row.id && !browsing }"
        :style="{ '--pv-color': 'rgb(' + previewColors[row.color].join(',') + ')' }"
        @pointerenter="hovered = row.id" @pointerleave="hovered = ''" @pointercancel="hovered = ''">
        <div class="engine-line">
          <button type="button" class="engine-arrow" :aria-pressed="arrowEnabled(row)"
            :title="t('engine.preview')" :aria-label="t('engine.preview')" @click="toggleArrow(row)" />
          <strong class="engine-score" :title="scoreText(row.candidate.score)">{{ scoreText(row.candidate.score) }}</strong>
          <template v-if="row.open">
            <span class="engine-candidate-depth">{{ t('engine.depth') }} {{ row.candidate.depth }}</span>
            <GameButton v-if="draft" size="tiny" class="engine-apply" :disabled="!showDraft" @click="complete(row.candidate)">
              <GameIcon name="plus" />{{ t('engine.addMoves') }}
            </GameButton>
            <template v-else>
              <GameButton v-for="mode in (['line', 'next'] as const)" :key="mode" shape="circle" size="tiny"
                :title="saveDisabledReason || t(mode === 'line' ? 'engine.save' : 'engine.insertNext')"
                :aria-label="t(mode === 'line' ? 'engine.save' : 'engine.insertNext')"
                :disabled="!snapshot.positionKey || saving || Boolean(saveDisabledReason)" @click="save(row.candidate, mode)"
              ><GameIcon :name="mode === 'line' ? 'branch' : 'jump'" /></GameButton>
            </template>
          </template>
          <GameButton v-if="row.update" shape="circle" size="tiny" class="engine-refresh"
            :title="t('engine.refresh')" :aria-label="t('engine.refresh')"
            @click="browse(row.update, Math.min(browsing?.offset ?? 0, row.update.actions.length))"
          ><GameIcon name="reset" /></GameButton>
          <GameButton type="button" shape="circle" size="tiny" class="engine-pv" :aria-expanded="row.open"
            :title="t(row.candidate.truncated ? 'engine.continuationLimited' : 'engine.continuation', { count: row.candidate.notation.length })"
            :aria-label="t('engine.expandLine')" @click="toggleExpanded(row)"
          ><GameIcon :name="row.open ? 'chevron-up' : 'chevron-down'" /></GameButton>
        </div>
        <span v-if="row.retained" class="engine-retained-label">{{ t('engine.retained') }}</span>
        <div class="engine-moves" @wheel="!row.open && scrollCompactMoves($event)"
          @keydown.left.prevent="stepPreview(-1)" @keydown.right.prevent="stepPreview(1)">
          <template v-for="(_, index) in row.candidate.notation.length + 1" :key="index">
            <button v-if="row.open" type="button" class="engine-cursor"
              :class="{ 'engine-cursor--current': viewedId === row.id && browsing?.offset === index }"
              :aria-current="viewedId === row.id && browsing?.offset === index ? 'step' : undefined"
              :aria-label="t('engine.previewAt', { index })"
              @click="viewedId !== row.id || browsing?.offset !== index ? browse(row.candidate, index) : undefined">
              <span><GameIcon :name="viewedId === row.id && browsing?.offset === index ? 'current' : 'jump'" /></span>
            </button>
            <div v-if="index < row.candidate.notation.length" class="engine-pv-action" :class="[
              ((position?.player ?? Player.W) + index) % 2 === Player.W ? 'engine-pv-action--white' : 'engine-pv-action--black',
              { 'engine-pv-action--current': viewedId === row.id && browsing?.offset === index + 1 },
            ]" @click="focusMove(row.candidate, index, 0, false)">
              <template v-if="row.candidate.segments?.[index]">
                <span class="engine-serial">{{ row.candidate.segments[index].serial }}</span>
                <span v-for="(move, moveIndex) in row.candidate.segments[index].moves" :key="moveIndex" class="engine-move">
                  <button v-for="(segment, part) in move" :key="part" type="button"
                    @click.stop="focusMove(row.candidate, index, moveIndex, part === 0 && move.length > 1)"
                  >{{ segment }}</button>
                </span>
              </template>
              <button v-else type="button">{{ row.candidate.notation[index] }}</button>
            </div>
          </template>
        </div>
      </article>
      <p v-if="snapshot.phase === 'complete' && !snapshot.candidates.length">{{ t(draft ? 'engine.noCompletion' : 'engine.noResult') }}</p>
      <p v-if="saveError" class="engine-error" role="alert">{{ saveError }}</p>
      <details v-if="!draft && opening !== undefined" class="engine-book">
        <GameSummary>{{ t('engine.book') }}<span v-if="opening?.name"> · {{ opening.name }}</span></GameSummary>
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
        <GameSummary>{{ t('engine.batch.title') }}</GameSummary>
        <template v-if="batchOpen">
          <div class="engine-batch-settings">
            <label>{{ t('engine.batch.from') }} <GameTextInput size="tiny" v-model.number="range.from" type="number" min="0" :max="branch.actions.length" step="1" /></label>
            <label>{{ t('engine.batch.to') }} <GameTextInput size="tiny" v-model.number="range.to" type="number" min="0" :max="branch.actions.length" step="1" /></label>
            <label>{{ t('engine.batch.time') }} <span class="engine-seconds"><GameTextInput size="tiny" v-model="seconds" type="number" min="0.25" max="10" step="0.25" /> s</span></label>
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
.engine-toolbar, .engine-context, .engine-preview-bar { display: flex; align-items: center; gap: 6px; min-width: 0; }
.engine-toolbar { display: grid; grid-template-columns: auto 72px minmax(0, 1fr) repeat(3, auto); flex: none; row-gap: 4px; }
.engine-main-score { min-width: 0; font-size: 20px; font-weight: 400; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.engine-identity { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.engine-name { color: inherit; font-size: 17px; text-underline-offset: 3px; }
.engine-build { margin-left: 6px; opacity: 0.6; font-size: 12px; }
.engine-stats, .engine-candidate-depth, .engine-status { font-size: 13px; opacity: 0.7; overflow-wrap: anywhere; }
.engine-stats { grid-column: 1 / -1; min-width: 0; height: 18px; line-height: 18px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.engine-context { padding: 3px 0 7px; justify-content: space-between; flex-wrap: wrap; font-size: 13px; }
.engine-draft-label { padding-right: 6px; margin-right: 4px; border-right: 1px solid currentColor; }
.engine-find { margin: 6px 0 12px; width: 100%; }
.engine-position, .engine-pv-action { border: 0; padding: 2px; background: none; color: inherit; font: inherit; cursor: pointer; border-radius: 3px; }
.engine-position { display: inline-flex; align-items: center; gap: 4px; }
.engine-position .game-icon { width: 16px; height: 16px; }
.engine-position:hover { background: var(--button-border-color); }
.engine-all[aria-pressed=false] { opacity: 0.55; }
.engine-all[aria-pressed=mixed] { box-shadow: inset 0 -4px var(--button-border-color); }
.engine-settings > .game-toggle { flex-direction: row-reverse; justify-content: space-between; }
.engine-results { flex: 1 1 auto; min-height: 0; overflow: hidden auto; padding-right: var(--scrollbar-content-gap); padding-bottom: var(--scrollbar-content-bottom-gap); }
.engine-settings { display: grid; gap: 12px; padding: 12px 0 16px; border-top: 1px solid var(--button-border-color); font-size: 14px; }
.engine-setting, .engine-options, .engine-seconds { display: flex; align-items: center; gap: var(--button-content-gap); }
.engine-setting { justify-content: space-between; flex-wrap: wrap; }
.engine-options { margin-left: auto; gap: 12px; }
.engine-options .game-toggle { font-size: inherit; }
.engine-seconds { white-space: nowrap; }
.engine-candidate { padding: 6px 3px; border-top: 1px solid var(--button-border-color); }
.engine-line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.engine-score { font-weight: 400; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.engine-candidate-depth { flex: none; margin-right: auto; white-space: nowrap; }
.engine-retained .engine-score, .engine-retained-label { opacity: 0.7; }
.engine-retained-label { font-size: 13px; grid-column: 1 / -1; }
.engine-refresh { color: var(--pv-color); }
.engine-arrow { display: grid; place-items: center; padding: 0; border: none; width: 18px; flex: none; height: 22px; background: none; cursor: pointer; }
.engine-arrow::before { content: ''; width: 9px; height: 9px; border: 2px solid var(--pv-color); border-radius: 50%; }
.engine-arrow[aria-pressed=true]::before { background: var(--pv-color); }
.engine-hover .engine-arrow[aria-pressed=false]::before { background: color-mix(in srgb, var(--pv-color) 35%, transparent); }
.engine-moves { min-width: 0; display: flex; flex-direction: column; font-family: var(--latin-serif-font); line-height: 1.35; margin-right: 22px; }
.engine-pv-action { box-sizing: border-box; padding: 4px var(--button-content-gap); border-radius: 8px; text-align: left; overflow-wrap: anywhere; max-width: 100%; }
.engine-pv-action--white { background: var(--record-white-bg); color: var(--record-white-text); }
.engine-pv-action--black { background: var(--record-black-bg); color: var(--record-black-text); }
.engine-pv-action button { display: inline; background: none; color: inherit; font: inherit; border: 0; padding: 0; cursor: pointer; overflow-wrap: anywhere; max-width: 100%; }
.engine-pv-action button:hover, .engine-pv-action button:focus-visible { text-decoration: underline; }
.engine-serial { opacity: 0.75; margin-right: 0.35em; }
.engine-move + .engine-move { margin-left: 0.35em; }
.engine-compact { display: grid; grid-template-columns: 18px 58px minmax(0, 1fr) auto auto; align-items: center; column-gap: 5px; }
.engine-compact .engine-line { display: contents; }
.engine-compact .engine-pv { grid-column: 5; grid-row: 1; }
.engine-compact .engine-refresh { grid-column: 4; grid-row: 1; }
.engine-compact .engine-moves { grid-column: 3; grid-row: 1; flex-direction: row; gap: 4px; margin: 0; white-space: nowrap; overflow-x: auto; scrollbar-width: none; mask-image: linear-gradient(to left, transparent, black 14px); padding-right: 14px; }
.engine-compact .engine-pv-action { flex: none; max-width: none; padding: 1px 5px; font-size: 15px; border-radius: 5px; }
.engine-compact .engine-pv-action--current { box-shadow: inset 0 -2px var(--pv-color); }
.engine-preview-bar { flex: none; font-size: 13px; justify-content: center; padding-bottom: 3px; }
.engine-preview-bar span { min-width: 110px; text-align: center; font-variant-numeric: tabular-nums; }
.engine-cursor { --cursor-color: var(--record-participant-color, #766ade); display: flex; align-items: center; height: 10px; width: calc(100% + 22px); border: 0; background: none; padding: 0; cursor: pointer; opacity: 0; transition: opacity 180ms; color: white; }
.engine-cursor::before { content: ''; flex: 1; height: 2px; background: var(--cursor-color); margin-right: -1px; }
.engine-cursor span { display: grid; place-items: center; width: 32px; height: 21px; background: var(--cursor-color); clip-path: polygon(0 50%, 7px 0, 100% 0, 100% 100%, 7px 100%); }
.engine-cursor .game-icon { width: 14px; height: 14px; margin-left: 4px; }
.engine-cursor--current, .engine-cursor:hover, .engine-cursor:focus-visible { opacity: 1; }
.engine-cursor span { color: var(--record-participant-text-color, white); pointer-events: none; }
.engine-cursor { scroll-margin-block: 9px; }
.engine-cursor::before { mask-image: linear-gradient(to right, transparent, black 18px); }
.engine-moves:has(.engine-cursor:not(.engine-cursor--current):hover) .engine-cursor--current { opacity: 0.45; }
.engine-error { color: var(--button-danger-border-color, var(--button-text-color)); overflow-wrap: anywhere; font-size: 14px; }
.engine-error p { margin: 8px 0; }
.engine-book, .engine-batch { border-top: 1px solid var(--button-border-color); padding: 8px 0 0; font-size: 14px; }
.engine-book { margin-bottom: 8px; overflow-wrap: anywhere; }
.engine-book-heading { text-align: right; margin: 4px; opacity: 0.75; font-size: 13px; }
.engine-book-move { display: grid; grid-template-columns: minmax(0, 1fr) 32% 3ch; align-items: center; gap: 8px; width: 100%; background: none; color: inherit; border: 0; padding: 4px; font: inherit; font-variant-numeric: tabular-nums; text-align: right; cursor: pointer; border-radius: 4px; }
.engine-book-move:hover, .engine-book-move[aria-pressed=true] { background: var(--button-border-color); }
.engine-book-move .engine-pv-action { justify-self: start; font-size: 16px; }
.engine-book-bar { height: 5px; background: var(--button-border-color); }
.engine-book-bar span { display: block; height: 100%; background: currentColor; opacity: 0.65; }
.engine-batch-settings { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 10px; }
.engine-batch-settings label { display: flex; align-items: center; gap: var(--button-content-gap); flex-wrap: wrap; }
.engine-batch-settings > button { margin-left: auto; }
.engine-batch-budget, .engine-batch-status { margin-top: 8px; line-height: 1.4; overflow-wrap: anywhere; }
.engine-batch-budget { opacity: 0.7; }

@container (max-width: 300px) {
  .engine-build { display: none; }
}
</style>
