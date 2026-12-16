import { Action, GameState, type Action as CoreAction } from '@5dcol/core'
import { planStudyMerge } from './studyMerge.js'
export { getStudyMergeSource, planStudyMerge } from './studyMerge.js'
import type {
  StudyActionNode,
  StudyBranch,
  StudyCommand,
  StudyDocument,
  StudyPatch,
  StudyPosition,
  StudyRoom,
} from './protocol.js'

export type StudyCommandRejectedReason = 'permission-denied' | 'target-not-found' | 'conflict' | 'unsupported'

export type StudyCommandPatchResult =
  | { patch: StudyPatch }
  | { reuse: StudyPosition }
  | { reason: StudyCommandRejectedReason }

export interface StudyDocumentMutationOptions {
  createEntityId?: (prefix: 'action' | 'branch') => string
  now?: () => number
}

export interface StudyResolvedPosition {
  branch: StudyBranch
  actionIndex: number
}

export function requiresExistingStudyEditPermission(command: StudyCommand): boolean {
  return command.type === 'update-private'
}

export function isStudyDocumentPatch(patch: StudyPatch): boolean {
  return patch.type !== 'update-private'
}

export function createStudyPatchFromCommand(
  room: Pick<StudyRoom, 'document' | 'name' | 'private'>,
  authorId: string,
  command: StudyCommand,
  options: StudyDocumentMutationOptions = {},
): StudyCommandPatchResult {
  switch (command.type) {
    case 'merge-record': {
      try {
        const patch = planStudyMerge(room.document, command.source, authorId, command.requestId, options)
        return patch.actions.length || patch.annotations.length ? { patch } : { reason: 'conflict' }
      }
      catch {
        return { reason: 'unsupported' }
      }
    }
    case 'save-analysis':
      return createStudyAnalysisPatch(room.document, authorId, command, options)
    case 'submit-action':
      return createSubmitStudyActionPatch(room.document, authorId, command.position, command.action, options)
    case 'remove-future':
      return createRemoveStudyFuturePatch(room.document, command.position)
    case 'upsert-annotation':
      return {
        patch: {
          type: 'upsert-annotation',
          annotation: command.annotation,
        },
      }
    case 'delete-annotation':
      if (! room.document.annotations.some(annotation => annotation.id === command.annotationId)) {
        return { reason: 'conflict' }
      }
      return {
        patch: {
          type: 'delete-annotation',
          annotationId: command.annotationId,
        },
      }
    case 'update-title': {
      const title = command.title.trim()
      if (! title || title === room.name) return { reason: 'conflict' }
      return {
        patch: {
          type: 'update-title',
          title,
        },
      }
    }
    case 'update-private':
      if (command.private === room.private) return { reason: 'conflict' }
      return {
        patch: {
          type: 'update-private',
          private: command.private,
        },
      }
  }
}

export function applyStudyPatchToStudyRoom(
  room: StudyRoom,
  patch: StudyPatch,
  options: StudyDocumentMutationOptions = {},
) {
  const now = getNow(options)
  switch (patch.type) {
    case 'merge-record': {
      const existing = new Map(room.document.branches.map(branch => [branch.id, branch]))
      for (const node of patch.actions) existing.get(node.branchId)?.actionIds.push(node.id)
      room.document.branches.push(...patch.branches)
      room.document.actions.push(...patch.actions)
      room.document.annotations.push(...patch.annotations)
      room.document.updatedAt = now
      break
    }
    case 'append-action': {
      const branch = room.document.branches.find(branch => branch.id === patch.branchId)
      if (! branch) break
      branch.actionIds.push(patch.action.id)
      room.document.actions.push(patch.action)
      room.document.annotations.push(...(patch.annotations ?? []))
      room.document.updatedAt = now
      break
    }
    case 'create-branch':
      room.document.branches.push(patch.branch)
      room.document.actions.push(...patch.actions)
      room.document.annotations.push(...(patch.annotations ?? []))
      room.document.updatedAt = now
      break
    case 'remove-future': {
      const removedActionIds = new Set(patch.removedActionIds)
      const removedBranchIds = new Set(patch.removedBranchIds)
      room.document.branches = room.document.branches
        .filter(branch => ! removedBranchIds.has(branch.id))
        .map(branch => ({
          ...branch,
          actionIds: branch.actionIds.filter(actionId => ! removedActionIds.has(actionId)),
        }))
      room.document.actions = room.document.actions
        .filter(action => ! removedActionIds.has(action.id))
      room.document.annotations = room.document.annotations
        .filter(annotation => ! isStudyAnnotationRemovedByFuture(annotation, removedActionIds, removedBranchIds))
      room.document.updatedAt = now
      break
    }
    case 'upsert-annotation': {
      const index = room.document.annotations.findIndex(annotation => annotation.id === patch.annotation.id)
      if (index >= 0) room.document.annotations[index] = patch.annotation
      else room.document.annotations.push(patch.annotation)
      room.document.updatedAt = now
      break
    }
    case 'delete-annotation':
      room.document.annotations = room.document.annotations
        .filter(annotation => annotation.id !== patch.annotationId)
      room.document.updatedAt = now
      break
    case 'update-title':
      room.name = patch.title
      room.document.title = patch.title
      room.document.updatedAt = now
      break
    case 'update-private':
      room.private = patch.private
      break
  }
  room.version += 1
  room.updatedAt = now
}

