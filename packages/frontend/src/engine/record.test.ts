import { Multiverse, type Move } from '@5dcol/core'
import { parseActionTree, RECOVERY_EXPORT_COMMENT } from '@5dcol/core/fiveDPGN'
import { describe, expect, it } from 'vitest'
import { formatRecoveryMove } from './record'

describe('recovery move formatting', () => {
  it.each(['0', '1', '-0', '-1', '-2'])('round-trips timeline %s without exposing internal indices', (label) => {
    const move: Move = {
      from: { l: Multiverse.parseLine(label), t: 1, x: 0, y: 4 },
      to: { l: Multiverse.parseLine(label), t: 1, x: 0, y: 3 },
    }
    const token = formatRecoveryMove(move, { width: 5, height: 5 })
    expect(token).toBe(`(${label}T1)a1(${label}T1)a2`)

    const tree = parseActionTree(`
[Size "5x5"]
[4k/5/5/5/K4:${label}:1:w]
{ ${RECOVERY_EXPORT_COMMENT} }
1w. ${token}
*
`)
    expect(tree.variations[0]?.action.moves).toEqual([move])
  })
})
