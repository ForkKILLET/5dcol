import { create } from 'mutative'

// Constants

export enum Player {
  W = 0,
  B = 1,
}

export enum Piece {
  E   = 0x00,

  PW  = 0x01,
  RW  = 0x02,
  NW  = 0x03,
  BW  = 0x04,
  QW  = 0x05,
  KW  = 0x06,
  UW  = 0x07,
  DW  = 0x08,
  SW  = 0x09,
  WW  = 0x0a,
  CW  = 0x0b,
  YW  = 0x0c,
  
  PB  = 0x10,
  RB  = 0x12,
  NB  = 0x13,
  BB  = 0x14,
  QB  = 0x15,
  KB  = 0x16,
  UB  = 0x17,
  DB  = 0x18,
  SB  = 0x19,
  WB  = 0x1a,
  CB  = 0x1b,
  YB  = 0x1c,
}

export interface BoardSize {
  width: number
  height: number
}

export const STANDARD_BOARD_SIZE: BoardSize = {
  width: 8,
  height: 8,
}

// Hierarchy

export interface Board {
  width: number
  height: number
  pieces: Piece[][]
  unmoved?: boolean[][]

  canCastleQW: boolean
  canCastleKW: boolean
  canCastleQB: boolean
  canCastleKB: boolean

  createdBy: Move | null
  createdByPlayer: Player | null
  createdByRole: 'both' | 'source' | 'target' | null
  createdByOrder: number | null
}

export interface Line {
  boards: Board[]

  mStart: number
}


export interface Multiverse {
  lines: Line[]

  lOffset: number
  lFurthestB: number
  lFurthestW: number
  lastMove: Move | null
}

export interface Present {
  m: number
  lines: number[]
}

export interface TimelineStatus {
  mandatory: number[]
  optional: number[]
  unplayable: number[]
}

export namespace Multiverse {
  export const BLACK_ZERO_LINE = -1

  export const normalizeLine = (l: number): number => {
    if (l === 0 && 1 / l === Number.NEGATIVE_INFINITY) {
      throw new Error('Negative zero is not a valid internal line index')
    }
    return l
  }

  export const isSameLine = (p: number, q: number): boolean => (
    normalizeLine(p) === normalizeLine(q)
  )

  export const lineToIndexOffset = (l: number): number => normalizeLine(l)

  export const indexOffsetToLine = (offset: number): number => offset

  export const lineKey = (l: number): string => (
    String(normalizeLine(l))
  )

  export const compareLines = (p: number, q: number): number => (
    normalizeLine(p) - normalizeLine(q)
  )

  export const addLineDelta = (multiverse: Multiverse, l: number, delta: number): number => {
    const offset = normalizeLine(l)
    let target = offset + delta
    if (! hasNegativeZeroLine(multiverse)) {
      if (delta < 0 && offset >= 0 && target <= BLACK_ZERO_LINE) target -= 1
      else if (delta > 0 && offset < BLACK_ZERO_LINE && target >= BLACK_ZERO_LINE) target += 1
    }
    return target
  }

  export const formatLine = (l: number): string => (
    normalizeLine(l) === BLACK_ZERO_LINE
      ? '-0'
      : String(normalizeLine(l) < BLACK_ZERO_LINE ? normalizeLine(l) + 1 : normalizeLine(l))
  )

  export const parseLine = (value: string): number => {
    if (! /^[+-]?\d+$/.test(value)) throw new Error(`Invalid line "${value}"`)
    if (/^-0+$/.test(value)) return BLACK_ZERO_LINE
    const displayLine = Number(value)
    return displayLine < 0 ? displayLine - 1 : displayLine
  }

  export const formatLineLabel = (l: number): string => (
    `${normalizeLine(l) >= 0 ? '+' : ''}${formatLine(l)}L`
  )

  export const hasNegativeZeroLine = (multiverse: Multiverse): boolean => (
    Boolean(multiverse.lines[multiverse.lOffset + BLACK_ZERO_LINE])
  )

  export const lineFromSideRank = (
    multiverse: Multiverse,
    player: Player,
    rank: number,
  ): number => {
    if (rank === 0) return 0
    if (player === Player.W) return hasNegativeZeroLine(multiverse) ? rank - 1 : rank
    return hasNegativeZeroLine(multiverse) ? -rank : -(rank + 1)
  }

  const getLineSideRank = (
    multiverse: Multiverse,
    l: number,
  ): number => {
    const line = normalizeLine(l)
    if (line > 0) return line + (hasNegativeZeroLine(multiverse) ? 1 : 0)
    if (line === 0) return hasNegativeZeroLine(multiverse) ? 1 : 0
    return hasNegativeZeroLine(multiverse) ? -line : -line - 1
  }

  const getLineStorageIndex = (multiverse: Multiverse, l: number): number => (
    multiverse.lOffset + normalizeLine(l)
  )

  export const expand = (multiverse: Multiverse) => {
    const { lOffset: l0 } = multiverse
    multiverse.lOffset += l0
    multiverse.lFurthestB += l0
    multiverse.lFurthestW += l0
    multiverse.lines.splice(0, 0, ...Array(l0))
  }

  export function * getLineEntries(multiverse: Multiverse) {
    for (let n = multiverse.lFurthestB; n <= multiverse.lFurthestW; n ++) {
      yield [indexOffsetToLine(n - multiverse.lOffset), multiverse.lines[n]] as const
    }
  }

  export const getLine = (multiverse: Multiverse, l: number): Line => {
    return multiverse.lines[getLineStorageIndex(multiverse, l)]
  }

  export const getLBoundaries = ({ lOffset, lFurthestB, lFurthestW }: Multiverse): [number, number] => [
    indexOffsetToLine(lFurthestB - lOffset),
    indexOffsetToLine(lFurthestW - lOffset),
  ]

  export const getInitialLBoundaries = (): [number, number] => [0, 0]

  export const getActiveLBoundaries = (
    multiverse: Multiverse,
  ): [number, number] => {
    const whiteCount = Multiverse.getCreatedTimelineCount(multiverse, Player.W)
    const blackCount = Multiverse.getCreatedTimelineCount(multiverse, Player.B)
    const activeBlackRank = blackCount > whiteCount + 1 ? whiteCount + 1 : blackCount
    const activeWhiteRank = whiteCount > blackCount + 1 ? blackCount + 1 : whiteCount
    return [
      lineFromSideRank(multiverse, Player.B, activeBlackRank),
      lineFromSideRank(multiverse, Player.W, activeWhiteRank),
    ]
  }

  export const getNewLineIndex = (
    multiverse: Multiverse,
    player: Player,
  ): number => {
    return lineFromSideRank(multiverse, player, Multiverse.getCreatedTimelineCount(multiverse, player) + 1)
  }

  export const getTimelineEnd = (
    multiverse: Multiverse,
    l: number,
  ): { m: number, t: number, player: Player } | null => {
    const line = Multiverse.getLine(multiverse, l)
    if (! line) return null

    const m = Line.getLatestBoardIndex(line)
    if (m === null) return null

    const player = m % 2
    return { m, t: Coord.turn(m, player), player }
  }

  export const getActiveTimelineCount = (
    multiverse: Multiverse,
    player: Player,
  ): number => {
    const ownCount = Multiverse.getCreatedTimelineCount(multiverse, player)
    const opponentCount = Multiverse.getCreatedTimelineCount(
      multiverse,
      player === Player.W ? Player.B : Player.W,
    )
    return Math.min(ownCount, opponentCount + 1) + 1
  }

  export const getCreatedTimelineCount = (
    multiverse: Multiverse,
    player: Player,
  ): number => {
    let count = 0
    for (const [l, line] of Multiverse.getLineEntries(multiverse)) {
      if (! line) continue
      if (Multiverse.getLinePlayerForMultiverse(multiverse, l) === player) count += 1
    }
    return count
  }

  export const getLinePlayer = (l: number): Player | null => {
    const line = normalizeLine(l)
    if (line > 0) return Player.W
    if (line < 0) return Player.B
    return null
  }

  export const getLinePlayerForMultiverse = (multiverse: Multiverse, l: number): Player | null => {
    const line = normalizeLine(l)
    if (line === 0 && hasNegativeZeroLine(multiverse)) return Player.W
    return getLinePlayer(line)
  }

  export const isInactiveLine = (
    multiverse: Multiverse,
    l: number,
  ): boolean => {
    const player = Multiverse.getLinePlayerForMultiverse(multiverse, l)
    if (player === null) return false

    const ownCount = Multiverse.getCreatedTimelineCount(multiverse, player)
    const opponentCount = Multiverse.getCreatedTimelineCount(
      multiverse,
      player === Player.W ? Player.B : Player.W,
    )
    return getLineSideRank(multiverse, l) > opponentCount + 1 && ownCount > opponentCount + 1
  }

  export const canCreateActiveTimeline = (
    multiverse: Multiverse,
    player: Player,
  ): boolean => {
    const ownCount = Multiverse.getCreatedTimelineCount(multiverse, player)
    const opponentCount = Multiverse.getCreatedTimelineCount(
      multiverse,
      player === Player.W ? Player.B : Player.W,
    )
    return ownCount <= opponentCount
  }

  export const getActiveLineEntries = function * (
    multiverse: Multiverse,
    _player: Player,
  ) {
    for (const [l, line] of Multiverse.getLineEntries(multiverse)) {
      if (! line) continue
      if (Multiverse.isInactiveLine(multiverse, l)) continue
      if (Line.getLatestBoardIndex(line) === null) continue
      yield [l, line] as const
    }
  }

  export const getPresent = (
    multiverse: Multiverse,
    player: Player,
  ): Present | null => {
    let mMin: number | null = null
    const lines: number[] = []

    for (const [l, line] of Multiverse.getActiveLineEntries(multiverse, player)) {
      const m = Line.getLatestBoardIndex(line)
      if (m === null) continue

      if (mMin === null || m < mMin) {
        mMin = m
        lines.length = 0
        lines.push(l)
      }
      else if (m === mMin) {
        lines.push(l)
      }
    }

    if (mMin === null) return null
    return { m: mMin, lines }
  }

  export const getPresentPlayer = (present: Present): Player => (
    present.m % 2
  )

  export const hasSubmittedPresentMoves = (multiverse: Multiverse, player: Player): boolean => {
    const present = Multiverse.getPresent(multiverse, player)
    return present !== null && Multiverse.getPresentPlayer(present) !== player
  }

  export const isPresentBoard = (
    multiverse: Multiverse,
    player: Player,
    { l, t }: CoordTimelike,
  ): boolean => {
    const present = Multiverse.getPresent(multiverse, player)
    return present !== null
      && present.m === t
      && present.lines.some(line => Multiverse.isSameLine(line, l))
  }

  export const getTimelineStatus = (
    multiverse: Multiverse,
    player: Player,
    presentM = Multiverse.getPresent(multiverse, player)?.m ?? null,
  ): TimelineStatus => {
    const status: TimelineStatus = {
      mandatory: [],
      optional: [],
      unplayable: [],
    }
    const [activeMin, activeMax] = Multiverse.getActiveLBoundaries(multiverse)

    for (const [l, line] of Multiverse.getLineEntries(multiverse)) {
      if (! line) continue

      const m = Line.getLatestBoardIndex(line)
      if (m === null) {
        status.unplayable.push(l)
        continue
      }

      const endPlayer = m % 2
      const isInActiveRange = l >= activeMin && l <= activeMax
      if (isInActiveRange && m === presentM && endPlayer === player) {
        status.mandatory.push(l)
      }
      else if (endPlayer === player) {
        status.optional.push(l)
      }
      else {
        status.unplayable.push(l)
      }
    }

    return status
  }
}

export namespace Line {
  export const getBoardEntries = function * (line: Line) {
    for (let m = line.mStart; m < line.boards.length; m ++) {
      yield [m, line.boards[m]] as const
    }
  }

  export const getLatestBoardIndex = (line: Line): number | null => {
    for (let m = line.boards.length - 1; m >= line.mStart; m --) {
      if (line.boards[m]) return m
    }
    return null
  }
}

export namespace Board {
  export const clone = ({ pieces, unmoved, ...misc }: Board): Board => {
    const size = Board.getSize({ ...misc, pieces, unmoved })
    return {
      ...misc,
      width: size.width,
      height: size.height,
      pieces: pieces.map(row => row.slice()),
      unmoved: cloneUnmovedMask(pieces, unmoved),
    }
  }

  export const getSize = ({ width, height, pieces }: Board): BoardSize => ({
    width: width ?? pieces.length,
    height: height ?? pieces[0]?.length ?? 0,
  })

  export const isInBoard = (coord: CoordSpacelike, board: Board): boolean => (
    Coord.isInBoard(coord, Board.getSize(board))
  )

