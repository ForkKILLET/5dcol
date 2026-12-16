import { afterEach, expect, it, vi } from 'vitest'
import { LEGACY_SERVER, OFFICIAL_SERVER, normalizeOnlineServerAddress } from './online'
import { useLastRoom } from './lastRoom'
import { useStudyWorkspaces } from './study'

afterEach(() => vi.unstubAllGlobals())

it('redirects old official links without rewriting custom servers or the direct endpoint', () => {
  for (const address of [LEGACY_SERVER, LEGACY_SERVER + '/', 'genshin.oi.dog:5161', '5dcol.icelava.top']) {
    expect(normalizeOnlineServerAddress(address)).toBe(OFFICIAL_SERVER)
  }
  for (const address of ['https://genshin.asm.ms:5161', 'https://example.com:5161', 'https://genshin.oi.dog:5162']) {
    expect(normalizeOnlineServerAddress(address)).toBe(address)
  }
})

it('recovers the previous room and study workspace, preferring an existing new cursor', () => {
  const old = { recordCursor: { recordLineId: 0, recordActionIndex: 1 } }
  const recent = { recordCursor: { recordLineId: 0, recordActionIndex: 3 } }
  const data = new Map([
    ['5dcol.lastRoom', JSON.stringify({ kind: 'online-study', serverAddress: LEGACY_SERVER, roomId: 'a', updatedAt: 1 })],
    ['5dcol.studyWorkspaces', JSON.stringify({ version: 1, workspaces: {
      [`online:${LEGACY_SERVER}:a`]: old,
      [`online:${LEGACY_SERVER}:b`]: old,
      [`online:${OFFICIAL_SERVER}:b`]: recent,
      local: old,
    } })],
  ])
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => data.get(key) ?? null } })
  expect(useLastRoom().lastRoom.value).toMatchObject({ serverAddress: OFFICIAL_SERVER, roomId: 'a' })
  const { getStudyWorkspace } = useStudyWorkspaces()
  expect(getStudyWorkspace(`online:${OFFICIAL_SERVER}:a`)).toEqual(old)
  expect(getStudyWorkspace(`online:${OFFICIAL_SERVER}:b`)).toEqual(recent)
  expect(getStudyWorkspace('local')).toEqual(old)
})
