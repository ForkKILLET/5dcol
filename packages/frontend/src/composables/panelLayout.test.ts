import { computed, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { usePanelLayout } from './panelLayout'

vi.mock('./storage', () => ({
  useStorageRef: (_key: string, fallback: unknown) => ref(structuredClone(fallback)),
}))

function layout(available = true, analysis = false) {
  return usePanelLayout({
    analysisActive: computed(() => analysis),
    engineAvailable: computed(() => available), clockAvailable: computed(() => false),
    onlineStudyActive: computed(() => false), viewportHeight: ref(900), viewportWidth: ref(1440),
  })
}

describe('initial panel dimensions', () => {
  it('uses compact dimensions only when creating the opponent panel', () => {
    const panels = layout()
    panels.setPanelOpen('engine', true, { width: 280, height: 0.24 })
    const group = panels.getSideGroups('left').find(group => group.panelIds.includes('engine'))!
    expect(group.width).toBe(280)
    expect(group.height).toBeCloseTo(0.24)
    expect(panels.getSideGroups('left')[0].panelIds).toEqual(['minimap'])
  })

  it('limits analysis resizing from either edge without enlarging the opponent panel', () => {
    for (const edge of ['before', 'after'] as const) {
      const panels = layout(true, true)
      panels.setPanelOpen('engine', true)
      const group = panels.getSideGroups('left').find(group => group.panelIds.includes('engine'))!
      panels.setPanelSize('engine', 100)
      expect(panels.getPanelSize('engine')).toBe(300)
      const snapshot = panels.getGroupResizeSnapshot('left', group.id, edge, 800)!
      panels.resizeGroupEdge('left', snapshot, edge === 'before' ? 800 : -800)
      expect(panels.getSideGroups('left').find(item => item.id === group.id)!.height * 800).toBeCloseTo(200)
    }
  })

  it('keeps existing user dimensions when showing the panel again', () => {
    const panels = layout()
    panels.setPanelOpen('engine', true)
    const group = panels.getSideGroups('left').find(group => group.panelIds.includes('engine'))!
    group.width = 520
    group.height = 0.36
    panels.setPanelOpen('engine', true, { width: 280, height: 0.24 })
    expect(group.width).toBe(520)
    expect(group.height).toBe(0.36)
  })

  it('preserves the default analysis size and does not open unavailable panels', () => {
    const panels = layout()
    panels.setPanelOpen('engine', true)
    expect(panels.getSideGroups('left').find(group => group.panelIds.includes('engine'))?.width).toBe(400)
    const unavailable = layout(false)
    unavailable.setPanelOpen('engine', true, { width: 280, height: 0.24 })
    expect(unavailable.isPanelVisible('engine')).toBe(false)
  })
})