  export const createUnmovedMask = (
    pieces: Piece[][],
    isUnmoved: (piece: Piece, x: number, y: number) => boolean,
  ): boolean[][] => pieces.map((column, x) => column.map((piece, y) => isUnmoved(piece, x, y)))

  export const isUnmoved = ({ x, y }: CoordSpacelike, board: Board): boolean => (
    board.unmoved?.[x]?.[y] ?? false
  )

  export const setUnmoved = ({ x, y }: CoordSpacelike, board: Board, unmoved: boolean): void => {
    if (! Board.isInBoard({ x, y }, board)) return
    board.unmoved ??= createEmptyUnmovedMask(Board.getSize(board))
    board.unmoved[x]![y] = unmoved
  }

  export function * spacelikes(board: Board) {
    yield * Coord.spacelikes(Board.getSize(board))
  }

  const cloneUnmovedMask = (pieces: Piece[][], unmoved: boolean[][] | undefined): boolean[][] => (
    pieces.map((column, x) => column.map((piece, y) => unmoved?.[x]?.[y] ?? Pieces.isPawnlike(piece)))
  )

  const createEmptyUnmovedMask = ({ width, height }: BoardSize): boolean[][] => (
    Array.from({ length: width }, () => Array.from({ length: height }, () => false))
  )
}

// Coordinates

export interface CoordTimelike {
  t: number
  l: number
}

export interface CoordSpacelike {
  x: number
  y: number
}

export interface Coord extends CoordTimelike, CoordSpacelike {}

export namespace Coord {
  export const time = (turn: number, player: Player): number => (
    turn * 2 + player
  )

  export const boardIndex = (coord: CoordTimelike, player: Player): number => (
    Coord.time(coord.t, player)
  )

  export const turn = (time: number, player: Player): number => (
    (time - player) / 2
  )

  export const isSameBoard = (p: CoordTimelike, q: CoordTimelike) => (
    Multiverse.isSameLine(p.l, q.l) && p.t === q.t
  )

  export const isSameSpace = (p: CoordSpacelike, q: CoordSpacelike) => p.x === q.x && p.y === q.y

  export const isSame = (p: Coord, q: Coord) => (
    Coord.isSameBoard(p, q) && Coord.isSameSpace(p, q)
  )

  export const isInBoard = (
    { x, y }: CoordSpacelike,
    { width, height }: BoardSize = STANDARD_BOARD_SIZE,
  ): boolean => (
    x >= 0 && x < width && y >= 0 && y < height
  )

  export const isFreshBoard = ({ l, t }: CoordTimelike, multiverse: Multiverse, player: Player) => {
    const line = Multiverse.getLine(multiverse, l)
    return Coord.time(t, player) + 1 === line.boards.length
  }

  export function * spacelikes({ width, height }: BoardSize = STANDARD_BOARD_SIZE) {
    for (let x = 0; x < width; x ++) {
      for (let y = 0; y < height; y ++) {
        yield [x, y] as const
      }
    }
  }
}

export namespace Pieces {
  export const getPlayer = (piece: Piece): Player | null => {
    if (piece === Piece.E) return null
    return piece < 0x10 ? Player.W : Player.B
  }

  export const isRoyal = (piece: Piece): boolean => (
    piece === Piece.KW || piece === Piece.KB
    || piece === Piece.YW || piece === Piece.YB
  )

  export const isPawnlike = (piece: Piece): boolean => (
    piece === Piece.PW || piece === Piece.PB
    || piece === Piece.WW || piece === Piece.WB
  )

  export const promotePawn = (
    piece: Piece,
    to: CoordSpacelike,
    { height }: BoardSize = STANDARD_BOARD_SIZE,
  ): Piece => {
    if (piece === Piece.PW && to.y === 0) return Piece.QW
    if (piece === Piece.PB && to.y === height - 1) return Piece.QB
    if (piece === Piece.WW && to.y === 0) return Piece.QW
    if (piece === Piece.WB && to.y === height - 1) return Piece.QB
    return piece
  }
}

export namespace Players {
  export const opponent = (player: Player): Player => (
    player === Player.W ? Player.B : Player.W
  )
}

interface Coord4Delta {
  x: number
  y: number
  t: number
  l: number
}

// Initialization

export namespace Board {
  export const createInitial = (): Board => {
    const pieces = [
      [Piece.RB, Piece.PB, Piece.E, Piece.E, Piece.E, Piece.E, Piece.PW, Piece.RW],
      [Piece.NB, Piece.PB, Piece.E, Piece.E, Piece.E, Piece.E, Piece.PW, Piece.NW],
      [Piece.BB, Piece.PB, Piece.E, Piece.E, Piece.E, Piece.E, Piece.PW, Piece.BW],
      [Piece.QB, Piece.PB, Piece.E, Piece.E, Piece.E, Piece.E, Piece.PW, Piece.QW],
      [Piece.KB, Piece.PB, Piece.E, Piece.E, Piece.E, Piece.E, Piece.PW, Piece.KW],
      [Piece.BB, Piece.PB, Piece.E, Piece.E, Piece.E, Piece.E, Piece.PW, Piece.BW],
      [Piece.NB, Piece.PB, Piece.E, Piece.E, Piece.E, Piece.E, Piece.PW, Piece.NW],
      [Piece.RB, Piece.PB, Piece.E, Piece.E, Piece.E, Piece.E, Piece.PW, Piece.RW],
    ]
    return {
      width: STANDARD_BOARD_SIZE.width,
      height: STANDARD_BOARD_SIZE.height,
      pieces,
      unmoved: Board.createUnmovedMask(pieces, piece => piece !== Piece.E),
      canCastleQW: true,
      canCastleKW: true,
      canCastleQB: true,
      canCastleKB: true,
      createdBy: null,
      createdByPlayer: null,
      createdByRole: null,
      createdByOrder: null,
    }
  }
}

export namespace Line {
  export const createInitial = (): Line => {
    const boards: Board[] = []
    boards[1] = Board.createInitial()
    boards[2] = Board.createInitial()
    return {
      boards,
      mStart: 1,
    }
  }
}

export namespace Multiverse {
  export const LINE_OFFSET_INITIAL = 128

  export const createInitial = (): Multiverse => {
    const lines: Line[] = []
    const lOffset = LINE_OFFSET_INITIAL
    lines[lOffset] = Line.createInitial()
    return {
      lines,
      lOffset,
      lFurthestB: lOffset,
      lFurthestW: lOffset,
      lastMove: null,
    }
  }
}

// Action

export interface Move {
  from: Coord
  to: Coord
}

export interface Action {
  moves: Move[]
  clock?: ActionClock
}

export interface ActionClock {
  elapsedMs: number
  totalMs: number
}

export namespace Move {
  export const isSame = (p: Move, q: Move) => (
    Coord.isSame(p.from, q.from) && Coord.isSame(p.to, q.to)
  )

  export const isSameList = (p: readonly Move[], q: readonly Move[]) => (
    p.length === q.length && p.every((move, index) => Move.isSame(move, q[index]!))
  )
}

export namespace Action {
  export const isSame = (p: Action, q: Action) => Move.isSameList(p.moves, q.moves)
}

export namespace Board {
  export const getPiece = ({ x, y }: CoordSpacelike, board: Board): Piece => (
    board.pieces[x]?.[y] ?? Piece.E
  )

  export const setPiece = ({ x, y }: CoordSpacelike, board: Board, piece: Piece): void => {
    if (! Board.isInBoard({ x, y }, board)) return
    board.pieces[x][y] = piece
    Board.setUnmoved({ x, y }, board, false)
  }

  const addTarget = (
    targets: CoordSpacelike[],
    board: Board,
    player: Player,
    target: CoordSpacelike,
  ): boolean => {
    if (! Board.isInBoard(target, board)) return false

    const targetPiece = Board.getPiece(target, board)
    if (Pieces.getPlayer(targetPiece) === player) return false

    targets.push(target)
    return targetPiece === Piece.E
  }

  const addSlidingTargets = (
    targets: CoordSpacelike[],
    board: Board,
    player: Player,
    from: CoordSpacelike,
    directions: CoordSpacelike[],
  ): void => {
    for (const direction of directions) {
      for (
        let target = { x: from.x + direction.x, y: from.y + direction.y };
        Board.isInBoard(target, board);
        target = { x: target.x + direction.x, y: target.y + direction.y }
      ) {
        if (! addTarget(targets, board, player, target)) break
      }
    }
  }

  export interface MoveTargetContext2D {
    canPawnDoubleMove?: boolean
    previousBoard: Board | null
  }

  export const getMoveTargets2D = (
    board: Board,
    from: CoordSpacelike,
    context?: MoveTargetContext2D,
  ): CoordSpacelike[] => {
    if (! Board.isInBoard(from, board)) return []

    const piece = Board.getPiece(from, board)
    const player = Pieces.getPlayer(piece)
    if (player === null) return []

    const size = Board.getSize(board)
    const targets: CoordSpacelike[] = []
    const addStep = (dx: number, dy: number) => {
      addTarget(targets, board, player, { x: from.x + dx, y: from.y + dy })
    }
    const addPawnTargets = (
      direction: number,
      startRank: number,
      opponent: Player,
    ) => {
      const canDoubleMove = context?.canPawnDoubleMove ?? from.y === startRank
      const forward = { x: from.x, y: from.y + direction }
      if (Board.isInBoard(forward, board) && Board.getPiece(forward, board) === Piece.E) {
        targets.push(forward)
        const doubleForward = { x: from.x, y: from.y + direction * 2 }
        if (
          canDoubleMove
          && Board.isInBoard(doubleForward, board)
          && Board.getPiece(doubleForward, board) === Piece.E
        ) {
          targets.push(doubleForward)
        }
      }
      for (const dx of [-1, 1]) {
        const target = { x: from.x + dx, y: from.y + direction }
        if (! Board.isInBoard(target, board)) continue
        if (Pieces.getPlayer(Board.getPiece(target, board)) === opponent) targets.push(target)
      }
      addEnPassantTarget(targets, board, from, player, context)
    }
    const addBrawnCaptureTargets = () => {
      for (const [dx, dy] of [
        [1, 1], [1, -1], [-1, 1], [-1, -1],
      ] as const) {
        const target = { x: from.x + dx, y: from.y + dy }
        if (! Board.isInBoard(target, board)) continue
        if (Pieces.getPlayer(Board.getPiece(target, board)) === Players.opponent(player)) {
          if (! targets.some(existing => Coord.isSameSpace(existing, target))) targets.push(target)
        }
      }
    }

    switch (piece) {
      case Piece.WW:
        addBrawnCaptureTargets()
        addPawnTargets(-1, size.height - 2, Player.B)
        break
      case Piece.WB:
        addBrawnCaptureTargets()
        addPawnTargets(1, 1, Player.W)
        break
      case Piece.PW:
        addPawnTargets(-1, size.height - 2, Player.B)
        break
      case Piece.PB:
        addPawnTargets(1, 1, Player.W)
        break
      case Piece.RW:
      case Piece.RB:
      case Piece.SW:
      case Piece.SB:
        addSlidingTargets(targets, board, player, from, [
          { x: 1, y: 0 },
          { x: -1, y: 0 },
          { x: 0, y: 1 },
          { x: 0, y: -1 },
        ])
        if (piece === Piece.RW || piece === Piece.RB) break
        // Princess also moves diagonally.
        addSlidingTargets(targets, board, player, from, [
          { x: 1, y: 1 },
          { x: 1, y: -1 },
          { x: -1, y: 1 },
          { x: -1, y: -1 },
        ])
        break
      case Piece.NW:
      case Piece.NB:
        for (const [dx, dy] of [
          [1, 2], [2, 1], [-1, 2], [-2, 1],
          [1, -2], [2, -1], [-1, -2], [-2, -1],
        ] as const) addStep(dx, dy)
        break
      case Piece.BW:
      case Piece.BB:
        addSlidingTargets(targets, board, player, from, [
          { x: 1, y: 1 },
          { x: 1, y: -1 },
          { x: -1, y: 1 },
          { x: -1, y: -1 },
        ])
        break
      case Piece.QW:
      case Piece.QB:
      case Piece.YW:
      case Piece.YB:
        addSlidingTargets(targets, board, player, from, [
          { x: 1, y: 0 },
          { x: -1, y: 0 },
          { x: 0, y: 1 },
          { x: 0, y: -1 },
          { x: 1, y: 1 },
          { x: 1, y: -1 },
          { x: -1, y: 1 },
          { x: -1, y: -1 },
        ])
        break
      case Piece.KW:
      case Piece.KB:
      case Piece.CW:
      case Piece.CB:
        for (const [dx, dy] of [
          [1, 0], [-1, 0], [0, 1], [0, -1],
          [1, 1], [1, -1], [-1, 1], [-1, -1],
        ] as const) addStep(dx, dy)
        if (piece === Piece.KW || piece === Piece.KB) addCastlingTargets(targets, board, piece)
        break
    }

    return targets
  }