export function resolveStudyPosition(
  document: StudyDocument,
  position: StudyPosition,
): StudyResolvedPosition | null {
  if (position.type === 'head') {
    const branch = document.branches.find(branch => branch.id === position.branchId)
    return branch
      ? {
          branch,
          actionIndex: 0,
        }
      : null
  }

  const action = document.actions.find(action => action.id === position.actionId)
  if (! action) return null
  const branch = document.branches.find(branch => branch.id === action.branchId)
  const actionIndex = branch?.actionIds.indexOf(action.id) ?? -1
  if (! branch || actionIndex < 0) return null
  return {
    branch,
    actionIndex: actionIndex + 1,
  }
}

export function getStudyActionAt(
  document: StudyDocument,
  branch: StudyBranch,
  actionIndex: number,
): StudyActionNode | null {
  const actionId = branch.actionIds[actionIndex]
  if (! actionId) return null
  return document.actions.find(action => action.id === actionId && action.branchId === branch.id) ?? null
}

export function isSameStudyPosition(a: StudyPosition, b: StudyPosition): boolean {
  if (a.type !== b.type) return false
  return a.type === 'head'
    ? b.type === 'head' && a.branchId === b.branchId
    : b.type === 'after' && a.actionId === b.actionId
}

function createStudyAnalysisPatch(
  document: StudyDocument,
  authorId: string,
  command: Extract<StudyCommand, { type: 'save-analysis' }>,
  options: StudyDocumentMutationOptions,
): StudyCommandPatchResult {
  const target = resolveStudyPosition(document, command.position)
  if (! target) return { reason: 'target-not-found' }
  if (command.actions.length === 0 || command.actions.length > 12
    || !command.source.trim() || command.source.length > 512) return { reason: 'unsupported' }
  const actions = command.mode === 'next' ? command.actions.slice(0, 1) : command.actions
  // Validate every complete action before allocating IDs or changing the document.
  try {
    const state = getStudyStateAtPosition(document, command.position)
    if (! state) return { reason: 'target-not-found' }
    actions.reduce((current, action) => GameState.applyLegalAction(current, action), state)
  }
  catch {
    return { reason: 'conflict' }
  }

  const next = getStudyActionAt(document, target.branch, target.actionIndex)
  if (command.mode === 'next' && next && Action.isSame(next.action, actions[0])) {
    return { reuse: { type: 'after', actionId: next.id } }
  }
  const append = command.mode === 'next' && target.actionIndex === target.branch.actionIds.length
  if (! append) {
    const reuse = findStudyAnalysisContinuation(document, command.position, actions, command.mode === 'line')
    if (reuse) return { reuse }
  }

  const branchId = append ? target.branch.id : createStudyEntityId('branch', options)
  const nodes = actions.map(action => createStudyActionNode(branchId, authorId, structuredClone(action), options))
  const now = getNow(options)
  const annotations: StudyDocument['annotations'] = [{
    id: `analysis:${nodes[0].id}`,
    type: 'comment',
    target: { type: 'action', actionId: nodes[0].id, position: 'after' },
    authorId,
    text: command.source.trim(),
    createdAt: now,
    updatedAt: now,
  }]
  return append
    ? { patch: { type: 'append-action', branchId, position: command.position, action: nodes[0], annotations } }
    : {
        patch: {
          type: 'create-branch',
          branch: { id: branchId, parent: command.position, actionIds: nodes.map(node => node.id), createdAt: now },
          actions: nodes,
          annotations,
        },
      }
}

