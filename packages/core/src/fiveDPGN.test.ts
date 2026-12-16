import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type Action, GameState, Multiverse, Player } from './index'
import * as FiveDPGN from './fiveDPGN'

const e3: Action = {
  moves: [{
    from: { l: 0, t: 1, x: 4, y: 6 },
    to: { l: 0, t: 1, x: 4, y: 5 },
  }],
}

describe('5DPGN action trees', () => {
  it('formats continuations from the committed player and action index without replaying their prefix', () => {
    const state = FiveDPGN.importGameState('1w. e3\n1b. e6\n2w. Nf3\n*')
    const base = GameState.create(state.actions.slice(0, 1), [], state.initialMultiverse)
    const options = { includeCheckMarkers: false }
    expect(FiveDPGN.formatContinuation(state.actions.slice(1), base, options))
      .toEqual(FiveDPGN.formatActions(state.actions, { ...options, initialMultiverse: state.initialMultiverse }).slice(1))
    expect(FiveDPGN.formatContinuation(state.actions.slice(1), base, options)[0].player).toBe('b')
  })

  it('imports the Kairos game with timeline hints without adding moves or variations', () => {
    const input = readFileSync(new URL('../../../test/fixtures/records/kairos-timeline-hints.5dpgn', import.meta.url), 'utf8')
    const game = FiveDPGN.parseGame(input)
    const state = FiveDPGN.gameStateFromParsedGame(game)
    expect(state.actions).toHaveLength(45)
    expect(state.actions[36]?.moves).toHaveLength(2)
    expect(state.actions[44]?.moves[0]?.from.l).toBe(Multiverse.parseLine('-2'))
    expect(game.tree).toEqual(FiveDPGN.parseActionTree(input.replace(/ \(>L-?\d+\)/g, '')))
    expect(FiveDPGN.parseActionTree(input.replace('(>L1)', '(>L+1)'))).toEqual(game.tree)
  })

  it('distinguishes jump hints from comments, glyphs and side variations', () => {
    const jump = '1. Nf3 / (0T1)Ng8>>(0T0)g6~!'
    const continuation = '(2. (-1T1)e4) 2. (-1T1)Nf3 *'
    const plain = FiveDPGN.parseGame(jump + ' {new line} ' + continuation)
    expect(FiveDPGN.parseGame(jump + ' {new line} (>L-1) (~T1) ' + continuation)).toEqual(plain)
    expect(FiveDPGN.parseGame(jump + '(>L-1)(~T1) {new line} ' + continuation)).toEqual(plain)
  })

  it.each(['1. (>L1) e4', '1. e4 (>L)', '1. e4 (>L1x)', '1. e4 (~T)'])('rejects misplaced or malformed hints: %s', input => {
    expect(() => FiveDPGN.parseGame(input)).toThrow()
  })

  it('imports the London study with time travel and nested branches', () => {
    const input = readFileSync(new URL('../../../test/fixtures/records/london.5dpgn', import.meta.url), 'utf8')
    const state = FiveDPGN.importGameState(input)
    const tree = FiveDPGN.parseActionTree(input)

    expect(state.actions).toHaveLength(35)
    expect(state.actions[32]?.moves[0]?.from.l).toBe(Multiverse.parseLine('-1'))
    expect(GameState.create(state.actions, [], state.initialMultiverse).multiverse).toEqual(state.multiverse)
    const exported = FiveDPGN.exportActionTree(tree, { initialMultiverse: state.initialMultiverse })
    expect(exported).not.toContain(FiveDPGN.RECOVERY_EXPORT_COMMENT)
    expect(exported).toContain('17w. (-1T11)d3h3')
    expect(FiveDPGN.parseActionTree(exported)).toEqual(tree)
  })

  it('keeps side variations before the mainline and supports nested branches', () => {
    const tree = FiveDPGN.parseActionTree(`
[Mode "5D"]
[Board "Standard"]

1w. e3
(1b. e6 {side line}
2w. Nf3
(2b. Nc6 {nested line})
2b. d5)
1b. c6
2w. Nf3
*
`)

    const afterE3 = tree.variations[0]?.subtree
    const sideLine = afterE3?.variations[0]
    const mainline = afterE3?.variations[1]
    const afterSideNf3 = sideLine?.subtree?.variations[0]?.subtree

    expect(afterE3?.variations).toHaveLength(2)
    expect(sideLine?.action.moves[0]?.to).toMatchObject({ x: 4, y: 2 })
    expect(sideLine?.commentsAfter).toEqual(['side line'])
    expect(mainline?.action.moves[0]?.to).toMatchObject({ x: 2, y: 2 })
    expect(afterSideNf3?.variations).toHaveLength(2)
    expect(afterSideNf3?.variations[0]?.commentsAfter).toEqual(['nested line'])
    expect(afterSideNf3?.variations[1]?.action.moves[0]?.to).toMatchObject({ x: 3, y: 3 })
  })

  it('imports the last variation at each position as the game-state mainline', () => {
    const state = FiveDPGN.importGameState(`
[Mode "5D"]
[Board "Standard"]

1w. e3
(1b. e6)
1b. c6
*
`)

    expect(state.actions).toHaveLength(2)
    expect(state.actions[1]?.moves[0]?.to).toMatchObject({ x: 2, y: 2 })
  })
})