  export const isSquareUnderAttack = (
    board: Board,
    square: CoordSpacelike,
    attacker: Player,
  ): boolean => {
    const attackerPawn = attacker === Player.W ? Piece.PW : Piece.PB
    const attackerKnight = attacker === Player.W ? Piece.NW : Piece.NB
    const attackerBishop = attacker === Player.W ? Piece.BW : Piece.BB
    const attackerRook = attacker === Player.W ? Piece.RW : Piece.RB
    const attackerQueen = attacker === Player.W ? Piece.QW : Piece.QB
    const attackerPrincess = attacker === Player.W ? Piece.SW : Piece.SB
    const attackerBrawn = attacker === Player.W ? Piece.WW : Piece.WB
    const attackerCommonKing = attacker === Player.W ? Piece.CW : Piece.CB
    const attackerRoyalQueen = attacker === Player.W ? Piece.YW : Piece.YB
    const attackerKing = attacker === Player.W ? Piece.KW : Piece.KB

    const pawnY = square.y - getPawnDirection(attacker)
    for (const dx of [-1, 1]) {
      const pawn = { x: square.x + dx, y: pawnY }
      if (Board.isInBoard(pawn, board) && [attackerPawn, attackerBrawn].includes(Board.getPiece(pawn, board))) return true
    }

    for (const [dx, dy] of [
      [1, 2], [2, 1], [-1, 2], [-2, 1],
      [1, -2], [2, -1], [-1, -2], [-2, -1],
    ] as const) {
      const knight = { x: square.x + dx, y: square.y + dy }
      if (Board.isInBoard(knight, board) && Board.getPiece(knight, board) === attackerKnight) return true
    }

    for (const [dx, dy] of [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [1, -1], [-1, 1], [-1, -1],
    ] as const) {
      const king = { x: square.x + dx, y: square.y + dy }
      if (Board.isInBoard(king, board) && [attackerKing, attackerCommonKing].includes(Board.getPiece(king, board))) return true
    }

    for (const [dx, dy] of [
      [1, 1], [1, -1], [-1, 1], [-1, -1],
    ] as const) {
      const brawn = { x: square.x + dx, y: square.y + dy }
      if (Board.isInBoard(brawn, board) && Board.getPiece(brawn, board) === attackerBrawn) return true
    }

    if (hasPhysicalSlidingAttack(board, square, [
      { x: 1, y: 0 },
      { x: -1, y: 0 },
      { x: 0, y: 1 },
      { x: 0, y: -1 },
    ], [attackerRook, attackerQueen, attackerPrincess, attackerRoyalQueen])) {
      return true
    }

    return hasPhysicalSlidingAttack(board, square, [
      { x: 1, y: 1 },
      { x: 1, y: -1 },
      { x: -1, y: 1 },
      { x: -1, y: -1 },
    ], [attackerBishop, attackerQueen, attackerPrincess, attackerRoyalQueen])
  }

  export const hasPhysicalCheck = (
    board: Board,
    player: Player,
  ): boolean => {
    const attacker = Players.opponent(player)

    for (const [x, y] of Board.spacelikes(board)) {
      const piece = Board.getPiece({ x, y }, board)
      if (Pieces.getPlayer(piece) !== player || ! Pieces.isRoyal(piece)) continue
      if (Board.isSquareUnderAttack(board, { x, y }, attacker)) return true
    }

    return false
  }

  const hasPhysicalSlidingAttack = (
    board: Board,
    square: CoordSpacelike,
    directions: CoordSpacelike[],
    attackers: readonly Piece[],
  ): boolean => {
    for (const direction of directions) {
      for (
        let current = { x: square.x + direction.x, y: square.y + direction.y };
        Board.isInBoard(current, board);
        current = { x: current.x + direction.x, y: current.y + direction.y }
      ) {
        const piece = Board.getPiece(current, board)
        if (piece === Piece.E) continue
        if (attackers.includes(piece)) return true
        break
      }
    }

    return false
  }

  const addEnPassantTarget = (
    targets: CoordSpacelike[],
    board: Board,
    from: CoordSpacelike,
    player: Player,
    context?: MoveTargetContext2D,
  ): void => {
    const previousBoard = context?.previousBoard
    if (! previousBoard) return

    for (const dx of [-1, 1]) {
      const capturedPos = { x: from.x + dx, y: from.y }
      if (! Board.isInBoard(capturedPos, board)) continue

      const capturedPawn = Board.getPiece(capturedPos, board)
      if (Pieces.getPlayer(capturedPawn) !== Players.opponent(player)) continue
      if (! Pieces.isPawnlike(capturedPawn)) continue

      const capturedFrom = {
        x: capturedPos.x,
        y: capturedPos.y - getPawnDirection(Pieces.getPlayer(capturedPawn)!) * 2,
      }
      const target = {
        x: capturedPos.x,
        y: from.y + getPawnDirection(player),
      }
      if (! Board.isInBoard(capturedFrom, board) || ! Board.isInBoard(target, board)) continue
      if (Board.getPiece(target, board) !== Piece.E) continue
      if (Board.getPiece(capturedPos, previousBoard) !== Piece.E) continue
      if (Board.getPiece(capturedFrom, previousBoard) !== capturedPawn) continue

      targets.push(target)
    }
  }

  const addCastlingTargets = (
    targets: CoordSpacelike[],
    board: Board,
    king: Piece,
  ): void => {
    const whiteHomeRank = getHomeRank(board, Player.W)
    const blackHomeRank = getHomeRank(board, Player.B)
    if (king === Piece.KW) {
      if (canCastleKingSide(board, Player.W)) targets.push({ x: KING_HOME_FILE + 2, y: whiteHomeRank })
      if (canCastleQueenSide(board, Player.W)) targets.push({ x: KING_HOME_FILE - 2, y: whiteHomeRank })
    }
    else {
      if (canCastleKingSide(board, Player.B)) targets.push({ x: KING_HOME_FILE + 2, y: blackHomeRank })
      if (canCastleQueenSide(board, Player.B)) targets.push({ x: KING_HOME_FILE - 2, y: blackHomeRank })
    }
  }

  export const KING_HOME_FILE = 4

  export const getHomeRank = (board: Board, player: Player): number => (
    player === Player.W ? Board.getSize(board).height - 1 : 0
  )

  export const getQueenSideRookFile = (): number => 0

  export const getKingSideRookFile = (board: Board): number => Board.getSize(board).width - 1

  const canCastleKingSide = (board: Board, player: Player): boolean => {
    const y = getHomeRank(board, player)
    const king = player === Player.W ? Piece.KW : Piece.KB
    const rook = player === Player.W ? Piece.RW : Piece.RB
    const canCastle = player === Player.W ? board.canCastleKW : board.canCastleKB
    const rookFile = getKingSideRookFile(board)
    const path = [KING_HOME_FILE, KING_HOME_FILE + 1, KING_HOME_FILE + 2]
    return canCastle
      && Board.isInBoard({ x: KING_HOME_FILE + 2, y }, board)
      && Board.getPiece({ x: KING_HOME_FILE, y }, board) === king
      && Board.getPiece({ x: rookFile, y }, board) === rook
      && getCastlingBetweenFiles(KING_HOME_FILE, rookFile)
        .every(x => Board.getPiece({ x, y }, board) === Piece.E || x === KING_HOME_FILE + 2)
      && Board.getPiece({ x: KING_HOME_FILE + 1, y }, board) === Piece.E
      && Board.getPiece({ x: KING_HOME_FILE + 2, y }, board) === Piece.E
      && isCastlingPathSafe(board, player, y, path)
  }

  const canCastleQueenSide = (board: Board, player: Player): boolean => {
    const y = getHomeRank(board, player)
    const king = player === Player.W ? Piece.KW : Piece.KB
    const rook = player === Player.W ? Piece.RW : Piece.RB
    const canCastle = player === Player.W ? board.canCastleQW : board.canCastleQB
    const rookFile = getQueenSideRookFile()
    const path = [KING_HOME_FILE, KING_HOME_FILE - 1, KING_HOME_FILE - 2]
    return canCastle
      && Board.isInBoard({ x: KING_HOME_FILE - 2, y }, board)
      && Board.getPiece({ x: KING_HOME_FILE, y }, board) === king
      && Board.getPiece({ x: rookFile, y }, board) === rook
      && getCastlingBetweenFiles(rookFile, KING_HOME_FILE).every(x => Board.getPiece({ x, y }, board) === Piece.E)
      && Board.getPiece({ x: KING_HOME_FILE - 1, y }, board) === Piece.E
      && Board.getPiece({ x: KING_HOME_FILE - 2, y }, board) === Piece.E
      && isCastlingPathSafe(board, player, y, path)
  }

  export const getCastlingBetweenFiles = (from: number, to: number): number[] => {
    const min = Math.min(from, to)
    const max = Math.max(from, to)
    const files: number[] = []
    for (let x = min + 1; x < max; x += 1) files.push(x)
    return files
  }

  const isCastlingPathSafe = (
    board: Board,
    player: Player,
    y: number,
    xs: number[],
  ): boolean => {
    const attacker = Players.opponent(player)
    return xs.every(x => ! Board.isSquareUnderAttack(board, { x, y }, attacker))
  }

  const getPawnDirection = (player: Player): number => (
    player === Player.W ? -1 : 1
  )

}

