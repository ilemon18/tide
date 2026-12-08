import { afterEach, expect, it, vi } from 'vitest'

const { platform } = vi.hoisted(() => ({ platform: { mac: true } }))

vi.mock('./paths', () => ({ isMac: () => platform.mac }))

import { revealInFileManagerKey } from './revealLabel'

afterEach(() => { platform.mac = true })

it.each([
  [true, 'explorer.revealInFinder'],
  [false, 'explorer.revealInFolder'],
] as const)('uses the host file manager wording (mac=%s)', (mac, key) => {
  platform.mac = mac
  expect(revealInFileManagerKey()).toBe(key)
})
