import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Multiverse } from '@5dcol/core'
import { exportActionTree } from '@5dcol/core/fiveDPGN'
import { getStudyMergeSource, planStudyMerge } from '@5dcol/shared/studyDocument'
import { RecordDocument } from './recordTree'

function study(tree: RecordDocument) {
  return tree.toStudyDocument({ id: 'destination', title: 'Study', initialMultiverse: Multiverse.createInitial() })
}

function merge(tree: RecordDocument, input: string) {
  const source = getStudyMergeSource(study(RecordDocument.fromFiveDPGN(input)))
  const patch = planStudyMerge(study(tree), source, 'guest', 'request')
  expect(tree.applyStudyPatch(patch)).toBe(true)
  return patch
}

describe('study imports', () => {
  it('can reimport the London study without duplicating actions', () => {
    const input = readFileSync(new URL('../../../../test/fixtures/records/london.5dpgn', import.meta.url), 'utf8')
    const tree = RecordDocument.fromFiveDPGN(input)
    expect(merge(tree, input).actions).toHaveLength(0)
  })

  it('prefers an existing longer alternative with the same first move', () => {
    const tree = RecordDocument.fromFiveDPGN('(1w. e4 1b. c5) 1w. e4 1b. e5 *')
    expect(merge(tree, '1w. e4 1b. c5 *')).toMatchObject({ actions: [], branches: [] })
  })

  it('extends an existing alternative, keeps the main line and maps nested comments and glyphs', () => {
    const tree = RecordDocument.fromFiveDPGN('1w. e4 (1b. c5) 1b. e5 *')
    const main = tree.getLineFullActions(0)
    const input = '1w. e4 1b. c5 (2w. d4! {idea} 2b. cxd4) 2w. Nf3 *'
    const patch = merge(tree, input)
    expect(patch.actions).toHaveLength(3)
    expect(patch.branches).toHaveLength(1)
    expect(tree.getLineFullActions(0)).toEqual(main)
    expect(tree.getLine(1)?.actions).toHaveLength(2)
    expect(tree.getLine(2)?.parent).toEqual({ lineId: 1, beforeActionIndex: 1 })
    expect(tree.getActionComments(2, 0, 'after')[0]).toMatchObject({ text: 'idea', authorId: 'guest' })
    expect(tree.getMoveGlyphAnnotations(2, 0, 0)[0]).toMatchObject({ glyph: '!', authorId: 'guest' })
    expect(merge(tree, input)).toMatchObject({ actions: [], branches: [], annotations: [], position: null })
  })

  it('round trips markers by exported line number, not an internal branch ID', () => {
    const tree = RecordDocument.fromFiveDPGN('1w. e4 (1b. c5) 1b. e5 *')
    const branchId = tree.getLine(1)!.branchId
    tree.upsertAnnotation({
      id: 'old', type: 'marker', authorId: 'other', label: 'idea', color: '#123456',
      target: { type: 'square', branchId, m: 2, coord: { l: 0, t: 1, x: 4, y: 5 } },
    })
    const text = exportActionTree(tree.buildActionTree(), { studyAnnotations: tree.serializeFiveDPGNAnnotations() })
    const destination = RecordDocument.fromFiveDPGN('1w. e4 1b. e5 *')
    const patch = merge(destination, text)
    expect(patch.annotations).toHaveLength(1)
    expect(patch.annotations[0]).toMatchObject({
      type: 'marker', authorId: 'guest', label: 'idea', color: '#123456',
      target: { branchId: destination.getLine(1)!.branchId },
    })
    expect(merge(destination, text).annotations).toHaveLength(0)
  })

  it('adds annotations on existing nodes only once without changing the cursor', () => {
    const tree = RecordDocument.fromFiveDPGN('1w. e4 {old} *')
    const patch = merge(tree, '1w. e4 {old} {new} *')
    expect(patch).toMatchObject({ actions: [], position: null, annotations: [{ text: 'new' }] })
    expect(tree.serializeAnnotations()).toHaveLength(2)
  })
})