export namespace Multiverse {
  const TL_ORTHOGONAL_DIRECTIONS: Coord4Delta[] = [
    { x: 0, y: 0, t: 0, l: 1 },
    { x: 0, y: 0, t: 0, l: -1 },
    { x: 0, y: 0, t: -1, l: 0 },
  ]
  const TL_DIAGONAL_DIRECTIONS: Coord4Delta[] = [
    { x: 0, y: 0, t: 1, l: 1 },
    { x: 0, y: 0, t: 1, l: -1 },
    { x: 0, y: 0, t: -1, l: 1 },
    { x: 0, y: 0, t: -1, l: -1 },
  ]
  const TL_BOTH_DIRECTIONS = [...TL_ORTHOGONAL_DIRECTIONS, ...TL_DIAGONAL_DIRECTIONS]
  const XY_ORTHOGONAL_DIRECTIONS: CoordSpacelike[] = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ]
  const XY_DIAGONAL_DIRECTIONS: CoordSpacelike[] = [
    { x: 1, y: 1 },
    { x: 1, y: -1 },
    { x: -1, y: 1 },
    { x: -1, y: -1 },
  ]
  const XY_BOTH_DIRECTIONS = [...XY_ORTHOGONAL_DIRECTIONS, ...XY_DIAGONAL_DIRECTIONS]

  export const getBoard = (
    multiverse: Multiverse,
    coord: CoordTimelike,
    player: Player,
  ): Board | null => {
    const line = Multiverse.getLine(multiverse, coord.l)
    return line?.boards[Coord.boardIndex(coord, player)] ?? null
  }

  export const isPlayableBoard = (
    multiverse: Multiverse,
    player: Player,
    coord: CoordTimelike,
  ): boolean => {
    const line = Multiverse.getLine(multiverse, coord.l)
    if (! line) return false

    const m = Coord.boardIndex(coord, player)
    return Number.isInteger(coord.t)
      && m % 2 === player
      && Line.getLatestBoardIndex(line) === m
  }

  export const getPreviousBoard = (
    multiverse: Multiverse,
    { l, t }: CoordTimelike,
    player: Player,
  ): Board | null => {
    const line = Multiverse.getLine(multiverse, l)
    return line?.boards[Coord.time(t, player) - 1] ?? null
  }

  export const getMoveTargets = (
    multiverse: Multiverse,
    from: Coord,
    player: Player,
  ): Coord[] => {
    const board = Multiverse.getBoard(multiverse, from, player)
    if (! board) return []

    const piece = Board.getPiece(from, board)
    if (Pieces.getPlayer(piece) !== player) return []

    const targets: Coord[] = []
    const addTarget = (target: Coord): boolean => {
      const targetBoard = Multiverse.getBoard(multiverse, target, player)
      if (! targetBoard) return false
      if (! Board.isInBoard(target, targetBoard)) return false

      const targetPiece = Board.getPiece(target, targetBoard)
      if (Pieces.getPlayer(targetPiece) === player) return false

      if (! targets.some(existing => Coord.isSameBoard(existing, target) && Coord.isSameSpace(existing, target))) {
        targets.push(target)
      }
      return targetPiece === Piece.E
    }

    const moveTargetContext: Board.MoveTargetContext2D = {
      previousBoard: Multiverse.getPreviousBoard(multiverse, from, player),
    }
    if (Pieces.isPawnlike(piece)) {
      moveTargetContext.canPawnDoubleMove = Board.isUnmoved(from, board)
    }

    for (const target of Board.getMoveTargets2D(board, from, moveTargetContext)) {
      addTarget({ ...target, l: from.l, t: from.t })
    }

    switch (piece) {
      case Piece.KW:
      case Piece.KB:
      case Piece.CW:
      case Piece.CB:
        addKing5DTargets(targets, multiverse, from, player)
        break
      case Piece.RW:
      case Piece.RB:
        addPureTimelineSlidingTargets(targets, multiverse, from, player, TL_ORTHOGONAL_DIRECTIONS)
        break
      case Piece.BW:
      case Piece.BB:
        addPureTimelineSlidingTargets(targets, multiverse, from, player, TL_DIAGONAL_DIRECTIONS)
        addCompoundSlidingTargets(targets, multiverse, from, player, TL_ORTHOGONAL_DIRECTIONS, XY_ORTHOGONAL_DIRECTIONS)
        break
      case Piece.UW:
      case Piece.UB:
        addCompoundSlidingTargets(targets, multiverse, from, player, TL_DIAGONAL_DIRECTIONS, XY_ORTHOGONAL_DIRECTIONS)
        addCompoundSlidingTargets(targets, multiverse, from, player, TL_ORTHOGONAL_DIRECTIONS, XY_DIAGONAL_DIRECTIONS)
        break
      case Piece.DW:
      case Piece.DB:
        addCompoundSlidingTargets(targets, multiverse, from, player, TL_DIAGONAL_DIRECTIONS, XY_DIAGONAL_DIRECTIONS)
        break
      case Piece.SW:
      case Piece.SB:
        addPureTimelineSlidingTargets(targets, multiverse, from, player, TL_ORTHOGONAL_DIRECTIONS)
        addPureTimelineSlidingTargets(targets, multiverse, from, player, TL_DIAGONAL_DIRECTIONS)
        addCompoundSlidingTargets(targets, multiverse, from, player, TL_ORTHOGONAL_DIRECTIONS, XY_ORTHOGONAL_DIRECTIONS)
        break
      case Piece.QW:
      case Piece.QB:
      case Piece.YW:
      case Piece.YB:
        addPureTimelineSlidingTargets(targets, multiverse, from, player, TL_ORTHOGONAL_DIRECTIONS)
        addPureTimelineSlidingTargets(targets, multiverse, from, player, TL_DIAGONAL_DIRECTIONS)
        addCompoundSlidingTargets(targets, multiverse, from, player, TL_BOTH_DIRECTIONS, XY_BOTH_DIRECTIONS)
        break
      case Piece.NW:
      case Piece.NB:
        addKnight5DTargets(targets, multiverse, from, player)
        break
      case Piece.PW:
      case Piece.PB:
        addPawn5DTargets(targets, multiverse, from, player)
        break
      case Piece.WW:
      case Piece.WB:
        addBrawn5DTargets(targets, multiverse, from, player)
        addPawn5DTargets(targets, multiverse, from, player)
        break
    }

    return targets
  }

  export const getMovablePieces = (
    multiverse: Multiverse,
    player: Player,
    presentM?: number,
  ): Coord[] => {
    const { mandatory, optional } = Multiverse.getTimelineStatus(multiverse, player, presentM)
    const movablePieces: Coord[] = []

    for (const l of [...mandatory, ...optional].sort(Multiverse.compareLines)) {
      const line = Multiverse.getLine(multiverse, l)
      const m = Line.getLatestBoardIndex(line)
      if (m === null) continue

      const board = line.boards[m]
      const t = Coord.turn(m, player)
      for (const [x, y] of Board.spacelikes(board)) {
        const piece = Board.getPiece({ x, y }, board)
        if (Pieces.getPlayer(piece) !== player) continue

        const from = { x, y, l, t }
        if (Multiverse.getMoveTargets(multiverse, from, player).length > 0) {
          movablePieces.push(from)
        }
      }
    }

    return movablePieces
  }

  export const findChecks = (
    multiverse: Multiverse,
    attackingPlayer: Player,
  ): Move[] => {
    const defendingPlayer = Players.opponent(attackingPlayer)
    const checks: Move[] = []

    for (const [l, line] of Multiverse.getLineEntries(multiverse)) {
      if (! line) continue
      if (Multiverse.isInactiveLine(multiverse, l)) continue

      const m = Line.getLatestBoardIndex(line)
      if (m === null || m % 2 !== attackingPlayer) continue

      const board = line.boards[m]
      const t = Coord.turn(m, attackingPlayer)
      for (const [x, y] of Board.spacelikes(board)) {
        const piece = Board.getPiece({ x, y }, board)
        if (Pieces.getPlayer(piece) !== attackingPlayer) continue

        const from = { x, y, l, t }
        for (const to of Multiverse.getMoveTargets(multiverse, from, attackingPlayer)) {
          const targetBoard = Multiverse.getBoard(multiverse, to, attackingPlayer)
          if (! targetBoard) continue

          const targetPiece = Board.getPiece(to, targetBoard)
          if (Pieces.getPlayer(targetPiece) === defendingPlayer && Pieces.isRoyal(targetPiece)) {
            checks.push({ from, to })
          }
        }
      }
    }

    return checks
  }

  export const isInCheck = (
    multiverse: Multiverse,
    player: Player,
  ): boolean => (
    Multiverse.findChecks(multiverse, Players.opponent(player)).length > 0
  )

  export const createPhantom = (
    multiverseOld: Multiverse,
    player: Player,
  ): Multiverse => create(multiverseOld, (multiverse) => {
    for (const [, line] of Multiverse.getLineEntries(multiverse)) {
      if (! line) continue

      const m = Line.getLatestBoardIndex(line)
      if (m === null || m % 2 !== player) continue

      const board = Board.clone(line.boards[m])
      board.createdBy = null
      board.createdByPlayer = null
      board.createdByRole = null
      board.createdByOrder = null
      line.boards[m + 1] = board
    }
  })

  export const createPass = (
    multiverseOld: Multiverse,
    player: Player,
    lines: readonly number[],
  ): Multiverse => create(multiverseOld, (multiverse) => {
    for (const l of lines) {
      const line = Multiverse.getLine(multiverse, l)
      if (! line) continue

      const m = Line.getLatestBoardIndex(line)
      if (m === null || m % 2 !== player) continue

      const board = Board.clone(line.boards[m])
      board.createdBy = null
      board.createdByPlayer = null
      board.createdByRole = null
      board.createdByOrder = null
      line.boards[m + 1] = board
    }
  })

  export const getMoveArrivalBoardIndex = (
    { from, to }: Move,
    player: Player,
    multiverse: Multiverse,
  ): { l: number, m: number } => {
    const toM = Coord.boardIndex(to, player)
    if (Coord.isSameBoard(from, to)) return { l: from.l, m: Coord.boardIndex(from, player) + 1 }
    if (Coord.isFreshBoard(to, multiverse, player)) return { l: to.l, m: toM + 1 }
    return {
      l: Multiverse.getNewLineIndex(multiverse, player),
      m: toM + 1,
    }
  }

  const addKing5DTargets = (
    targets: Coord[],
    multiverse: Multiverse,
    from: Coord,
    player: Player,
  ): void => {
    for (const tl of TL_BOTH_DIRECTIONS) {
      for (const xy of [{ x: 0, y: 0 }, ...XY_BOTH_DIRECTIONS]) {
        addStepTarget(targets, multiverse, from, player, {
          x: xy.x,
          y: xy.y,
          t: tl.t,
          l: tl.l,
        })
      }
    }
  }

  const addKnight5DTargets = (
    targets: Coord[],
    multiverse: Multiverse,
    from: Coord,
    player: Player,
  ): void => {
    for (const tl of [
      { t: 2, l: 1 }, { t: 1, l: 2 }, { t: -2, l: 1 }, { t: 1, l: -2 },
      { t: 2, l: -1 }, { t: -1, l: 2 }, { t: -2, l: -1 }, { t: -1, l: -2 },
    ]) {
      addStepTarget(targets, multiverse, from, player, { x: 0, y: 0, t: tl.t, l: tl.l })
    }

    for (const tl of TL_ORTHOGONAL_DIRECTIONS) {
      for (const xy of [
        { x: 2, y: 0 }, { x: -2, y: 0 }, { x: 0, y: 2 }, { x: 0, y: -2 },
      ]) {
        addStepTarget(targets, multiverse, from, player, { x: xy.x, y: xy.y, t: tl.t, l: tl.l })
      }
    }

    for (const tl of [
      { t: 0, l: 2 }, { t: 0, l: -2 }, { t: -2, l: 0 },
    ]) {
      for (const xy of XY_ORTHOGONAL_DIRECTIONS) {
        addStepTarget(targets, multiverse, from, player, { x: xy.x, y: xy.y, t: tl.t, l: tl.l })
      }
    }
  }

  const addPawn5DTargets = (
    targets: Coord[],
    multiverse: Multiverse,
    from: Coord,
    player: Player,
  ): void => {
    const sourceBoard = Multiverse.getBoard(multiverse, from, player)
    if (! sourceBoard) return

    const lForward = player === Player.W ? -1 : 1
    const captureDeltas = player === Player.W
      ? [{ t: 1, l: -1 }, { t: -1, l: -1 }]
      : [{ t: 1, l: 1 }, { t: -1, l: 1 }]

    for (const delta of captureDeltas) {
      const target = { ...from, t: from.t + delta.t, l: Multiverse.addLineDelta(multiverse, from.l, delta.l) }
      const board = Multiverse.getBoard(multiverse, target, player)
      if (! board) continue
      if (Pieces.getPlayer(Board.getPiece(target, board)) === Players.opponent(player)) {
        addStepTarget(targets, multiverse, from, player, { x: 0, y: 0, t: delta.t, l: delta.l })
      }
    }

    const forward = { ...from, l: Multiverse.addLineDelta(multiverse, from.l, lForward) }
    const forwardBoard = Multiverse.getBoard(multiverse, forward, player)
    if (! forwardBoard || Board.getPiece(forward, forwardBoard) !== Piece.E) return

    addStepTarget(targets, multiverse, from, player, { x: 0, y: 0, t: 0, l: lForward })

    if (! Board.isUnmoved(from, sourceBoard)) return

    const doubleForward = { ...from, l: Multiverse.addLineDelta(multiverse, from.l, lForward * 2) }
    const doubleForwardBoard = Multiverse.getBoard(multiverse, doubleForward, player)
    if (doubleForwardBoard && Board.getPiece(doubleForward, doubleForwardBoard) === Piece.E) {
      addStepTarget(targets, multiverse, from, player, { x: 0, y: 0, t: 0, l: lForward * 2 })
    }
  }

  const addBrawn5DTargets = (
    targets: Coord[],
    multiverse: Multiverse,
    from: Coord,
    player: Player,
  ): void => {
    for (const tl of TL_DIAGONAL_DIRECTIONS) {
      addCaptureStepTarget(targets, multiverse, from, player, { x: 0, y: 0, t: tl.t, l: tl.l })
    }

    for (const tl of TL_ORTHOGONAL_DIRECTIONS) {
      for (const xy of XY_ORTHOGONAL_DIRECTIONS) {
        addCaptureStepTarget(targets, multiverse, from, player, {
          x: xy.x,
          y: xy.y,
          t: tl.t,
          l: tl.l,
        })
      }
    }
  }

  const addPureTimelineSlidingTargets = (
    targets: Coord[],
    multiverse: Multiverse,
    from: Coord,
    player: Player,
    directions: Coord4Delta[],
  ): void => {
    for (const direction of directions) {
      for (let n = 1; ; n ++) {
        const canContinue = addStepTarget(targets, multiverse, from, player, {
          x: 0,
          y: 0,
          t: direction.t * n,
          l: direction.l * n,
        })
        if (! canContinue) break
      }
    }
  }

  const addCompoundSlidingTargets = (
    targets: Coord[],
    multiverse: Multiverse,
    from: Coord,
    player: Player,
    tlDirections: Coord4Delta[],
    xyDirections: CoordSpacelike[],
  ): void => {
    const board = Multiverse.getBoard(multiverse, from, player)
    const size = board ? Board.getSize(board) : STANDARD_BOARD_SIZE
    const maxDistance = Math.max(size.width, size.height)
    for (const tl of tlDirections) {
      for (const xy of xyDirections) {
        for (let n = 1; n < maxDistance; n ++) {
          const canContinue = addStepTarget(targets, multiverse, from, player, {
            x: xy.x * n,
            y: xy.y * n,
            t: tl.t * n,
            l: tl.l * n,
          })
          if (! canContinue) break
        }
      }
    }
  }

  const addCaptureStepTarget = (
    targets: Coord[],
    multiverse: Multiverse,
    from: Coord,
    player: Player,
    delta: Coord4Delta,
  ): void => {
    const target = {
      x: from.x + delta.x,
      y: from.y + delta.y,
      t: from.t + delta.t,
      l: Multiverse.addLineDelta(multiverse, from.l, delta.l),
    }

    const board = Multiverse.getBoard(multiverse, target, player)
    if (! board) return
    if (! Board.isInBoard(target, board)) return

    if (Pieces.getPlayer(Board.getPiece(target, board)) !== Players.opponent(player)) return

    if (! targets.some(existing => Coord.isSameBoard(existing, target) && Coord.isSameSpace(existing, target))) {
      targets.push(target)
    }
  }

  const addStepTarget = (
    targets: Coord[],
    multiverse: Multiverse,
    from: Coord,
    player: Player,
    delta: Coord4Delta,
  ): boolean => {
    const target = {
      x: from.x + delta.x,
      y: from.y + delta.y,
      t: from.t + delta.t,
      l: Multiverse.addLineDelta(multiverse, from.l, delta.l),
    }

    const board = Multiverse.getBoard(multiverse, target, player)
    if (! board) return false
    if (! Board.isInBoard(target, board)) return false

    const piece = Board.getPiece(target, board)
    if (Pieces.getPlayer(piece) === player) return false

    if (! targets.some(existing => Coord.isSameBoard(existing, target) && Coord.isSameSpace(existing, target))) {
      targets.push(target)
    }
    return piece === Piece.E
  }

  const advance = (
    { l, t }: CoordTimelike,
    player: Player,
    multiverse: Multiverse,
  ): Board => {
    const line = Multiverse.getLine(multiverse, l)
    const m = Coord.time(t, player)
    const board = line.boards[m]
    const boardNew = Board.clone(board)
    line.boards[m + 1] = boardNew
    return boardNew
  }

  const fork = (
    { l, t }: CoordTimelike,
    player: Player,
    multiverse: Multiverse,
  ): Board => {
    const line = Multiverse.getLine(multiverse, l)
    const m = Coord.time(t, player)
    const mStart = m + 1
    const lineNew: Line = {
      boards: [],
      mStart,
    }

    const lNew = Multiverse.getNewLineIndex(multiverse, player)
    let nNew = multiverse.lOffset + Multiverse.lineToIndexOffset(lNew)
    if (player === Player.W) {
      multiverse.lFurthestW = nNew
    }
    else {
      multiverse.lFurthestB = nNew
      if (nNew < 0) {
        nNew += multiverse.lOffset
        Multiverse.expand(multiverse)
        multiverse.lFurthestB = nNew
      }
    }
    multiverse.lines[nNew] = lineNew

    const boardNew = Board.clone(line.boards[m])
    lineNew.boards[mStart] = boardNew
    return boardNew
  }

  const updateCastlingRightsForMove = (
    board: Board,
    piece: Piece,
    from: CoordSpacelike,
  ): void => {
    switch (piece) {
      case Piece.KW:
        board.canCastleQW = false
        board.canCastleKW = false
        break
      case Piece.KB:
        board.canCastleQB = false
        board.canCastleKB = false
        break
      case Piece.RW:
        if (from.x === Board.getQueenSideRookFile() && from.y === Board.getHomeRank(board, Player.W)) board.canCastleQW = false
        if (from.x === Board.getKingSideRookFile(board) && from.y === Board.getHomeRank(board, Player.W)) board.canCastleKW = false
        break
      case Piece.RB:
        if (from.x === Board.getQueenSideRookFile() && from.y === Board.getHomeRank(board, Player.B)) board.canCastleQB = false
        if (from.x === Board.getKingSideRookFile(board) && from.y === Board.getHomeRank(board, Player.B)) board.canCastleKB = false
        break
    }
  }

  const updateCastlingRightsForCapture = (
    board: Board,
    targetPiece: Piece,
    to: CoordSpacelike,
  ): void => {
    switch (targetPiece) {
      case Piece.RW:
        if (to.x === Board.getQueenSideRookFile() && to.y === Board.getHomeRank(board, Player.W)) board.canCastleQW = false
        if (to.x === Board.getKingSideRookFile(board) && to.y === Board.getHomeRank(board, Player.W)) board.canCastleKW = false
        break
      case Piece.RB:
        if (to.x === Board.getQueenSideRookFile() && to.y === Board.getHomeRank(board, Player.B)) board.canCastleQB = false
        if (to.x === Board.getKingSideRookFile(board) && to.y === Board.getHomeRank(board, Player.B)) board.canCastleKB = false
        break
    }
  }

  const applyCastlingRookMove = (
    board: Board,
    piece: Piece,
    from: CoordSpacelike,
    to: CoordSpacelike,
  ): void => {
    if (piece !== Piece.KW && piece !== Piece.KB) return
    if (from.x !== Board.KING_HOME_FILE || Math.abs(to.x - from.x) !== 2) return

    const rook = piece === Piece.KW ? Piece.RW : Piece.RB
    if (to.x === Board.KING_HOME_FILE + 2) {
      Board.setPiece({ x: Board.getKingSideRookFile(board), y: from.y }, board, Piece.E)
      Board.setPiece({ x: Board.KING_HOME_FILE + 1, y: from.y }, board, rook)
    }
    else if (to.x === Board.KING_HOME_FILE - 2) {
      Board.setPiece({ x: Board.getQueenSideRookFile(), y: from.y }, board, Piece.E)
      Board.setPiece({ x: Board.KING_HOME_FILE - 1, y: from.y }, board, rook)
    }
  }

  const applyEnPassantCapture = (
    board: Board,
    piece: Piece,
    from: CoordSpacelike,
    to: CoordSpacelike,
  ): void => {
    if (! Pieces.isPawnlike(piece)) return
    if (Math.abs(to.x - from.x) !== 1) return
    if (Board.getPiece(to, board) !== Piece.E) return

    const capturedPos = { x: to.x, y: from.y }
    const capturedPiece = Board.getPiece(capturedPos, board)
    if (Pieces.getPlayer(capturedPiece) !== Players.opponent(Pieces.getPlayer(piece)!)) return
    if (! Pieces.isPawnlike(capturedPiece)) return
    Board.setPiece(capturedPos, board, Piece.E)
  }

  const setBoardCreation = (
    board: Board,
    move: Move,
    player: Player,
    role: Board['createdByRole'],
    order: number | null,
  ): void => {
    board.createdBy = move
    board.createdByPlayer = player
    board.createdByRole = role
    board.createdByOrder = order
  }

  export const applyMove = ({ from, to }: Move, player: Player, multiverseOld: Multiverse, order: number | null = null) => create(multiverseOld, (multiverse) => {
    const move = { from, to }
    const boardFromNew = advance(from, player, multiverse)
    const piece = Board.getPiece(from, boardFromNew)
    const targetPiece = Coord.isSameBoard(from, to) ? Board.getPiece(to, boardFromNew) : Piece.E

    updateCastlingRightsForMove(boardFromNew, piece, from)
    updateCastlingRightsForCapture(boardFromNew, targetPiece, to)
    setBoardCreation(boardFromNew, move, player, Coord.isSameBoard(from, to) ? 'both' : 'source', order)

    Board.setPiece(from, boardFromNew, Piece.E)
    if (Coord.isSameBoard(from, to)) {
      applyEnPassantCapture(boardFromNew, piece, from, to)
      Board.setPiece(to, boardFromNew, Pieces.promotePawn(piece, to, Board.getSize(boardFromNew)))
      applyCastlingRookMove(boardFromNew, piece, from, to)
    }
    else if (Coord.isFreshBoard(to, multiverse, player)) {
      const boardToNew = advance(to, player, multiverse)
      updateCastlingRightsForCapture(boardToNew, Board.getPiece(to, boardToNew), to)
      setBoardCreation(boardToNew, move, player, 'target', order)
      Board.setPiece(to, boardToNew, Pieces.promotePawn(piece, to, Board.getSize(boardToNew)))
    }
    else {
      const boardToNew = fork(to, player, multiverse)
      updateCastlingRightsForCapture(boardToNew, Board.getPiece(to, boardToNew), to)
      setBoardCreation(boardToNew, move, player, 'target', order)
      Board.setPiece(to, boardToNew, Pieces.promotePawn(piece, to, Board.getSize(boardToNew)))
    }
    multiverse.lastMove = move
  })

  export const applyAction = (action: Action, player: Player, multiverseOld: Multiverse, orderBase = 0) => (
    action.moves.reduce((multiverse, move, index) => applyMove(move, player, multiverse, orderBase + index), multiverseOld)
  )
}