describe('5DPGN recovery coordinates', () => {
  const recoveryComment = `{ ${FiveDPGN.RECOVERY_EXPORT_COMMENT} }`

  it('recovers legacy internal negative indices for both source and target boards', () => {
    const tree = FiveDPGN.parseActionTree(`
[4k3/8/8/8/8/8/8/4K3:-1:1:w]
${recoveryComment}
1w. (-2T1)e1(-2T1)d1
*
`)

    expect(tree.variations[0]?.action.moves[0]).toEqual({
      from: { l: Multiverse.parseLine('-1'), t: 1, x: 4, y: 7 },
      to: { l: Multiverse.parseLine('-1'), t: 1, x: 3, y: 7 },
    })
  })

  it('prefers valid display coordinates even when a legacy interpretation is also possible', () => {
    const tree = FiveDPGN.parseActionTree(`
[4k3/8/8/8/8/8/8/4K3:-0:1:w]
[4k3/8/8/8/8/8/8/4K3:-1:1:w]
${recoveryComment}
1w. (-1T1)e1(-1T1)d1
*
`)

    expect(tree.variations[0]?.action.moves[0]?.from.l).toBe(Multiverse.parseLine('-1'))
    expect(tree.variations[0]?.action.moves[0]?.to.l).toBe(Multiverse.parseLine('-1'))
  })

  it.each([
    { token: '(1T1)e2(1T1)e3', role: 'source', recovery: false },
    { token: '(0T1)e2(0T9)e3', role: 'target', recovery: false },
    { token: '(-99T1)e2(-99T1)e3', role: 'source', recovery: true },
  ])('reports a missing $role board for $token', ({ token, role, recovery }) => {
    expect(() => FiveDPGN.parseActionTree(`${recovery ? recoveryComment : ''}\n1w. ${token}\n*`))
      .toThrow(`Invalid 5dpgn move in action 1, move 1: "${token}" (${role} board does not exist)`)
  })

  it('does not reinterpret negative coordinates in ordinary PGN', () => {
    expect(() => FiveDPGN.parseActionTree(`
[4k3/8/8/8/8/8/8/4K3:-1:1:w]
1w. (-2T1)e1(-2T1)d1
*
`)).toThrow(/source board does not exist/)
  })
})

describe('5DPGN study metadata', () => {
  it('round-trips comment, glyph, and marker authors through study headers', () => {
    const tree: FiveDPGN.ActionTree = {
      variations: [{
        action: e3,
        commentsAfter: ['A useful waiting move.'],
        moveGlyphs: [['9']],
      }],
    }
    const annotations: FiveDPGN.StudyAnnotation[] = [
      {
        id: 'comment-1',
        type: 'comment',
        target: { type: 'action', lineId: 0, actionIndex: 0, position: 'after' },
        authorId: 'alice',
        text: 'A useful waiting move.',
        createdAt: 10,
        updatedAt: 20,
      },
      {
        id: 'glyph-1',
        type: 'glyph',
        target: { type: 'move', lineId: 0, actionIndex: 0, moveIndex: 0 },
        authorId: 'bob',
        glyph: '9',
      },
      {
        id: 'square-1',
        type: 'marker',
        target: {
          type: 'square',
          branchId: 'root',
          m: 2,
          coord: { l: 0, t: 1, x: 4, y: 5 },
        },
        authorId: 'alice',
        label: 'plan',
      },
      {
        id: 'arrow-1',
        type: 'marker',
        target: {
          type: 'arrow',
          branchId: 'root',
          from: { l: 0, t: 1, x: 4, y: 5 },
          fromPlayer: Player.B,
          to: { l: 0, t: 1, x: 4, y: 3 },
          toPlayer: Player.W,
        },
        authorId: 'bob',
      },
    ]

    const exported = FiveDPGN.exportActionTree(tree, {
      studyAnnotations: annotations,
      studyGlyphTemplates: [{ nag: 140, glyph: '9', color: '#1c71d8' }],
    })
    const parsedAnnotations = FiveDPGN.parseStudyAnnotations(exported)

    expect(exported.match(/\[5DStudy_Member /g)).toHaveLength(2)
    expect(exported).toContain('[5DStudy_CommentMeta ')
    expect(exported).toContain('[5DStudy_GlyphMeta ')
    expect(exported).toContain('[5DStudy_Square ')
    expect(exported).toContain('[5DStudy_Arrow ')
    expect(FiveDPGN.parseStudyGlyphTemplates(exported)).toEqual([
      { nag: 140, glyph: '9', color: '#1c71d8' },
    ])
    expect(parsedAnnotations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'comment',
        authorId: 'alice',
        text: 'A useful waiting move.',
        target: { type: 'action', lineId: 0, actionIndex: 0, position: 'after' },
      }),
      expect.objectContaining({
        type: 'glyph',
        authorId: 'bob',
        glyph: '9',
        target: { type: 'move', lineId: 0, actionIndex: 0, moveIndex: 0 },
      }),
      expect.objectContaining({
        type: 'marker',
        authorId: 'alice',
        label: 'plan',
        target: expect.objectContaining({
          type: 'square',
          branchId: 'root',
          m: 2,
          coord: { l: 0, t: 1, x: 4, y: 5 },
        }),
      }),
      expect.objectContaining({
        type: 'marker',
        authorId: 'bob',
        target: expect.objectContaining({
          type: 'arrow',
          branchId: 'root',
          from: { l: 0, t: 1, x: 4, y: 5 },
          fromPlayer: Player.B,
          to: { l: 0, t: 1, x: 4, y: 3 },
          toPlayer: Player.W,
        }),
      }),
    ]))
  })

  it('ignores study headers without the supported version marker', () => {
    const annotations = FiveDPGN.parseStudyAnnotations(`
[5DStudy_Member "{id: 'alice'}"]
[5DStudy_Square "{author: 0, branch: 'root', at: '(0M2)e3'}"]

*
`)

    expect(annotations).toEqual([])
  })
})
