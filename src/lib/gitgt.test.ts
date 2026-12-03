import { expect, it, vi } from 'vitest'

const { openPage } = vi.hoisted(() => ({ openPage: vi.fn().mockResolvedValue(undefined) }))
vi.mock('./update', () => ({ updateApi: { openPage } }))
vi.mock('./ipc', () => ({ errorText: (error: unknown) => String(error) }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: vi.fn() }) } }))

import { GITGT_URL, openGitGT } from './gitgt'

it('opens the fixed GitGT page through the trusted browser opener', async () => {
  await openGitGT()
  expect(GITGT_URL).toBe('https://github.com/biugle/gitgt')
  expect(openPage).toHaveBeenCalledExactlyOnceWith(GITGT_URL)
})
