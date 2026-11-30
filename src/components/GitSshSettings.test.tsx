// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api, open } = vi.hoisted(() => ({ api: { gitSetSshPaths: vi.fn() }, open: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm: vi.fn() }) } }))
import { GitSshSettings } from './GitSshSettings'
const info = { global: { command: '', paths: { keyPath: '', configPath: '' } }, configPath: '/home/user/.ssh/config', effectiveCommand: "ssh -i '/repo/key'", environmentOverride: false, keys: [], hosts: [] }
const run = vi.fn(async (operation: () => Promise<unknown>) => { await operation() })
beforeEach(() => { vi.clearAllMocks(); api.gitSetSshPaths.mockResolvedValue(undefined); open.mockResolvedValue('/home/user/.ssh/id_ed25519') })
afterEach(cleanup)
it('selects a key path without saving it or reloading the draft', async () => {
  render(<GitSshSettings root="/repo" info={info} locked={false} run={run} />)
  fireEvent.click(screen.getAllByRole('button', { name: 'git.ssh.browse' })[0])
  await waitFor(() => expect((screen.getByLabelText('git.ssh.keyFile') as HTMLInputElement).value).toBe('/home/user/.ssh/id_ed25519'))
  expect(api.gitSetSshPaths).not.toHaveBeenCalled()
  expect(run).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
  await waitFor(() => expect(api.gitSetSshPaths).toHaveBeenCalledWith({ keyPath: '/home/user/.ssh/id_ed25519', configPath: '' }, ''))
})
it('restores only the global SSH override and offers no project scope', async () => {
  const configured = { ...info, global: { command: "ssh -i '/global/key'", paths: { keyPath: '/global/key', configPath: '' } } }
  render(<GitSshSettings root="/repo" info={configured} locked={false} run={run} />)
  expect(screen.queryByRole('button', { name: 'git.config.scope' })).toBeNull()
  expect((screen.getByLabelText('git.ssh.keyFile') as HTMLInputElement).value).toBe('/global/key')
  fireEvent.click(screen.getByRole('button', { name: 'git.ssh.useDefault' }))
  await waitFor(() => expect(api.gitSetSshPaths).toHaveBeenCalledWith({ keyPath: '', configPath: '' }, "ssh -i '/global/key'"))
})
