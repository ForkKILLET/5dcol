import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Board, GameState, Multiverse, Piece, Player } from './index'
import * as FiveDPGN from './fiveDPGN'
import { formatPosition, parseAction, parseBestmove, parsePrincipalVariation } from './fiveDUCI'

const small = () => FiveDPGN.importGameState(`
[Size "5x5"]
[prnbk/3p*p*/5/P*P*3/KBNRP*:0:1:w]
*`)

describe('5DUCI position encoding', () => {
  it('sends the actual Turn Zero root, not an ambiguous startpos or annotated PGN', () => {
    const state = GameState.create()
    const encoded = formatPosition(state)

    expect(encoded).toBe(`position size 8x8 odd fen ${FiveDPGN.exportFEN(state.initialMultiverse).trim().split('\n').join(' ')}`)
    expect(encoded).toContain(':0:0:b]')
    expect(encoded).toContain(':0:1:w]')
    expect(encoded).toContain('P*P*P*P*P*P*P*P*')
    expect(encoded).not.toContain('[Board')
  })

  it('keeps real history and action boundaries in a many-timeline position', () => {
    const state = FiveDPGN.importGameState(readFileSync(new URL(
      '../../../test/fixtures/records/many-timelines-escape.5dpgn', import.meta.url,
    ), 'utf8'))
    const encoded = formatPosition(state)
    const history = encoded.split(' moves ')[1]
    const replayed = parsePrincipalVariation(history, GameState.create([], [], state.initialMultiverse))

    expect(replayed).toEqual(state.actions)
    expect(encoded).toContain('(-1T7)g5(-1T7)e6')
    expect(encoded.endsWith('(-2T7)d1(-2T7)h5 submit')).toBe(true)
    expect(history.split('submit')).toHaveLength(30)

    for (const response of [
      'bestmove (2T7)f8(2T6)g8',
      'bestmove (-1T7)f7e6 (2T7)d5(2T6)d3 (-2T7)d7(-1T7)e6',
    ]) {
      const action = parseBestmove(response, state)!
      const next = GameState.applyLegalAction(state, action)
      expect(Multiverse.isInCheck(next.multiverse, Player.B)).toBe(false)
      expect(next.player).toBe(Player.W)
    }
  })

  it('preserves even FEN labels while using dense integer LAN coordinates', () => {
    const state = FiveDPGN.importGameState(`
[Size "4x4"]
[kp*p*p*/4/4/NBRU:-0:1:b]
[nbru/4/4/KP*P*P*:0:1:w]
1w. b2
1b. (-0T1)d3 B>>(-0T1)b3
*`)
    const encoded = formatPosition(state)
    const history = encoded.split(' moves ')[1]

    expect(encoded.startsWith('position size 4x4 even fen ')).toBe(true)
    expect(encoded).toContain(':-0:1:b]')
    expect(history).toContain('(-1T1)d4(-1T1)d3')
    expect(history).not.toContain('(-0T')
    expect(parsePrincipalVariation(history, GameState.create([], [], state.initialMultiverse))).toEqual(state.actions)
  })

  it('encodes small-board ranks and explicitly marks queen promotions', () => {
    const root = FiveDPGN.importGameState('[Size "4x4"]\n[3k/P3/4/K3:0:1:w]\n*')
    const action = parseAction('(0T1)a3(0T1)a4Q', root)
    const next = GameState.applyLegalAction(root, action)

    expect(formatPosition(next).endsWith('moves (0T1)a3(0T1)a4Q submit')).toBe(true)
    const board = Multiverse.getBoard(next.multiverse, { l: 0, t: 1 }, Player.B)!
    expect(Board.getPiece({ x: 0, y: 0 }, board)).toBe(Piece.QW)
    expect(() => parseAction('(0T1)a3(0T1)a4N', root)).toThrow('Unsupported 5DUCI promotion')
  })

  it('preserves unmoved state, castling and en passant through full history', () => {
    for (const record of [
      '1. e4 / a6\n2. e5 / d5\n3. exd6',
      '1. g3 / g6\n2. Bg2 / Bg7\n3. Nf3 / c5\n4. O-O / Bf6',
    ]) {
      const state = FiveDPGN.importGameState(`[Board "Standard"]\n${record}\n*`)
      const encoded = formatPosition(state)
      expect(parsePrincipalVariation(encoded.split(' moves ')[1], GameState.create([], [], state.initialMultiverse)))
        .toEqual(state.actions)
    }
  })

  it('encodes fairy pieces without replacing them with standard pieces', () => {
    const state = FiveDPGN.importGameState('[Size "5x5"]\n[udscy/5/5/5/UDSCY:0:1:w]\n*')
    expect(formatPosition(state)).toContain('[udscy/5/5/5/UDSCY:0:1:w]')
  })
})