export interface GameState {
  initialMultiverse: Multiverse
  actions: Action[]
  multiverseCommitted: Multiverse
  multiverse: Multiverse
  player: Player
  actionIndex: number
  pendingMoves: Move[]
}

export type CheckmateStatus = 'not-checkmate' | 'checkmate' | 'stalemate'

export interface CheckmateResult {
  status: CheckmateStatus
  legalAction: Action | null
  checks: Move[]
}

export interface CheckWarningBoard {
  l: number
  m: number
}

type Semimove =
  | { kind: 'physical', move: Move, board: Board }
  | { kind: 'arriving', move: Move, board: Board, departingIndex: number }
  | { kind: 'departing', from: Coord, board: Board }
  | { kind: 'null', tl: CoordTimelike }

interface Hypercuboid {
  axes: Set<number>[]
}

interface HypercuboidSlice {
  fixedAxes: Map<number, Set<number>>
}

interface HypercuboidSearchSpace {
  hcs: Hypercuboid[]
}

interface HypercuboidInfo {
  multiverse: Multiverse
  player: Player
  presentT: number
  lineToAxis: Map<string, number>
  axisCoords: Semimove[][]
  newAxis: number
  dimension: number
  mandatoryLines: number[]
}

const findLegalActionHypercuboid = (
  multiverse: Multiverse,
  player: Player,
): Action | null => {
  if (Multiverse.hasSubmittedPresentMoves(multiverse, player)) return { moves: [] }

  const built = buildHypercuboid(multiverse, player)
  if (built === null) return null

  const { info, searchSpace } = built

  while (searchSpace.hcs.length > 0) {
    const hc = searchSpace.hcs.pop()!
    const point = takeHypercuboidPoint(info, hc)
    if (point === null) continue

    const problem = findHypercuboidProblem(info, point, hc)
    if (problem !== null) {
      const reduced = removeHypercuboidSlice(hc, problem).hcs
      let intersectCount = 1
      let disjointCount = 0

      while (
        searchSpace.hcs.length > 0
        && disjointCount * 10 < intersectCount
      ) {
        const other = searchSpace.hcs.pop()!
        if (hypercuboidIntersectsSlice(other, problem)) {
          reduced.push(...removeHypercuboidSliceCarefully(other, problem).hcs)
          intersectCount += 1
        }
        else {
          reduced.push(other)
          disjointCount += 1
        }
      }

      searchSpace.hcs.push(...reduced)
      continue
    }

    return { moves: hypercuboidPointToAction(info, point) }
  }

  return null
}

