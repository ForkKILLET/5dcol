import { Board, GameState, Line, Multiverse, Piece, Pieces, type Action, type BoardSize, type Coord, type Move } from './index'
import { exportFEN } from './fiveDPGN'

interface PositionContext {
  size: BoardSize
  even: boolean
}

const getContext = (multiverse: Multiverse): PositionContext => {
  let size: BoardSize | undefined
  for (const [, line] of Multiverse.getLineEntries(multiverse)) {
    if (! line) continue
    for (const [, board] of Line.getBoardEntries(line)) {
      if (! board) continue
      const current = Board.getSize(board)
      if (size && (size.width !== current.width || size.height !== current.height)) {
        throw new Error('5DUCI requires a uniform board size')
      }
      size = current
    }
  }
  if (! size) throw new Error('Cannot encode an empty multiverse')
  if (! Number.isSafeInteger(size.width) || size.width < 1 || size.width > 26
    || ! Number.isSafeInteger(size.height) || size.height < 1) {
    throw new Error('Unsupported 5DUCI board size')
  }
  return { size, even: Multiverse.hasNegativeZeroLine(multiverse) }
}

const assertCoord = (coord: Coord, { size }: PositionContext): void => {
  Multiverse.normalizeLine(coord.l)
  if (![coord.l, coord.t, coord.x, coord.y].every(Number.isSafeInteger)
    || coord.t < 0
    || coord.x < 0 || coord.x >= size.width || coord.y < 0 || coord.y >= size.height) {
    throw new Error('Invalid 5DUCI coordinate')
  }
}

const formatCoord = (coord: Coord, context: PositionContext): string => {
  assertCoord(coord, context)
  if (! context.even && coord.l === Multiverse.BLACK_ZERO_LINE) {
    throw new Error('An odd layout cannot address -0L')
  }
  // LAN uses dense internal indices, unlike the signed display labels in FEN.
  const l = ! context.even && coord.l < 0 ? coord.l + 1 : coord.l
  return `(${l}T${coord.t})${String.fromCharCode(97 + coord.x)}${context.size.height - coord.y}`
}

const isPromotion = (move: Move, state: GameState): boolean => {
  const board = Multiverse.getBoard(state.multiverseCommitted, move.from, state.player)
  if (! board) throw new Error('Missing 5DUCI source board')
  const piece = Board.getPiece(move.from, board)
  return piece !== Piece.E && Pieces.promotePawn(piece, move.to, Board.getSize(board)) !== piece
}

/** Encode an explicit root and its ordered action path, never UI PGN or startpos. */
export const formatPosition = (state: GameState): string => {
  if (state.pendingMoves.length > 0) throw new Error('Cannot encode a position with pending moves')
  const context = getContext(state.initialMultiverse)
  const { width, height } = context.size
  const parts = [`position size ${width}x${height} ${context.even ? 'even' : 'odd'} fen`, exportFEN(state.initialMultiverse).trim().split('\n').join(' ')]
  if (state.actions.length > 0) {
    parts.push('moves')
    for (const [index, action] of state.actions.entries()) {
      if (action.moves.length === 0) throw new Error('Cannot encode an empty action')
      // Historical boards are immutable and remain accessible in the final multiverse.
      const source = { ...state, player: index % 2 }
      for (const move of action.moves) {
        const from = formatCoord(move.from, context)
        const to = formatCoord(move.to, context)
        parts.push(`${from}${to}${isPromotion(move, source) ? 'Q' : ''}`)
      }
      parts.push('submit')
    }
  }
  return parts.join(' ')
}

const parseCoord = (line: string, turn: string, file: string, rank: string, context: PositionContext): Coord => {
  if (/^-0+$/.test(line)) throw new Error('5DUCI LAN uses integer indices, not signed zero labels')
  const l = Number(line)
  if (! Number.isSafeInteger(l)) throw new Error('Invalid 5DUCI line index')
  const coord = {
    l: ! context.even && l < 0 ? l - 1 : l,
    t: Number(turn),
    x: file.charCodeAt(0) - 97,
    y: context.size.height - Number(rank),
  }
  assertCoord(coord, context)
  return coord
}

const decodeAction = (tokens: string[], state: GameState, context: PositionContext): { action: Action, next: GameState } => {
  const moves: Move[] = tokens.map(token => {
    const match = /^\((-?\d+)T(\d+)\)([a-z])(\d+)(?:\((-?\d+)T(\d+)\))?([a-z])(\d+)([a-zA-Z])?$/.exec(token)
    if (! match) throw new Error(`Invalid 5DUCI move "${token}"`)
    const move = {
      from: parseCoord(match[1], match[2], match[3], match[4], context),
      to: parseCoord(match[5] ?? match[1], match[6] ?? match[2], match[7], match[8], context),
    }
    const promotion = match[9]?.toUpperCase()
    if (promotion && promotion !== 'Q') throw new Error(`Unsupported 5DUCI promotion "${promotion}"`)
    if (promotion && ! isPromotion(move, state)) throw new Error('Unexpected 5DUCI promotion suffix')
    return move
  })
  const action = { moves }
  return { action, next: GameState.applyLegalAction(state, action) }
}

/** Decode and validate a complete multi-board action, not just individual targets. */
export const parseAction = (text: string, state: GameState): Action => (
  decodeAction(text.trim() ? text.trim().split(/\s+/) : [], state, getContext(state.initialMultiverse)).action
)

/** No best move is an engine result, not authoritative proof of mate/stalemate. */
export const parseBestmove = (text: string, state: GameState): Action | null => {
  const line = text.trim()
  if (line === 'nobestmove') return null
  const match = /^bestmove\s+(.+)$/.exec(line)
  if (! match) throw new Error('Invalid 5DUCI bestmove response')
  return parseAction(match[1], state)
}

/** PV actions are separated by submit; a trailing submit is optional. */
export const parsePrincipalVariation = (text: string, state: GameState): Action[] => {
  const context = getContext(state.initialMultiverse)
  const actions: Action[] = []
  let tokens: string[] = []
  const submit = () => {
    const { action, next } = decodeAction(tokens, state, context)
    actions.push(action)
    state = next
    tokens = []
  }
  for (const token of text.trim() ? text.trim().split(/\s+/) : []) {
    if (token === 'submit') submit()
    else tokens.push(token)
  }
  if (tokens.length > 0) submit()
  return actions
}
