<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch, type StyleValue } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StoredRecordAnnotation, StudyDocument, StudyMergePatch, StudyMergeSource } from '@5dcol/shared/protocol'
import { getStudyMergeSource, planStudyMerge } from '@5dcol/shared/studyDocument'
import GameButton from './GameButton.vue'
import GameDialog from './GameDialog.vue'
import GameTextInput from './GameTextInput.vue'
import GameToggle from './GameToggle.vue'
import StudySourcePicker from './StudySourcePicker.vue'

const props = defineProps<{
  buttonStyle: StyleValue
  online: boolean
  version: number
  authorId: string
  disabledReason: string
  getDocument: () => StudyDocument
  merge: (source: StudyMergeSource, patch: StudyMergePatch, version: number) => Promise<void>
}>()
const emit = defineEmits<{
  close: []
  create: [document: StudyDocument, text: string]
  merged: [text: string]
}>()
const { t } = useI18n({ useScope: 'global' })
const destination = ref('current')
const input = ref('')
const name = ref('')
const document = shallowRef<StudyDocument | null>(null)
const legacyMarkers = shallowRef<StoredRecordAnnotation[]>([])
const error = ref('')
const saving = ref(false)
const submitError = ref('')
const include = reactive({ comment: true, glyph: true, marker: true })
const current = computed(() => destination.value === 'current')
const changed = ref(false)
watch(() => props.version, () => {
  if (current.value && document.value && !saving.value) changed.value = true
})
watch([input, destination, include], () => {
  submitError.value = ''
  changed.value = false
})

const preview = computed(() => {
  const study = document.value
  if (!study || !current.value || props.disabledReason) return null
  const version = props.version
  try {
    const target = props.getDocument()
    const knownBranches = new Set(target.branches.map(branch => branch.id))
    const recovered = legacyMarkers.value.filter(({ target }) =>
      (target.type === 'square' || target.type === 'arrow') && knownBranches.has(target.branchId))
    const skipped = include.marker ? legacyMarkers.value.length - recovered.length : 0
    const source = getStudyMergeSource({
      ...study, annotations: [...study.annotations, ...recovered].filter(item => include[item.type]),
    })
    const requestId = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)
    const patch = planStudyMerge(target, source, props.authorId, requestId)
    const counts = { comment: 0, glyph: 0, marker: 0 }
    for (const item of patch.annotations) counts[item.type]++
    const added = patch.actions.length
    const summary = [
      t('import.summary', { reused: source.actions.length - added, added }),
      patch.branches.length && t('import.branches', patch.branches.length),
      counts.comment && t('record.showComments') + ' +' + counts.comment,
      counts.glyph && t('record.showGlyphs') + ' +' + counts.glyph,
      counts.marker && t('import.markers') + ' +' + counts.marker,
      skipped && t('import.skipped', { count: skipped }),
    ].filter(Boolean).join(' · ')
    return { source, patch, version, summary, empty: !added && !patch.annotations.length }
  }
  catch (err) {
    const reason = err instanceof Error ? err.message : ''
    return { error: t(reason === 'initial-position' ? 'import.different'
      : reason === 'size' || (err instanceof Error && err.name === 'ZodError') ? 'import.large' : 'import.invalid') }
  }
})
const message = computed(() => {
  if (!current.value) return ''
  if (props.disabledReason) return props.disabledReason
  if (preview.value?.error) return preview.value.error
  if (preview.value?.empty) return t('import.duplicate')
  return submitError.value || (changed.value ? t('import.changed') : '')
})
const canSubmit = computed(() => document.value && !saving.value && (!current.value
  || (preview.value?.patch && !preview.value.empty && !props.disabledReason)))

async function submit() {
  if (!canSubmit.value || !document.value) return
  if (!current.value) {
    emit('create', { ...document.value, title: name.value.trim() || document.value.title }, input.value)
    return
  }
  const plan = preview.value
  if (!plan?.patch) return
  if (changed.value) {
    changed.value = false
    submitError.value = ''
    return
  }
  saving.value = true
  try {
    await props.merge(plan.source, plan.patch, plan.version)
    emit('merged', include.glyph ? input.value : '')
  }
  catch (err) {
    changed.value = plan.version !== props.version || (err instanceof Error && err.message === 'conflict')
    submitError.value = changed.value ? '' : t('import.failed')
  }
  finally { saving.value = false }
}
</script>

<template>
  <GameDialog
    :title="t('dialog.importTitle')" :button-style="buttonStyle"
    card-class="dialog-card--study-import"
    :close-on-backdrop="!saving" @close="emit('close')"
  >
    <div class="study-import" :inert="saving">
      <div class="study-import__row">
        <GameToggle v-model="destination" type="radio" value="current">{{ t('import.current') }}</GameToggle>
        <GameToggle v-model="destination" type="radio" value="local">{{ t('import.local') }}</GameToggle>
      </div>
      <GameTextInput v-if="!current" v-model="name" :placeholder="t('study.namePlaceholder')" />
      <StudySourcePicker
        v-model:legacy-markers="legacyMarkers"
        v-model:import-text="input" v-model:document="document" v-model:error="error"
        import-only :imported-title="t('study.imported')"
      >
        <template v-if="current" #preview>
          {{ preview?.summary || message }}
        </template>
      </StudySourcePicker>
      <div v-if="current" class="study-import__row">
        <GameToggle v-model="include.comment" size="small">{{ t('record.showComments') }}</GameToggle>
        <GameToggle v-model="include.glyph" size="small">{{ t('record.showGlyphs') }}</GameToggle>
        <GameToggle v-model="include.marker" size="small">{{ t('import.markers') }}</GameToggle>
      </div>
      <p v-if="message && (!document || preview?.summary)" class="study-import__message" role="status">{{ message }}</p>
    </div>
    <template #actions>
      <GameButton size="small" :disabled="saving" @click="emit('close')">{{ t('button.cancel') }}</GameButton>
      <GameButton size="small" :disabled="!canSubmit" @click="submit">
        {{ !current ? t('study.create') : saving ? t('import.saving') : changed ? t('import.review')
          : online ? t('import.shared') : t('import.merge') }}
      </GameButton>
    </template>
  </GameDialog>
</template>

<style scoped>
.study-import {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  overflow-wrap: anywhere;
  flex: none;
  gap: calc(var(--button-content-gap) * 2);
  color: var(--button-text-color);
}
:deep(.dialog-card--study-import .dialog-actions) {
  flex-wrap: wrap;
}
.study-import__row {
  display: flex;
  flex-wrap: wrap;
  gap: calc(var(--button-content-gap) * 2);
  font-size: 18px;
}
.study-import__message {
  margin: 0;
  font-size: 16px;
  line-height: 1.4;
}
</style>