const buildHypercuboid = (
  multiverse: Multiverse,
  player: Player,
): { info: HypercuboidInfo, searchSpace: HypercuboidSearchSpace } | null => {
  const present = Multiverse.getPresent(multiverse, player)
  if (present === null) return null

  const presentT = Coord.turn(present.m, player)
  const { mandatory, optional } = Multiverse.getTimelineStatus(multiverse, player, present.m)
  const playableLines = [...mandatory, ...optional]

  const lineToAxis = new Map<string, number>()
  const axisCoords: Semimove[][] = []
  const arrivesTo = new Map<string, Move[]>()
  const staysOn = new Map<string, Move[]>()
  const departsFrom = new Map<string, Coord[]>()
  const jumpIndices = new Map<string, number>()

  for (const from of Multiverse.getMovablePieces(multiverse, player, present.m)) {
    let hasDepart = false
    for (const to of Multiverse.getMoveTargets(multiverse, from, player)) {
      const move = { from, to }
      if (! Coord.isSameBoard(from, to)) {
        if (! hasDepart) {
          getOrCreate(departsFrom, Multiverse.lineKey(from.l)).push(from)
          hasDepart = true
        }
        getOrCreate(arrivesTo, Multiverse.lineKey(to.l)).push(move)
      }
      else {
        getOrCreate(staysOn, Multiverse.lineKey(from.l)).push(move)
      }
    }
  }

  for (const l of playableLines.sort(Multiverse.compareLines)) {
    const locs: Semimove[] = [{ kind: 'null', tl: { t: presentT, l } }]

    for (const move of staysOn.get(Multiverse.lineKey(l)) ?? []) {
      const board = createPhysicalSemimoveBoard(multiverse, move, player)
      if (! Board.hasPhysicalCheck(board, player)) {
        locs.push({ kind: 'physical', move, board })
      }
    }

    for (const from of departsFrom.get(Multiverse.lineKey(l)) ?? []) {
      const board = createDepartingSemimoveBoard(multiverse, from, player)
      if (! Board.hasPhysicalCheck(board, player)) {
        jumpIndices.set(coordKey(from), locs.length)
        locs.push({ kind: 'departing', from, board })
      }
    }

    for (const move of arrivesTo.get(Multiverse.lineKey(l)) ?? []) {
      const timelineEnd = Multiverse.getTimelineEnd(multiverse, move.to.l)
      const targetM = Coord.boardIndex(move.to, player)
      if (timelineEnd?.m !== targetM) continue

      const board = createArrivingSemimoveBoard(multiverse, move, player)
      if (! Board.hasPhysicalCheck(board, player)) {
        locs.push({ kind: 'arriving', move, board, departingIndex: -1 })
      }
    }

    lineToAxis.set(Multiverse.lineKey(l), axisCoords.length)
    axisCoords.push(locs)
  }

  const newAxis = axisCoords.length
  let maxBranch = 0
  for (const froms of departsFrom.values()) {
    if (froms.length > 0) maxBranch += 1
  }

  const newLine = Multiverse.getNewLineIndex(multiverse, player)
  const branchLocs: Semimove[] = [{ kind: 'null', tl: { t: presentT, l: newLine } }]
  for (const arrives of arrivesTo.values()) {
    for (const move of arrives) {
      if (! jumpIndices.has(coordKey(move.from))) continue

      const board = createArrivingSemimoveBoard(multiverse, move, player)
      if (! Board.hasPhysicalCheck(board, player)) {
        branchLocs.push({
          kind: 'arriving',
          move,
          board,
          departingIndex: jumpIndices.get(coordKey(move.from))!,
        })
      }
    }
  }

  for (let i = 0; i < maxBranch; i += 1) {
    const l = Multiverse.lineFromSideRank(
      multiverse,
      player,
      Multiverse.getCreatedTimelineCount(multiverse, player) + 1 + i,
    )
    lineToAxis.set(Multiverse.lineKey(l), newAxis + i)
    axisCoords.push(branchLocs.map(cloneSemimove))
  }

  const dimension = axisCoords.length
  const universe: Hypercuboid = {
    axes: axisCoords.map(axis => new Set(axis.map((_, index) => index))),
  }

  for (let n = 0; n < axisCoords.length; n += 1) {
    for (let i = 0; i < axisCoords[n].length; i += 1) {
      const loc = axisCoords[n][i]
      if (loc.kind !== 'arriving') continue

      const departingIndex = jumpIndices.get(coordKey(loc.move.from))
      if (departingIndex === undefined) {
        universe.axes[n].delete(i)
      }
      else {
        loc.departingIndex = departingIndex
      }
    }
  }

  const hcByBranchCount = cloneHypercuboid(universe)
  const branchNull = new Set([0])
  const branchNonNull = new Set<number>()
  if (newAxis < dimension) {
    for (let i = 1; i < axisCoords[newAxis].length; i += 1) {
      branchNonNull.add(i)
    }
    for (let n = newAxis; n < dimension; n += 1) {
      hcByBranchCount.axes[n] = new Set(branchNull)
    }
  }

  const searchSpace: HypercuboidSearchSpace = { hcs: [cloneHypercuboid(hcByBranchCount)] }
  for (let n = newAxis; n < dimension; n += 1) {
    hcByBranchCount.axes[n] = new Set(branchNonNull)
    searchSpace.hcs.unshift(cloneHypercuboid(hcByBranchCount))
  }

  return {
    info: {
      multiverse,
      player,
      presentT,
      lineToAxis,
      axisCoords,
      newAxis,
      dimension,
      mandatoryLines: mandatory,
    },
    searchSpace,
  }
}

const takeHypercuboidPoint = (
  info: HypercuboidInfo,
  hc: Hypercuboid,
): number[] | null => {
  const edges = new Map<number, Set<number>>()
  const edgeRefs = new Map<string, number>()
  const mustInclude: number[] = []
  const result = Array.from({ length: info.dimension }, () => -1)

  for (let n = 0; n < info.dimension; n += 1) {
    let hasNonJump = false
    const ghostArrivals: number[] = []

    for (const i of [...hc.axes[n]].sort((a, b) => a - b)) {
      const loc = info.axisCoords[n][i]
      if (loc.kind === 'physical' || loc.kind === 'null') {
        if (! hasNonJump) {
          hasNonJump = true
          result[n] = i
        }
      }
      else if (loc.kind === 'arriving') {
        const fromAxis = info.lineToAxis.get(Multiverse.lineKey(loc.move.from.l))
        if (fromAxis === undefined || ! hc.axes[fromAxis].has(loc.departingIndex)) {
          ghostArrivals.push(i)
          continue
        }

        const key = edgeKey(fromAxis, n)
        if (! edgeRefs.has(key)) {
          addGraphEdge(edges, fromAxis, n)
          edgeRefs.set(key, loc.departingIndex)
          edgeRefs.set(edgeKey(n, fromAxis), i)
        }
      }
    }

    for (const i of ghostArrivals) {
      hc.axes[n].delete(i)
    }
    if (hc.axes[n].size === 0) return null
    if (! hasNonJump) mustInclude.push(n)
  }

  const matching = findMatching(info.dimension, edges, mustInclude)
  if (matching === null) return null

  for (const [u, v] of matching) {
    result[u] = edgeRefs.get(edgeKey(u, v))!
    result[v] = edgeRefs.get(edgeKey(v, u))!
  }

  return result.some(index => index < 0) ? null : result
}

const findHypercuboidProblem = (
  info: HypercuboidInfo,
  point: number[],
  hc: Hypercuboid,
): HypercuboidSlice | null => {
  const problem = jumpOrderConsistent(info, point, hc)
    ?? testHypercuboidPresent(info, point, hc)
    ?? findHypercuboidChecks(info, point, hc)
  if (problem === null) return null
  return hypercuboidSliceContains(problem, point) ? problem : removeSelectedPointSlice(point)
}

const jumpOrderConsistent = (
  info: HypercuboidInfo,
  point: number[],
  hc: Hypercuboid,
): HypercuboidSlice | null => {
  const jumpMap = new Map<string, number>()

  for (let n = info.newAxis; n < info.dimension; n += 1) {
    const loc = info.axisCoords[n][point[n]]
    if (loc.kind === 'null') break
    if (loc.kind !== 'arriving') continue

    const { from, to } = loc.move
    const toAxis = info.lineToAxis.get(Multiverse.lineKey(to.l))
    const targetEnd = Multiverse.getTimelineEnd(info.multiverse, to.l)
    if (toAxis !== undefined && targetEnd?.t === to.t && targetEnd.player === info.player) {
      const toLoc = info.axisCoords[toAxis][point[toAxis]]
      if (toLoc.kind === 'null') {
        const arrivalsToSameBoard = new Set<number>()
        for (const i of hc.axes[n]) {
          const candidate = info.axisCoords[n][i]
          if (candidate.kind === 'arriving' && coordTimelikeKey(candidate.move.to) === coordTimelikeKey(to)) {
            arrivalsToSameBoard.add(i)
          }
        }
        return createSlice([
          [n, arrivalsToSameBoard],
          [toAxis, new Set([point[toAxis]])],
        ])
      }
    }

    const sourceKey = coordTimelikeKey(from)
    const previousBranchAxis = jumpMap.get(sourceKey)
    if (previousBranchAxis !== undefined) {
      const laterBranchArrivals = new Set<number>()
      const earlierBranchArrivals = new Set<number>()

      for (const i of hc.axes[n]) {
        const candidate = info.axisCoords[n][i]
        if (candidate.kind === 'arriving' && coordTimelikeKey(candidate.move.from) === sourceKey) {
          laterBranchArrivals.add(i)
        }
      }
      for (const i of hc.axes[previousBranchAxis]) {
        const candidate = info.axisCoords[previousBranchAxis][i]
        if (candidate.kind === 'arriving' && coordTimelikeKey(candidate.move.to) === sourceKey) {
          earlierBranchArrivals.add(i)
        }
      }

      return createSlice([
        [n, laterBranchArrivals],
        [previousBranchAxis, earlierBranchArrivals],
      ])
    }

    jumpMap.set(coordTimelikeKey(to), n)
  }

  return null
}

const testHypercuboidPresent = (
  info: HypercuboidInfo,
  point: number[],
  hc: Hypercuboid,
): HypercuboidSlice | null => {
  const ownCount = Multiverse.getCreatedTimelineCount(info.multiverse, info.player)
  const opponent = Players.opponent(info.player)
  const opponentCount = Multiverse.getCreatedTimelineCount(info.multiverse, opponent)
  let branchCount = 0
  let minT = info.presentT
  let passCoord: [number, number] | null = null
  let reactivateMoveAxis: number | null = null

  for (const l of info.mandatoryLines) {
    const axis = info.lineToAxis.get(Multiverse.lineKey(l))
    if (axis === undefined) continue
    if (info.axisCoords[axis][point[axis]].kind === 'null') {
      passCoord = [axis, point[axis]]
    }
  }

  for (let n = info.newAxis; n < info.dimension; n += 1) {
    const loc = info.axisCoords[n][point[n]]
    if (loc.kind === 'null') break

    branchCount += 1
    const ownCountNext = ownCount + branchCount
    const newLineIsActive = ownCountNext <= opponentCount + 1
    const reactivated = ownCountNext + 1 <= opponentCount
      ? Multiverse.lineFromSideRank(info.multiverse, opponent, ownCountNext + 1)
      : null

    const tl = extractSemimoveTimelike(loc)
    if (tl.t < minT && newLineIsActive) {
      minT = tl.t
      passCoord = null
      reactivateMoveAxis = null
    }

    if (reactivated !== null) {
      const timelineEnd = Multiverse.getTimelineEnd(info.multiverse, reactivated)
      if (timelineEnd && timelineEnd.t <= minT && timelineEnd.player === info.player) {
        minT = timelineEnd.t
        const axis = info.lineToAxis.get(Multiverse.lineKey(reactivated))
        if (axis !== undefined && info.axisCoords[axis][point[axis]].kind === 'null') {
          passCoord = [axis, point[axis]]
          reactivateMoveAxis = n
        }
      }
    }
  }

  if (passCoord === null) return null

  const fixedAxes: Array<[number, Set<number>]> = [
    [passCoord[0], new Set([passCoord[1]])],
  ]
  // Internal line indices reserve a slot for -0L; their distance is not a count.
  const timelineAdvantage = opponentCount - ownCount
  const lastBranchAxis = Math.min(timelineAdvantage + info.newAxis, info.dimension - 1)

  for (let n = info.newAxis; n <= lastBranchAxis; n += 1) {
    const banned = new Set<number>()
    for (const i of hc.axes[n]) {
      const loc = info.axisCoords[n][i]
      if (loc.kind === 'null') {
        // A reactivated-board obligation only exists if this branch is created.
        if (reactivateMoveAxis !== n) banned.add(i)
      }
      else if (loc.kind === 'arriving' && loc.move.to.t >= minT) {
        banned.add(i)
      }
    }
    fixedAxes.push([n, banned])
  }

  return createSlice(fixedAxes)
}

