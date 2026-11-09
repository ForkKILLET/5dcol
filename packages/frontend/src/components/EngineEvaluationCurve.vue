<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BatchPoint } from '@/analysis/batch'
import { curveValue, scoreText } from '@/analysis/score'
import { Color4 } from '@engine/basic'
import { Colors } from '@engine/constant'

const props = defineProps<{ points: BatchPoint[], current: number, disabled: boolean }>()
const emit = defineEmits<{ select: [index: number] }>()
const { t } = useI18n()
const focusColor = Color4.toRgbaString(Colors.FocusGreen)
const coordinates = computed(() => props.points.map((point, index) => {
  const value = curveValue(point.score)
  return { ...point, x: props.points.length === 1 ? 160 : 12 + index * 296 / (props.points.length - 1), y: value === null ? null : 50 - value * 36 }
}))
const path = computed(() => {
  let connected = false
  return coordinates.value.map(point => {
    if (point.y === null) { connected = false; return '' }
    const command = connected ? 'L' : 'M'
    connected = true
    return `${command}${point.x},${point.y}`
  }).join(' ')
})
const label = (point: BatchPoint) => `${t('engine.batch.position', { index: point.index })}: ${scoreText(point.score) || t('engine.noScore')}${point.depth === null ? '' : `, ${t('engine.depth')} ${point.depth}`}${point.complete ? '' : `, ${t('engine.batch.partial')}`}`

function moveFocus(event: KeyboardEvent, index: number) {
  const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!delta) return
  event.preventDefault()
  const points = (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>('.engine-curve-point')
  points?.[Math.min(props.points.length - 1, Math.max(0, index + delta))]?.focus()
}
</script>

<template>
  <div class="engine-curve" :style="{ '--curve-focus': focusColor }" role="group" :aria-label="t('engine.batch.curve')">
    <svg viewBox="0 0 320 100" preserveAspectRatio="none" aria-hidden="true">
      <path class="engine-curve-zero" d="M12 50H308" />
      <path class="engine-curve-line" :d="path" />
    </svg>
    <button
      v-for="(point, index) in coordinates" :key="point.index" type="button" class="engine-curve-point"
      :class="{ 'engine-curve-point--partial': !point.complete || point.score?.bound, 'engine-curve-point--empty': point.y === null }"
      :style="{ left: `${point.x / 3.2}%`, top: `${point.y ?? 50}%`, width: `min(20px, ${92.5 / Math.max(1, points.length - 1)}%)` }"
      :aria-label="label(point)" :title="label(point)" :aria-current="point.index === current ? 'step' : undefined"
      :disabled="disabled" :tabindex="point.index === current || (!points.some(item => item.index === current) && index === 0) ? 0 : -1"
      @click="emit('select', point.index)" @keydown="moveFocus($event, index)"
    ><span /></button>
    <span class="engine-curve-plus" aria-hidden="true">+</span>
    <span class="engine-curve-minus" aria-hidden="true">-</span>
  </div>
</template>

<style scoped>
.engine-curve { position: relative; flex: 0 0 auto; height: 104px; min-width: 0; margin: 2px 0 10px; color: var(--button-text-color); }
.engine-curve svg { display: block; width: 100%; height: 100%; overflow: visible; }
.engine-curve-zero, .engine-curve-line { fill: none; stroke: currentColor; vector-effect: non-scaling-stroke; }
.engine-curve-zero { stroke-width: 1; opacity: 0.2; }
.engine-curve-line { stroke-width: 1.5; opacity: 0.8; }
.engine-curve-point { position: absolute; transform: translate(-50%, -50%); width: 20px; height: 20px; padding: 0; background: none; color: inherit; border: 0; cursor: pointer; }
.engine-curve-point span { display: block; box-sizing: border-box; width: 7px; height: 7px; margin: auto; border: 1.5px solid currentColor; border-radius: 50%; background: currentColor; }
.engine-curve-point--partial span { background: var(--button-fill-color); }
.engine-curve-point--empty span { width: 4px; height: 4px; opacity: 0.3; }
.engine-curve-point[aria-current], .engine-curve-point:hover { color: var(--curve-focus); }
.engine-curve-point[aria-current] span { width: 11px; height: 11px; }
.engine-curve-point:focus-visible { outline: 2px solid var(--curve-focus); outline-offset: -1px; border-radius: 3px; }
.engine-curve-point:disabled { cursor: default; }
.engine-curve-plus, .engine-curve-minus { position: absolute; left: 0; font-size: 12px; opacity: 0.55; pointer-events: none; }
.engine-curve-plus { top: 0; }
.engine-curve-minus { bottom: 0; }
</style>
