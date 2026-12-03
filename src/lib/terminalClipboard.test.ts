// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
const plugin = vi.hoisted(() => ({
  readText: vi.fn(), writeText: vi.fn(), writeHtml: vi.fn(),
}))
vi.mock('@tauri-apps/plugin-clipboard-manager', () => plugin)
const toast = vi.hoisted(() => vi.fn())
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast }) } }))
vi.mock('../i18n', () => ({ t: (key: string) => key }))

import { copyTerminalHtml, copyTerminalSelection, readClipboardText } from './terminalClipboard'

afterEach(() => { vi.clearAllMocks() })

it('writes the selection as plain text without any fallback path', async () => {
  plugin.writeText.mockResolvedValue(undefined)
  await expect(copyTerminalSelection('npm test')).resolves.toBe(true)
  expect(plugin.writeText).toHaveBeenCalledWith('npm test')
  expect(toast).not.toHaveBeenCalled()
})

it('skips the clipboard for an empty selection instead of clearing it', async () => {
  await expect(copyTerminalSelection('')).resolves.toBe(false)
  expect(plugin.writeText).not.toHaveBeenCalled()
})

it('writes HTML with a plain-text alternative and reports a rejected write', async () => {
  plugin.writeHtml.mockResolvedValue(undefined)
  await expect(copyTerminalHtml('<pre>x</pre>', 'x')).resolves.toBe(true)
  expect(plugin.writeHtml).toHaveBeenCalledWith('<pre>x</pre>', 'x')

  plugin.writeHtml.mockRejectedValue(new Error('denied'))
  await expect(copyTerminalHtml('<pre>x</pre>', 'x')).resolves.toBe(false)
  expect(toast).toHaveBeenCalledWith('copy.clipboardUnavailable', 'error')
})

it('treats an empty or unreadable clipboard as nothing to paste', async () => {
  plugin.readText.mockResolvedValue('')
  await expect(readClipboardText()).resolves.toBeNull()

  plugin.readText.mockRejectedValue(new Error('denied'))
  await expect(readClipboardText()).resolves.toBeNull()
  expect(toast).toHaveBeenCalledWith('copy.clipboardUnavailable', 'error')
  expect(plugin.writeText).not.toHaveBeenCalled()
})