const findHypercuboidChecks = (
  info: HypercuboidInfo,
  point: number[],
  hc: Hypercuboid,
): HypercuboidSlice | null => {
  const action = { moves: hypercuboidPointToAction(info, point) }
  const multiverseNext = Multiverse.applyAction(action, info.player, info.multiverse)
  if (! Multiverse.hasSubmittedPresentMoves(multiverseNext, info.player)) {
    return removeSelectedPointSlice(point)
  }

  const attackingPlayer = Players.opponent(info.player)
  const check = Multiverse.findChecks(multiverseNext, attackingPlayer)[0]
  if (! check) return null

  if (Coord.isSameBoard(check.from, check.to)) {
    return removeSelectedPointSlice(point)
  }

  const { path, slidingType } = getMovePath(multiverseNext, check, attackingPlayer)
  const isNext = info.player === Player.B
    ? (t1: number, t2: number) => t1 + 1 === t2
    : (t1: number, t2: number) => t1 === t2
  const problem = createSlice([])
  const checkingPiece = Multiverse.getBoard(multiverseNext, check.from, attackingPlayer)
    ? Board.getPiece(check.from, Multiverse.getBoard(multiverseNext, check.from, attackingPlayer)!)
    : Piece.E

  const sourceAxis = info.lineToAxis.get(Multiverse.lineKey(check.from.l))
  if (sourceAxis !== undefined) {
    const notTaking = new Set<number>()
    for (const i of hc.axes[sourceAxis]) {
      const loc = info.axisCoords[sourceAxis][i]
      if (! semimoveCreatesBoardAt(loc, check.from.t, isNext)) continue

      const board = extractSemimoveBoard(loc)
      if (! board) continue

      if (slidingType > 0) {
        if (hasSlidingPieceWithType(board, check.from, attackingPlayer, slidingType)) {
          notTaking.add(i)
        }
      }
      else if (Board.getPiece(check.from, board) === checkingPiece) {
        notTaking.add(i)
      }
    }
    problem.fixedAxes.set(sourceAxis, notTaking)
  }

  const targetAxis = info.lineToAxis.get(Multiverse.lineKey(check.to.l))
  if (targetAxis !== undefined) {
    const selected = info.axisCoords[targetAxis][point[targetAxis]]
    if (semimoveCreatesBoardAt(selected, check.to.t, isNext)) {
      const exposeRoyal = new Set<number>()
      for (const i of hc.axes[targetAxis]) {
        const loc = info.axisCoords[targetAxis][i]
        if (! semimoveCreatesBoardAt(loc, check.to.t, isNext)) continue

        const board = extractSemimoveBoard(loc)
        if (board && isRoyalAt(board, check.to, info.player)) {
          exposeRoyal.add(i)
        }
      }
      problem.fixedAxes.set(targetAxis, exposeRoyal)
    }
  }

  for (const crossed of path) {
    const axis = info.lineToAxis.get(Multiverse.lineKey(crossed.l))
    if (axis === undefined) continue

    const selected = info.axisCoords[axis][point[axis]]
    if (! semimoveCreatesBoardAt(selected, crossed.t, isNext)) continue

    const notBlocking = new Set<number>()
    for (const i of hc.axes[axis]) {
      const loc = info.axisCoords[axis][i]
      if (! semimoveCreatesBoardAt(loc, crossed.t, isNext)) continue

      const board = extractSemimoveBoard(loc)
      if (! board) continue

      const piece = Board.getPiece(crossed, board)
      if (piece === Piece.E) {
        notBlocking.add(i)
        continue
      }
      if (slidingType > 0 && hasSlidingPieceWithType(board, crossed, attackingPlayer, slidingType)) {
        notBlocking.add(i)
        continue
      }
      if (isRoyalAt(board, crossed, info.player)) {
        notBlocking.add(i)
      }
    }
    problem.fixedAxes.set(axis, notBlocking)
  }

  return problem
}

const hypercuboidPointToAction = (
  info: HypercuboidInfo,
  point: number[],
): Move[] => {
  const moves: Move[] = []
  for (const [, axis] of [...info.lineToAxis.entries()].sort(([, a], [, b]) => a - b)) {
    const loc = info.axisCoords[axis][point[axis]]
    if (loc.kind === 'physical' || loc.kind === 'arriving') {
      moves.push(loc.move)
    }
  }
  return info.player === Player.B ? moves.reverse() : moves
}

const createPhysicalSemimoveBoard = (
  multiverse: Multiverse,
  { from, to }: Move,
  player: Player,
): Board => {
  const source = Multiverse.getBoard(multiverse, from, player)
  if (! source) throw new Error('Cannot create physical semimove from missing board')

  const board = Board.clone(source)
  const piece = Board.getPiece(from, board)
  Board.setPiece(from, board, Piece.E)
  applyPhysicalEnPassantCapture(board, piece, from, to)
  Board.setPiece(to, board, Pieces.promotePawn(piece, to, Board.getSize(board)))
  applyPhysicalCastlingRookMove(board, piece, from, to)
  return board
}

const createDepartingSemimoveBoard = (
  multiverse: Multiverse,
  from: Coord,
  player: Player,
): Board => {
  const source = Multiverse.getBoard(multiverse, from, player)
  if (! source) throw new Error('Cannot create departing semimove from missing board')

  const board = Board.clone(source)
  Board.setPiece(from, board, Piece.E)
  return board
}

const createArrivingSemimoveBoard = (
  multiverse: Multiverse,
  { from, to }: Move,
  player: Player,
): Board => {
  const source = Multiverse.getBoard(multiverse, from, player)
  const target = Multiverse.getBoard(multiverse, to, player)
  if (! source || ! target) throw new Error('Cannot create arriving semimove from missing board')

  const board = Board.clone(target)
  const piece = Board.getPiece(from, source)
  Board.setPiece(to, board, Pieces.promotePawn(piece, to, Board.getSize(board)))
  return board
}

const applyPhysicalEnPassantCapture = (
  board: Board,
  piece: Piece,
  from: CoordSpacelike,
  to: CoordSpacelike,
): void => {
  if (! Pieces.isPawnlike(piece)) return
  if (Math.abs(to.x - from.x) !== 1) return
  if (Board.getPiece(to, board) !== Piece.E) return

  const capturedPos = { x: to.x, y: from.y }
  const capturedPiece = Board.getPiece(capturedPos, board)
  if (Pieces.getPlayer(capturedPiece) !== Players.opponent(Pieces.getPlayer(piece)!)) return
  if (! Pieces.isPawnlike(capturedPiece)) return
  Board.setPiece(capturedPos, board, Piece.E)
}

const applyPhysicalCastlingRookMove = (
  board: Board,
  piece: Piece,
  from: CoordSpacelike,
  to: CoordSpacelike,
): void => {
  if (piece !== Piece.KW && piece !== Piece.KB) return
  if (from.x !== Board.KING_HOME_FILE || Math.abs(to.x - from.x) !== 2) return

  const rook = piece === Piece.KW ? Piece.RW : Piece.RB
  if (to.x === Board.KING_HOME_FILE + 2) {
    Board.setPiece({ x: Board.getKingSideRookFile(board), y: from.y }, board, Piece.E)
    Board.setPiece({ x: Board.KING_HOME_FILE + 1, y: from.y }, board, rook)
  }
  else if (to.x === Board.KING_HOME_FILE - 2) {
    Board.setPiece({ x: Board.getQueenSideRookFile(), y: from.y }, board, Piece.E)
    Board.setPiece({ x: Board.KING_HOME_FILE - 1, y: from.y }, board, rook)
  }
}

const getMovePath = (
  multiverse: Multiverse,
  move: Move,
  player: Player,
): { path: Coord[], slidingType: number } => {
  const board = Multiverse.getBoard(multiverse, move.from, player)
  if (! board) return { path: [], slidingType: 0 }

  const piece = Board.getPiece(move.from, board)
  if (! isSlidingPiece(piece)) return { path: [], slidingType: 0 }

  const delta = {
    x: move.to.x - move.from.x,
    y: move.to.y - move.from.y,
    t: move.to.t - move.from.t,
    l: move.to.l - move.from.l,
  }
  const step = {
    x: Math.sign(delta.x),
    y: Math.sign(delta.y),
    t: Math.sign(delta.t),
    l: Math.sign(delta.l),
  }
  const slidingType = [step.x, step.y, step.t, step.l].filter(Boolean).length
  if (slidingType === 0) return { path: [], slidingType: 0 }

  const path: Coord[] = []
  for (
    let current = addCoordDelta(multiverse, move.from, step);
    ! Coord.isSameBoard(current, move.to) || ! Coord.isSameSpace(current, move.to);
    current = addCoordDelta(multiverse, current, step)
  ) {
    path.push(current)
  }

  return { path, slidingType }
}

const isSlidingPiece = (piece: Piece): boolean => (
  piece === Piece.RW || piece === Piece.RB
  || piece === Piece.BW || piece === Piece.BB
  || piece === Piece.UW || piece === Piece.UB
  || piece === Piece.DW || piece === Piece.DB
  || piece === Piece.SW || piece === Piece.SB
  || piece === Piece.QW || piece === Piece.QB
  || piece === Piece.YW || piece === Piece.YB
)

const hasSlidingPieceWithType = (
  board: Board,
  square: CoordSpacelike,
  player: Player,
  slidingType: number,
): boolean => {
  const piece = Board.getPiece(square, board)
  if (Pieces.getPlayer(piece) !== player) return false
  if (piece === Piece.QW || piece === Piece.QB || piece === Piece.YW || piece === Piece.YB) return slidingType >= 1 && slidingType <= 4
  if (piece === Piece.RW || piece === Piece.RB) return slidingType === 1
  if (piece === Piece.BW || piece === Piece.BB) return slidingType === 2
  if (piece === Piece.UW || piece === Piece.UB) return slidingType === 3
  if (piece === Piece.DW || piece === Piece.DB) return slidingType === 4
  if (piece === Piece.SW || piece === Piece.SB) return slidingType === 1 || slidingType === 2
  return false
}

const isRoyalAt = (
  board: Board,
  square: CoordSpacelike,
  player: Player,
): boolean => {
  const piece = Board.getPiece(square, board)
  return Pieces.getPlayer(piece) === player && Pieces.isRoyal(piece)
}

const semimoveCreatesBoardAt = (
  loc: Semimove,
  t: number,
  isNext: (sourceT: number, targetT: number) => boolean,
): boolean => {
  if (loc.kind === 'null') return false
  return isNext(extractSemimoveTimelike(loc).t, t)
}

const extractSemimoveBoard = (loc: Semimove): Board | null => {
  if (loc.kind === 'null') return null
  return loc.board
}

const extractSemimoveTimelike = (loc: Semimove): CoordTimelike => {
  switch (loc.kind) {
    case 'physical':
      return loc.move.from
    case 'arriving':
      return loc.move.to
    case 'departing':
      return loc.from
    case 'null':
      return loc.tl
  }
}

const cloneSemimove = (loc: Semimove): Semimove => {
  switch (loc.kind) {
    case 'physical':
      return { ...loc }
    case 'arriving':
      return { ...loc }
    case 'departing':
      return { ...loc }
    case 'null':
      return { kind: 'null', tl: { ...loc.tl } }
  }
}

const cloneHypercuboid = ({ axes }: Hypercuboid): Hypercuboid => ({
  axes: axes.map(axis => new Set(axis)),
})

const removeHypercuboidSlice = (
  hc: Hypercuboid,
  slice: HypercuboidSlice,
): HypercuboidSearchSpace => {
  const result: HypercuboidSearchSpace = { hcs: [] }
  const remaining = cloneHypercuboid(hc)

  for (const [axis, fixedCoords] of slice.fixedAxes) {
    const split = cloneHypercuboid(remaining)
    split.axes[axis] = setMinus(split.axes[axis], fixedCoords)
    remaining.axes[axis] = new Set(fixedCoords)
    if (split.axes[axis].size > 0) result.hcs.push(split)
  }

  return result
}

const removeHypercuboidSliceCarefully = (
  hc: Hypercuboid,
  slice: HypercuboidSlice,
): HypercuboidSearchSpace => {
  if (! hypercuboidIntersectsSlice(hc, slice)) return { hcs: [hc] }

  return removeHypercuboidSlice(hc, createSlice(
    [...slice.fixedAxes].map(([axis, coords]) => [
      axis,
      setIntersection(hc.axes[axis], coords),
    ]),
  ))
}

const hypercuboidIntersectsSlice = (
  hc: Hypercuboid,
  slice: HypercuboidSlice,
): boolean => {
  for (const [axis, coords] of slice.fixedAxes) {
    if (! [...coords].some(coord => hc.axes[axis].has(coord))) return false
  }
  return true
}

const removeSelectedPointSlice = (point: number[]): HypercuboidSlice => {
  return createSlice(point.map((coord, axis) => [axis, new Set([coord])]))
}

const hypercuboidSliceContains = (
  slice: HypercuboidSlice,
  point: number[],
): boolean => {
  for (const [axis, coords] of slice.fixedAxes) {
    if (! coords.has(point[axis])) return false
  }
  return true
}

const createSlice = (
  fixedAxes: Array<[number, Set<number>]>,
): HypercuboidSlice => ({
  fixedAxes: new Map(fixedAxes),
})

const setMinus = <T>(a: Set<T>, b: Set<T>): Set<T> => {
  const result = new Set(a)
  for (const item of b) result.delete(item)
  return result
}

const setIntersection = <T>(a: Set<T>, b: Set<T>): Set<T> => {
  const result = new Set<T>()
  for (const item of a) {
    if (b.has(item)) result.add(item)
  }
  return result
}

const getOrCreate = <K, V>(map: Map<K, V[]>, key: K): V[] => {
  const existing = map.get(key)
  if (existing) return existing

  const created: V[] = []
  map.set(key, created)
  return created
}

const addCoordDelta = (
  multiverse: Multiverse,
  coord: Coord,
  delta: { x: number, y: number, t: number, l: number },
): Coord => ({
  x: coord.x + delta.x,
  y: coord.y + delta.y,
  t: coord.t + delta.t,
  l: Multiverse.addLineDelta(multiverse, coord.l, delta.l),
})

