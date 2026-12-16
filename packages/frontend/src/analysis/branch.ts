import { Action, type Multiverse } from '@5dcol/core'
import { isSameStudyPosition } from '@5dcol/shared/studyDocument'
import type { StudyPosition } from '@5dcol/shared/protocol'
import type { RecordDocument } from '@/engine/recordTree'

export interface AnalysisBranch {
  id: string
  initialMultiverse: Multiverse
  prefix: Action[]
  actions: Action[]
  positions: StudyPosition[]
}

export function getAnalysisBranch(document: RecordDocument, initialMultiverse: Multiverse, lineId?: number): AnalysisBranch {
  const line = (lineId === undefined ? null : document.getLine(lineId)) ?? document.getActiveLine()
  return {
    id: line.branchId, initialMultiverse,
    prefix: document.getLinePrefixActions(line.id), actions: [...line.actions],
    positions: [{ type: 'head', branchId: line.branchId }, ...line.actionIds.map(actionId => ({ type: 'after' as const, actionId }))],
  }
}

export function isSameAnalysisBranch(a: AnalysisBranch | null, b: AnalysisBranch | null): boolean {
  if (a === b) return true
  if (!a || !b || a.id !== b.id || a.initialMultiverse !== b.initialMultiverse) return false
  return a.prefix.length === b.prefix.length && a.actions.length === b.actions.length
    && a.prefix.every((action, index) => Action.isSame(action, b.prefix[index]))
    && a.actions.every((action, index) => Action.isSame(action, b.actions[index]))
    && a.positions.length === b.positions.length
    && a.positions.every((position, index) => isSameStudyPosition(position, b.positions[index]))
}
