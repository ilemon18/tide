import { expect, it, vi } from 'vitest'
import { clientConfig } from './mcpClientConfig'
import { copyMcpSecret } from './mcpClipboard'

const mock = vi.hoisted(() => ({ control: vi.fn(), write: vi.fn(), toast: vi.fn() }))
vi.mock('./ipc', () => ({ api: { mcpControl: mock.control }, errorText: () => 'offline' }))
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ writeText: mock.write }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: mock.toast }) } }))
vi.mock('../i18n', () => ({ t: (key: string, { label }: { label: string }) => [key, label] }))

it('copies the current config natively after token lookup and keeps write errors private', async () => {
  const build = (token: string) => clientConfig('JSON', 'http://127.0.0.1:17391/mcp', token)
  mock.control.mockResolvedValueOnce('first').mockResolvedValueOnce('rotated')
  await expect(copyMcpSecret('JSON', build)).resolves.toBe(true)
  expect(mock.control).toHaveBeenCalledWith('token')
  expect(mock.write).toHaveBeenCalledWith(build('first'))

  mock.write.mockRejectedValueOnce(new Error(build('rotated')))
  await expect(copyMcpSecret('JSON', build)).resolves.toBe(false)
  expect(mock.write).toHaveBeenLastCalledWith(build('rotated'))
  expect(mock.toast.mock.calls).toEqual([
    [['copy.copied', 'JSON'], 'success'],
    [['copy.failed', 'JSON'], 'error'],
  ])
})