function getStudyStateAtPosition(document: StudyDocument, position: StudyPosition): GameState | null {
  let target = resolveStudyPosition(document, position)
  const visited = new Set<string>()
  const byId = new Map(document.actions.map(node => [node.id, node]))
  const chunks: CoreAction[][] = []
  while (target) {
    if (visited.has(target.branch.id)) return null
    visited.add(target.branch.id)
    const actions: CoreAction[] = []
    for (const id of target.branch.actionIds.slice(0, target.actionIndex)) {
      const node = byId.get(id)
      if (!node || node.branchId !== target.branch.id) return null
      actions.push(node.action)
    }
    chunks.push(actions)
    if (!target.branch.parent) {
      return target.branch.id === document.rootBranchId
        ? GameState.create(chunks.reverse().flat(), [], document.initialMultiverse)
        : null
    }
    target = resolveStudyPosition(document, target.branch.parent)
  }
  return null
}

function findStudyAnalysisContinuation(
  document: StudyDocument,
  position: StudyPosition,
  actions: readonly CoreAction[],
  exact: boolean,
): StudyPosition | null {
  let target = resolveStudyPosition(document, position)
  const normalized = new Set<string>()
  while (target?.actionIndex === 0 && target.branch.parent) {
    if (normalized.has(target.branch.id)) return null
    normalized.add(target.branch.id)
    target = resolveStudyPosition(document, target.branch.parent)
  }
  if (!target) return null
  const queue = [target]
  const visited = new Set<string>()
  for (const current of queue) {
    if (visited.has(current.branch.id)) continue
    visited.add(current.branch.id)
    const remaining = current.branch.actionIds.length - current.actionIndex
    if ((exact ? remaining === actions.length : remaining >= actions.length)
      && actions.every((action, offset) => {
        const node = getStudyActionAt(document, current.branch, current.actionIndex + offset)
        return node && Action.isSame(node.action, action)
      })) {
      return { type: 'after', actionId: current.branch.actionIds[current.actionIndex] }
    }
    const fork: StudyPosition = current.actionIndex === 0
      ? { type: 'head', branchId: current.branch.id }
      : { type: 'after', actionId: current.branch.actionIds[current.actionIndex - 1] }
    for (const branch of document.branches) {
      if (branch.parent && isSameStudyPosition(branch.parent, fork)) queue.push({ branch, actionIndex: 0 })
    }
  }
  return null
}

function createSubmitStudyActionPatch(
  document: StudyDocument,
  authorId: string,
  position: StudyPosition,
  action: CoreAction,
  options: StudyDocumentMutationOptions,
): StudyCommandPatchResult {
  const target = resolveStudyPosition(document, position)
  if (! target) return { reason: 'target-not-found' }

  const nextAction = getStudyActionAt(document, target.branch, target.actionIndex)
  if (nextAction) {
    if (Action.isSame(nextAction.action, action)) return { reason: 'conflict' }

    const matchingBranch = findMatchingStudyBranchAtPosition(document, position, action)
    if (matchingBranch) return { reason: 'conflict' }

    const branchId = createStudyEntityId('branch', options)
    const actionNode = createStudyActionNode(branchId, authorId, action, options)
    return {
      patch: {
        type: 'create-branch',
        branch: {
          id: branchId,
          parent: position,
          actionIds: [actionNode.id],
          createdAt: getNow(options),
        },
        actions: [actionNode],
      },
    }
  }

  const matchingBranch = findMatchingStudyBranchAtPosition(document, position, action)
  if (matchingBranch) return { reason: 'conflict' }

  const actionNode = createStudyActionNode(target.branch.id, authorId, action, options)
  return {
    patch: {
      type: 'append-action',
      branchId: target.branch.id,
      position,
      action: actionNode,
    },
  }
}