const coordKey = ({ x, y, t, l }: Coord): string => `${Multiverse.lineKey(l)},${t},${x},${y}`

const coordTimelikeKey = ({ t, l }: CoordTimelike): string => `${Multiverse.lineKey(l)},${t}`

const edgeKey = (u: number, v: number): string => `${u},${v}`

const addGraphEdge = (
  edges: Map<number, Set<number>>,
  u: number,
  v: number,
): void => {
  getOrCreateSet(edges, u).add(v)
  getOrCreateSet(edges, v).add(u)
}

const getOrCreateSet = <K, V>(map: Map<K, Set<V>>, key: K): Set<V> => {
  const existing = map.get(key)
  if (existing) return existing

  const created = new Set<V>()
  map.set(key, created)
  return created
}

const findMatching = (
  dimension: number,
  edges: Map<number, Set<number>>,
  mustInclude: number[],
): Array<[number, number]> | null => {
  const matched = new Set<number>()
  const pairs: Array<[number, number]> = []

  const search = (): boolean => {
    const u = mustInclude.find(axis => ! matched.has(axis))
    if (u === undefined) return true

    for (const v of [...(edges.get(u) ?? [])].sort((a, b) => a - b)) {
      if (v < 0 || v >= dimension || matched.has(v)) continue

      matched.add(u)
      matched.add(v)
      pairs.push([u, v])
      if (search()) return true
      pairs.pop()
      matched.delete(u)
      matched.delete(v)
    }

    return false
  }

  return search() ? pairs.slice() : null
}

export namespace GameState {
  export const MOVE_ORDER_STRIDE = 1000000

  export const create = (
    actions: Action[] = [],
    pendingMoves: Move[] = [],
    initialMultiverse: Multiverse = Multiverse.createInitial(),
  ): GameState => {
    let multiverseCommitted = initialMultiverse
    let player = Player.W

    actions.forEach((action, actionIndex) => {
      multiverseCommitted = applyMoves(
        action.moves,
        `action ${actionIndex + 1}`,
        player,
        multiverseCommitted,
        actionIndex * MOVE_ORDER_STRIDE,
      )
      if (! hasSubmittedPresentMoves(multiverseCommitted, player)) {
        throw new Error(`5dpgn action ${actionIndex + 1} does not submit the present`)
      }
      player = Players.opponent(player)
    })

    const multiverse = applyMoves(
      pendingMoves,
      'pending move',
      player,
      multiverseCommitted,
      actions.length * MOVE_ORDER_STRIDE,
    )

    return {
      initialMultiverse,
      actions,
      multiverseCommitted,
      multiverse,
      player,
      actionIndex: actions.length,
      pendingMoves,
    }
  }

  export const extractActions = (multiverse: Multiverse): Action[] => {
    const byAction = new Map<number, Map<number, Move>>()
    let fallbackOrder = 0

    for (const [, line] of Multiverse.getLineEntries(multiverse)) {
      if (! line) continue

      for (const [, board] of Line.getBoardEntries(line)) {
        if (! board?.createdBy) continue
        if (board.createdByRole !== 'both' && board.createdByRole !== 'target') continue

        const order = board.createdByOrder ?? fallbackOrder ++
        const actionIndex = Math.floor(order / MOVE_ORDER_STRIDE)
        const moveIndex = order % MOVE_ORDER_STRIDE
        const moves = byAction.get(actionIndex) ?? new Map<number, Move>()
        moves.set(moveIndex, board.createdBy)
        byAction.set(actionIndex, moves)
      }
    }

    return [...byAction.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, moves]) => ({
        moves: [...moves.entries()]
          .sort(([a], [b]) => a - b)
          .map(([, move]) => move),
      }))
  }

  export const hasSubmittedPresentMoves = (multiverse: Multiverse, player: Player): boolean => {
    return Multiverse.hasSubmittedPresentMoves(multiverse, player)
  }

  export const applyLegalAction = (state: GameState, action: Action): GameState => {
    if (state.pendingMoves.length > 0) throw new Error('Cannot apply an action while moves are pending')
    if (action.moves.length === 0) throw new Error('Cannot apply an empty action')

    let multiverse = state.multiverseCommitted
    for (const [index, move] of action.moves.entries()) {
      const end = Multiverse.getTimelineEnd(multiverse, move.from.l)
      if (end?.m !== Coord.boardIndex(move.from, state.player)) {
        throw new Error('Action must move from a timeline frontier')
      }
      const order = state.actionIndex * MOVE_ORDER_STRIDE + index
      assertLegalMove(multiverse, move, state.player, `action ${state.actionIndex + 1}, move ${index + 1}`, order)
      multiverse = Multiverse.applyMove(move, state.player, multiverse, order)
    }
    if (! hasSubmittedPresentMoves(multiverse, state.player)) {
      throw new Error('Action does not submit the present')
    }
    if (Multiverse.isInCheck(multiverse, state.player)) {
      throw new Error('Action leaves the player in check')
    }

    return {
      ...state,
      actions: [...state.actions, action],
      actionIndex: state.actionIndex + 1,
      player: Players.opponent(state.player),
      multiverseCommitted: multiverse,
      multiverse,
      pendingMoves: [],
    }
  }

  export const findLegalAction = ({
    multiverse,
    player,
  }: Pick<GameState, 'multiverse' | 'player'>): Action | null => {
    return findLegalActionHypercuboid(multiverse, player)
  }

  export const findLegalActionNaive = ({
    multiverse,
    player,
  }: Pick<GameState, 'multiverse' | 'player'>): Action | null => {
    const present = Multiverse.getPresent(multiverse, player)
    if (present === null) return null

    const [lMin, lMax] = Multiverse.getLBoundaries(multiverse)
    const initialLineLimit = player === Player.B ? lMax + 1 : lMin - 1
    return findLegalActionImpl(multiverse, player, present.m, [], initialLineLimit, false)
  }

  export const findPassCheckWarnings = ({
    multiverse,
    player,
    includePhantom = false,
  }: Pick<GameState, 'multiverse' | 'player'> & { includePhantom?: boolean }): CheckWarningBoard[] => {
    const attackingPlayer = Players.opponent(player)
    const warnings: CheckWarningBoard[] = []
    const warningKeys = new Set<string>()
    const { mandatory } = Multiverse.getTimelineStatus(multiverse, player)
    const mandatoryLines = new Set(mandatory.map(Multiverse.lineKey))
    const currentChecks = new Set(
      Multiverse.findChecks(multiverse, attackingPlayer).map(getMoveKey),
    )
    const addWarning = (l: number, m: number) => {
      const key = `${Multiverse.lineKey(l)}:${m}`
      if (warningKeys.has(key)) return
      warningKeys.add(key)
      warnings.push({ l, m })
    }

    for (const l of mandatory) {
      const line = Multiverse.getLine(multiverse, l)
      if (! line) continue

      const m = Line.getLatestBoardIndex(line)
      if (m === null || m % 2 !== player) continue

      const passedMultiverse = Multiverse.createPass(multiverse, player, [l])
      if (Multiverse.findChecks(passedMultiverse, attackingPlayer).some((check) => (
        ! currentChecks.has(getMoveKey(check))
      ))) {
        addWarning(l, m)
      }
    }

    if (includePhantom) {
      const phantom = Multiverse.createPhantom(multiverse, player)
      for (const check of Multiverse.findChecks(phantom, attackingPlayer)) {
        if (currentChecks.has(getMoveKey(check))) continue

        const l = check.to.l
        if (! mandatoryLines.has(Multiverse.lineKey(l))) continue

        const m = Coord.boardIndex(check.to, attackingPlayer) - 1
        const line = Multiverse.getLine(multiverse, l)
        if (m % 2 === player && Line.getLatestBoardIndex(line) === m) {
          addWarning(l, m)
        }
      }
    }

    return warnings
  }

  const getMoveKey = ({ from, to }: Move): string => (
    `${Multiverse.lineKey(from.l)}:${from.t}:${from.x}:${from.y}->${Multiverse.lineKey(to.l)}:${to.t}:${to.x}:${to.y}`
  )

  export const getCheckmateResult = (
    state: Pick<GameState, 'multiverse' | 'player'>,
  ): CheckmateResult => {
    const legalAction = GameState.findLegalAction(state)
    if (legalAction !== null) {
      return {
        status: 'not-checkmate',
        legalAction,
        checks: [],
      }
    }

    const attackingPlayer = Players.opponent(state.player)
    const checks = Multiverse.findChecks(
      Multiverse.createPhantom(state.multiverse, state.player),
      attackingPlayer,
    )

    return {
      status: checks.length > 0 ? 'checkmate' : 'stalemate',
      legalAction: null,
      checks,
    }
  }

  export const getCheckmateStatus = (
    state: Pick<GameState, 'multiverse' | 'player'>,
  ): CheckmateStatus => (
    GameState.getCheckmateResult(state).status
  )

  export const isCheckmate = (
    state: Pick<GameState, 'multiverse' | 'player'>,
  ): boolean => (
    GameState.getCheckmateStatus(state) === 'checkmate'
  )

  export const isStalemate = (
    state: Pick<GameState, 'multiverse' | 'player'>,
  ): boolean => (
    GameState.getCheckmateStatus(state) === 'stalemate'
  )

  const findLegalActionImpl = (
    multiverse: Multiverse,
    player: Player,
    presentM: number,
    moves: Move[],
    lineLimit: number,
    hasBranched: boolean,
  ): Action | null => {
    if (Multiverse.hasSubmittedPresentMoves(multiverse, player)) return { moves }

    for (const from of Multiverse.getMovablePieces(multiverse, player, presentM)) {
      for (const to of Multiverse.getMoveTargets(multiverse, from, player)) {
        const move = { from, to }
        const branching = isBranchingMove(multiverse, move, player)
        if (! branching && (hasBranched || isLineOutOfSearchOrder(player, to.l, lineLimit))) {
          continue
        }

        const multiverseNext = Multiverse.applyMove(move, player, multiverse)
        const legalAction = findLegalActionImpl(
          multiverseNext,
          player,
          presentM,
          [...moves, move],
          branching ? lineLimit : to.l,
          hasBranched || branching,
        )
        if (legalAction !== null) return legalAction
      }
    }

    return null
  }

  const isBranchingMove = (
    multiverse: Multiverse,
    { to }: Move,
    player: Player,
  ): boolean => {
    const line = Multiverse.getLine(multiverse, to.l)
    const latestM = Line.getLatestBoardIndex(line)
    if (latestM === null) return false
    return Coord.boardIndex(to, player) < latestM
  }

  const isLineOutOfSearchOrder = (
    player: Player,
    l: number,
    lineLimit: number,
  ): boolean => {
    const order = Multiverse.compareLines(l, lineLimit)
    return player === Player.B ? order > 0 : order < 0
  }

  const applyMoves = (
    moves: Move[],
    label: string,
    player: Player,
    multiverseOld: Multiverse,
    orderBase: number,
  ): Multiverse => (
    moves.reduce((multiverse, move, index) => {
      const order = orderBase + index
      assertLegalMove(multiverse, move, player, `${label}, move ${index + 1}`, order)
      return Multiverse.applyMove(move, player, multiverse, order)
    }, multiverseOld)
  )

  const assertLegalMove = (
    multiverse: Multiverse,
    move: Move,
    player: Player,
    label: string,
    order: number,
  ): void => {
    const board = Multiverse.getBoard(multiverse, move.from, player)
    if (isBoardCreatedInSameAction(board, player, order)) {
      throw new Error(`Illegal 5dpgn move in ${label}: ${formatCoord(multiverse, move.from, player)} was already submitted this turn`)
    }

    const targets = Multiverse.getMoveTargets(multiverse, move.from, player)
    if (targets.some(target => Coord.isSameBoard(target, move.to) && Coord.isSameSpace(target, move.to))) return
    throw new Error(`Illegal 5dpgn move in ${label}: ${formatCoord(multiverse, move.from, player)} to ${formatCoord(multiverse, move.to, player)}`)
  }

  const isBoardCreatedInSameAction = (
    board: Board | null,
    player: Player,
    order: number,
  ): boolean => {
    if (! board) return false
    if (board.createdByPlayer !== player) return false
    if (board.createdByOrder === null) return false
    return Math.floor(board.createdByOrder / MOVE_ORDER_STRIDE) === Math.floor(order / MOVE_ORDER_STRIDE)
  }

  const formatCoord = (multiverse: Multiverse, coord: Coord, player: Player): string => {
    const board = Multiverse.getBoard(multiverse, coord, player)
    const height = board ? Board.getSize(board).height : STANDARD_BOARD_SIZE.height
    return `(${coord.l}T${coord.t})${String.fromCharCode(97 + coord.x)}${height - coord.y}`
  }
}