describe('5DUCI action validation', () => {
  it('accepts compact physical LAN as well as explicit target-board coordinates', () => {
    const state = GameState.create()
    expect(parseAction('(0T1)e2e4', state)).toEqual(parseAction('(0T1)e2(0T1)e4', state))
    expect(parseBestmove('bestmove (0T1)e2e4', state)?.moves).toHaveLength(1)
  })

  it('uses actual height and preserves first-move double advances away from the home rank', () => {
    const state = small()
    const action = parseAction('(0T1)a2(0T1)a4', state)
    expect(action.moves[0]).toEqual({
      from: { l: 0, t: 1, x: 0, y: 3 }, to: { l: 0, t: 1, x: 0, y: 1 },
    })
    expect(formatPosition(GameState.applyLegalAction(state, action)).endsWith('(0T1)a2(0T1)a4 submit')).toBe(true)
  })

  it('requires a complete action and does not mutate the original state on failure', () => {
    const state = FiveDPGN.importGameState('[Size "4x4"]\n[3k/4/4/K3:0:1:w]\n[3k/4/4/K3:1:1:w]\n*')
    const before = FiveDPGN.exportFEN(state.multiverse)
    expect(() => parseAction('(0T1)a1(0T1)b1', state)).toThrow('does not submit the present')
    expect(FiveDPGN.exportFEN(state.multiverse)).toBe(before)

    const action = parseAction('(0T1)a1(0T1)b1 (1T1)a1(1T1)b1', state)
    expect(action.moves).toHaveLength(2)
    expect(GameState.applyLegalAction(state, action).actionIndex).toBe(1)
  })

  it('rejects an action that submits the present but leaves its king in check', () => {
    const state = FiveDPGN.importGameState('[k3r3/8/8/8/8/8/4R3/4K3:0:1:w]\n*')
    expect(() => parseAction('(0T1)e2(0T1)f2', state)).toThrow('leaves the player in check')
  })

  it('rejects historical sources and duplicate use of a board in the same action', () => {
    const root = GameState.create()
    const first = parseAction('(0T1)e2(0T1)e4', root)
    const next = GameState.applyLegalAction(root, first)
    expect(() => parseAction('(0T0)e7(0T0)e5', next)).toThrow('timeline frontier')
    expect(() => parseAction('(0T1)e2(0T1)e4 (0T1)d2(0T1)d4', root)).toThrow('timeline frontier')
  })

  it.each([
    '', '(0T1)a2(0T1)a6', '(0T1)a2(0T1)f2', '(0T1)a2(0T1)a3N',
    '(0T1)a2(0T1)a3Q', '(0T1)a2(0T1)a3 junk', 'submit',
    '(-0T1)a2(0T1)a3', '(0T9007199254740993)a2(0T1)a3',
  ])('rejects malformed or unsupported engine output: %s', (text) => {
    expect(() => parseAction(text, small())).toThrow()
  })

  it('replays PV actions in order and rejects invalid action boundaries', () => {
    const state = GameState.create()
    const pv = '(0T1)e2(0T1)e4 submit (0T1)e7(0T1)e5'
    expect(parsePrincipalVariation(pv, state)).toHaveLength(2)
    expect(parsePrincipalVariation(`${pv} submit`, state)).toHaveLength(2)
    expect(parsePrincipalVariation('', state)).toEqual([])
    expect(() => parsePrincipalVariation('submit', state)).toThrow('empty action')
    expect(() => parsePrincipalVariation(`${pv} submit submit`, state)).toThrow('empty action')
  })

  it('treats nobestmove as no result, without declaring a terminal game', () => {
    const state = small()
    expect(parseBestmove('nobestmove', state)).toBeNull()
    expect(() => parseBestmove('bestmove', state)).toThrow()
    expect(() => parseBestmove('bestmove (none)', state)).toThrow()
    expect(GameState.findLegalAction(state)).not.toBeNull()
  })

  it('refuses pending positions without losing pending moves', () => {
    const state = GameState.create([], [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }])
    expect(() => formatPosition(state)).toThrow('pending moves')
    expect(() => parseAction('(0T1)e7(0T1)e5', state)).toThrow('pending')
    expect(state.pendingMoves).toHaveLength(1)
  })
})