function createRemoveStudyFuturePatch(
  document: StudyDocument,
  position: StudyPosition,
): StudyCommandPatchResult {
  const target = resolveStudyPosition(document, position)
  if (! target) return { reason: 'target-not-found' }

  const removedActionIds = new Set<string>()
  const removedBranchIds = new Set<string>()
  collectStudyFutureIds(document, target.branch, target.actionIndex, removedActionIds, removedBranchIds)
  if (removedActionIds.size === 0 && removedBranchIds.size === 0) return { reason: 'conflict' }

  return {
    patch: {
      type: 'remove-future',
      position,
      removedActionIds: [...removedActionIds],
      removedBranchIds: [...removedBranchIds],
    },
  }
}

function findMatchingStudyBranchAtPosition(
  document: StudyDocument,
  position: StudyPosition,
  action: CoreAction,
): StudyBranch | null {
  return document.branches.find((branch) => {
    if (! branch.parent || ! isSameStudyPosition(branch.parent, position)) return false
    const firstAction = getStudyActionAt(document, branch, 0)
    return firstAction ? Action.isSame(firstAction.action, action) : false
  }) ?? null
}

function collectStudyFutureIds(
  document: StudyDocument,
  branch: StudyBranch,
  actionIndex: number,
  removedActionIds: Set<string>,
  removedBranchIds: Set<string>,
) {
  const shouldRemoveWholeBranch = branch.id !== document.rootBranchId && actionIndex === 0
  if (shouldRemoveWholeBranch) {
    collectStudyBranchTreeIds(document, branch.id, removedActionIds, removedBranchIds)
    return
  }

  for (const actionId of branch.actionIds.slice(actionIndex)) {
    removedActionIds.add(actionId)
  }

  for (const child of document.branches) {
    if (! child.parent || ! isStudyBranchChildInRemovedRange(branch, actionIndex, child, document)) continue
    collectStudyBranchTreeIds(document, child.id, removedActionIds, removedBranchIds)
  }
}

function collectStudyBranchTreeIds(
  document: StudyDocument,
  branchId: string,
  removedActionIds: Set<string>,
  removedBranchIds: Set<string>,
) {
  if (removedBranchIds.has(branchId)) return
  const branch = document.branches.find(branch => branch.id === branchId)
  if (! branch) return

  removedBranchIds.add(branch.id)
  for (const actionId of branch.actionIds) {
    removedActionIds.add(actionId)
  }

  for (const child of document.branches) {
    if (! child.parent) continue
    const childParentBranchId = getStudyPositionBranchId(document, child.parent)
    if (childParentBranchId === branch.id) {
      collectStudyBranchTreeIds(document, child.id, removedActionIds, removedBranchIds)
    }
  }
}

function isStudyBranchChildInRemovedRange(
  branch: StudyBranch,
  actionIndex: number,
  child: StudyBranch,
  document: StudyDocument,
): boolean {
  const parent = child.parent
  if (! parent) return false
  if (parent.type === 'head') return parent.branchId === branch.id && actionIndex <= 0

  const parentActionIndex = branch.actionIds.indexOf(parent.actionId)
  if (parentActionIndex >= 0) return parentActionIndex >= actionIndex

  return getStudyPositionBranchId(document, parent) === branch.id && actionIndex <= 0
}

function getStudyPositionBranchId(document: StudyDocument, position: StudyPosition): string | null {
  if (position.type === 'head') return position.branchId
  return document.actions.find(action => action.id === position.actionId)?.branchId ?? null
}

function isStudyAnnotationRemovedByFuture(
  annotation: StudyDocument['annotations'][number],
  removedActionIds: ReadonlySet<string>,
  removedBranchIds: ReadonlySet<string>,
): boolean {
  switch (annotation.target.type) {
    case 'action':
    case 'move':
      return removedActionIds.has(annotation.target.actionId)
    case 'square':
    case 'arrow':
      return removedBranchIds.has(annotation.target.branchId)
    case 'cursor':
    case 'line':
      return false
  }
}

function createStudyActionNode(
  branchId: string,
  authorId: string,
  action: CoreAction,
  options: StudyDocumentMutationOptions,
): StudyActionNode {
  return {
    id: createStudyEntityId('action', options),
    branchId,
    action,
    authorId,
    createdAt: getNow(options),
  }
}

function createStudyEntityId(prefix: 'action' | 'branch', options: StudyDocumentMutationOptions): string {
  return options.createEntityId?.(prefix) ?? `${prefix}:${Math.random().toString(36).slice(2)}`
}

function getNow(options: StudyDocumentMutationOptions): number {
  return options.now?.() ?? Date.now()
}
