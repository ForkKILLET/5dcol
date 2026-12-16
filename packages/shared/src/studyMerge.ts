import { Action, GameState } from '@5dcol/core'
import { exportFEN } from '@5dcol/core/fiveDPGN'
import { StudyMergeSourceSchema, type StoredRecordAnnotation, type StudyActionNode,
  type StudyBranch, type StudyDocument, type StudyMergePatch, type StudyMergeSource } from './protocol.js'
import type { StudyDocumentMutationOptions } from './studyDocument.js'

export function getStudyMergeSource({ initialMultiverse, rootBranchId, branches, actions, annotations }: StudyDocument) {
  return StudyMergeSourceSchema.parse({ fen: exportFEN(initialMultiverse), rootBranchId, branches, actions, annotations })
}

function annotationKey(annotation: StoredRecordAnnotation) {
  const value = annotation.type === 'comment' ? annotation.text.trim()
    : annotation.type === 'glyph' ? annotation.glyph : [annotation.color, annotation.label]
  return JSON.stringify([annotation.type, annotation.target, value])
}

/** Build an additive patch without modifying either tree. Only the destination supplies IDs and authors. */
export function planStudyMerge(
  document: StudyDocument,
  source: StudyMergeSource,
  authorId: string,
  requestId: string,
  options: StudyDocumentMutationOptions = {},
): StudyMergePatch {
  if (exportFEN(document.initialMultiverse) !== source.fen) throw Error('initial-position')
  if (JSON.stringify(source).length > 1_000_000) throw Error('size')
  const now = options.now?.() ?? Date.now()
  const id = (kind: 'branch' | 'action') => options.createEntityId?.(kind)
    ?? `${kind}:${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`
  const patch: StudyMergePatch = { type: 'merge-record', requestId, branches: [], actions: [], annotations: [], position: null }
  const branches = new Map(document.branches.map(b => [b.id, { ...b, actionIds: [...b.actionIds] }]))
  const actions = new Map(document.actions.map(a => [a.id, a]))
  const root = branches.get(document.rootBranchId)
  if (!root) throw Error('missing-root')

  // Branch heads have the same position as their parent, even for nested alternatives.
  const children = new Map<string, StudyBranch[]>()
  const headKey = (branch: StudyBranch) => {
    let current = branch
    let depth = 0
    while (current.parent?.type === 'head') {
      const parent = branches.get(current.parent.branchId)
      if (!parent || ++depth > branches.size) throw Error('invalid-parent')
      current = parent
    }
    return current.parent?.type === 'after' ? current.parent.actionId : ''
  }
  for (const branch of branches.values()) {
    if (!branch.parent) continue
    const key = headKey(branch)
    const list = children.get(key) ?? []
    list.push(branch)
    children.set(key, list)
  }

  const incoming = new Map(source.actions.map(a => [a.id, a]))
  const lines = new Map(source.branches.map(b => [b.id, b]))
  if (incoming.size !== source.actions.length || lines.size !== source.branches.length
    || lines.get(source.rootBranchId)?.parent !== null) throw Error('invalid-tree')
  const forks = new Set(source.branches.flatMap(b => b.parent?.type === 'after' ? [b.parent.actionId] : []))
  const start = { cursor: { branch: root, index: 0 }, state: GameState.create([], [], document.initialMultiverse) }
  const heads = new Map<string, typeof start>()
  const after = new Map<string, typeof start>()
  const mapped = new Map<string, StudyActionNode>()
  const mappedBranches = new Map<string, string>()
  const pending = new Set([lines.get(source.rootBranchId)!, ...source.branches])
  let moveCount = 0

  while (pending.size) {
    const before = pending.size
    for (const line of pending) {
      const parent = line.parent
      const base = parent === null ? start : parent.type === 'head' ? heads.get(parent.branchId) : after.get(parent.actionId)
      if (!base) continue
      if (!parent && line.id !== source.rootBranchId) throw Error('invalid-root')
      heads.set(line.id, base)
      pending.delete(line)
      let { cursor, state } = base
      for (const [offset, sourceId] of line.actionIds.entries()) {
        const input = incoming.get(sourceId)
        if (!input || input.branchId !== line.id || mapped.has(sourceId)) throw Error('invalid-action')
        moveCount += input.action.moves.length
        if (moveCount > 4000) throw Error('size')
        state = GameState.applyLegalAction(state, input.action)
        let { branch, index } = cursor
        const previous = index ? branch.actionIds[index - 1] : headKey(branch)
        const next = actions.get(branch.actionIds[index])
        const alternatives = children.get(previous) ?? []
        // Engine lines can share their first action. Prefer the longest existing continuation.
        const prefixLength = (candidate: StudyBranch, start: number) => {
          let count = 0
          while (offset + count < line.actionIds.length && start + count < candidate.actionIds.length) {
            const existing = actions.get(candidate.actionIds[start + count])
            const proposed = incoming.get(line.actionIds[offset + count])
            if (!existing || !proposed || !Action.isSame(existing.action, proposed.action)) break
            count++
          }
          return count
        }
        let length = next && Action.isSame(next.action, input.action) ? 1 : 0
        if (alternatives.length && length) length = prefixLength(branch, index)
        for (const alternative of alternatives) {
          const matched = prefixLength(alternative, 0)
          if (matched > length) {
            length = matched
            branch = alternative
            index = 0
          }
        }
        let node = length ? actions.get(branch.actionIds[index]) : undefined
        if (!node && next) {
          branch = {
            id: id('branch'), createdAt: now, actionIds: [],
            parent: previous ? { type: 'after', actionId: previous } : { type: 'head', branchId: root.id },
          }
          index = 0
          branches.set(branch.id, branch)
          alternatives.push(branch)
          children.set(previous, alternatives)
          patch.branches.push(branch)
        }
        if (!node) {
          node = { id: id('action'), branchId: branch.id, createdAt: now, authorId, action: input.action }
          branch.actionIds.push(node.id)
          actions.set(node.id, node)
          patch.actions.push(node)
          patch.position ??= { type: 'after', actionId: node.id }
        }
        mapped.set(sourceId, node)
        cursor = { branch, index: index + 1 }
        if (forks.has(sourceId)) after.set(sourceId, { cursor, state })
      }
      mappedBranches.set(line.id, cursor.branch.id)
    }
    if (pending.size === before) throw Error('invalid-parent')
  }
  if (mapped.size !== incoming.size) throw Error('orphan-action')

  const seen = new Set(document.annotations.map(annotationKey))
  for (const annotation of source.annotations) {
    const common = { id: 'annotation:' + id('action'), authorId }
    let added: StoredRecordAnnotation
    if (annotation.type === 'marker') {
      const target = annotation.target
      if (target.type !== 'square' && target.type !== 'arrow') throw Error('invalid-marker')
      // Older exports carried the original room's ID instead of an exported line number.
      const branchId = mappedBranches.get(target.branchId) ?? branches.get(target.branchId)?.id
      if (!branchId) throw Error('invalid-branch')
      added = { ...annotation, ...common, target: { ...target, branchId } }
    }
    else {
      const node = mapped.get(annotation.target.actionId)
      if (!node) throw Error('invalid-annotation')
      if (annotation.type === 'glyph') {
        if (annotation.target.moveIndex >= node.action.moves.length) throw Error('invalid-move')
        added = { ...annotation, ...common, target: { ...annotation.target, actionId: node.id } }
      }
      else {
        added = { ...annotation, ...common, createdAt: now, updatedAt: now, target: { ...annotation.target, actionId: node.id } }
      }
    }
    const key = annotationKey(added)
    if (seen.has(key)) continue
    seen.add(key)
    patch.annotations.push(added)
  }
  return patch
}
