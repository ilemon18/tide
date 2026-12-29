// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '../lib/ipc'
import { useSettings } from './settings'
vi.mock('./settings', async () => {
  const { create } = await import('zustand')
  return { useSettings: create(() => ({ terminalEnabled: true })) }
})
vi.mock('../lib/ipc', () => ({
  api: { ptyAck: vi.fn().mockResolvedValue(undefined), ptyClose: vi.fn().mockResolvedValue(undefined) },
  errorText: String,
}))
vi.mock('./workspace', () => ({
  activeRoot: () => null,
  useWorkspace: { getState: () => ({ activeRootId: null }), subscribe: vi.fn(() => () => {}) },
}))
const { listen } = vi.hoisted(() => ({ listen: vi.fn() }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'win-test' }) }))
vi.mock('@tauri-apps/api/event', () => ({ listen }))
import { beginPtyOpen, registerPtyHandler, setupPtyEvents, useTerminal } from './terminal'
beforeEach(() => {
  useSettings.setState({ terminalEnabled: true })
  vi.useFakeTimers()
  vi.clearAllMocks()
  useTerminal.getState().closeAll()
})
afterEach(async () => {
  useTerminal.getState().closeAll()
  await vi.runAllTimersAsync()
  vi.useRealTimers()
})

it('restarts ordinal numbering only after every terminal closes and keeps identifiers unique', () => {
  const first = useTerminal.getState().open()
  const second = useTerminal.getState().open()
  useTerminal.getState().close(first)
  expect(useTerminal.getState().tabs[0].ordinal).toBe(2)
  const third = useTerminal.getState().open()
  expect(useTerminal.getState().tabs.find((tab) => tab.id === third)?.ordinal).toBe(3)
  useTerminal.getState().closeAll()
  const next = useTerminal.getState().open()
  expect(next).not.toBe(first)
  expect(useTerminal.getState().tabs[0].ordinal).toBe(1)
  expect(second).not.toBe(third)
})
it('keeps left and right pins in their partitions and preserves PTY identity while sorting', () => {
  const left = useTerminal.getState().open(),
    a = useTerminal.getState().open(),
    b = useTerminal.getState().open(),
    right = useTerminal.getState().open()
  useTerminal.getState().setPtyId(a, 'pty-a')
  useTerminal.getState().pin(left, 'left')
  useTerminal.getState().pin(right, 'right')
  useTerminal.getState().reorder(a, b, true)
  expect(useTerminal.getState().tabs.map((tab) => tab.id)).toEqual([left, b, a, right])
  useTerminal.getState().reorder(a, left, false)
  expect(useTerminal.getState().tabs.map((tab) => tab.id)).toEqual([left, b, a, right])
  expect(useTerminal.getState().tabs.find((tab) => tab.id === a)?.ptyId).toBe('pty-a')
  expect(api.ptyClose).not.toHaveBeenCalled()
})
it('closes exited terminals without touching running shells or pinned tabs and reaps all PTYs on Close all', async () => {
  const running = useTerminal.getState().open(),
    exited = useTerminal.getState().open(),
    pinned = useTerminal.getState().open()
  for (const id of [running, exited, pinned]) useTerminal.getState().setPtyId(id, `pty-${id}`)
  useTerminal.getState().markExited(`pty-${exited}`)
  useTerminal.getState().markExited(`pty-${pinned}`)
  useTerminal.getState().pin(pinned, 'right')
  useTerminal.getState().closeMatching(running, 'exited')
  expect(useTerminal.getState().tabs.map((tab) => tab.id)).toEqual([running, pinned])
  useTerminal.getState().closeAll()
  await vi.runAllTimersAsync()
  expect(api.ptyClose).toHaveBeenCalledTimes(3)
  expect(useTerminal.getState()).toMatchObject({
    tabs: [],
    activeId: null,
    visible: false,
    maximized: false,
  })
})

it('hands off a requested command only to the fresh shell, never on restart or project switch', () => {
  const terminal = useTerminal.getState()
  const id = terminal.open('/one', '', 'pnpm dev')
  expect(terminal.setPtyId(id, 'pty-1')).toBe('pnpm dev')
  expect(terminal.setPtyId(id, 'pty-2')).toBeUndefined()
  terminal.restart(id)
  expect(terminal.setPtyId(id, 'pty-3')).toBeUndefined()
  const next = terminal.open('/one', '', 'npm test')
  terminal.reportFailure(next, 0, true)
  terminal.retarget('/two')
  terminal.reportFailure(next, 0, true)
  expect(useTerminal.getState().tabs.find(tab => tab.id === next)?.failed).toBe(false)
  expect(terminal.setPtyId(next, 'pty-4')).toBeUndefined()
  const invalid = terminal.open('/one', '', 'npm test\nmore')
  expect(terminal.setPtyId(invalid, 'pty-5')).toBeUndefined()
})

it('shares scoped listeners, replays early output and discards data after close', async () => {
  const unlisten = vi.fn()
  listen.mockResolvedValueOnce(unlisten).mockRejectedValueOnce(new Error('exit listener failed'))
  await expect(setupPtyEvents()).rejects.toThrow('exit listener failed')
  expect(unlisten).toHaveBeenCalledOnce()
  listen.mockClear()
  listen.mockResolvedValue(unlisten)
  await Promise.all([setupPtyEvents(), setupPtyEvents()])
  expect(listen).toHaveBeenCalledTimes(2)
  expect(listen).toHaveBeenNthCalledWith(1, 'pty:data:win-test', expect.any(Function), { target: 'win-test' })
  expect(listen).toHaveBeenNthCalledWith(2, 'pty:exit:win-test', expect.any(Function), { target: 'win-test' })
  const data = (id: string, text: string, checkpoint?: number) =>
    listen.mock.calls[0][1]({ payload: { id, data: text, checkpoint } })
  const exit = (id: string) => listen.mock.calls[1][1]({ payload: { id } })

  const terminal = useTerminal.getState()
  const first = terminal.open(null)
  const second = terminal.open('/repo', '', 'npm test')
  const finishFirst = beginPtyOpen()
  const finishSecond = beginPtyOpen()
  const write = vi.fn()
  data('pty-2', 'early error', 1)
  expect(api.ptyAck).toHaveBeenCalledExactlyOnceWith('pty-2', 1)
  exit('pty-2')
  data('pty-1', 'prompt')
  const active = registerPtyHandler('pty-1', write)
  expect(active.backlog).toBe('prompt')
  terminal.setPtyId(first, 'pty-1')
  finishFirst()
  const stopped = registerPtyHandler('pty-2', write)
  expect(stopped.backlog).toBe('early error')
  expect(terminal.setPtyId(second, 'pty-2')).toBeUndefined()
  finishSecond()
  expect(useTerminal.getState().tabs[1].exited).toBe(true)
  data('pty-1', 'live')
  expect(write).toHaveBeenCalledWith('live')
  data('pty-1', 'batch', 2)
  expect(api.ptyAck).toHaveBeenCalledOnce()
  write.mock.calls[1][1]()
  expect(api.ptyAck).toHaveBeenLastCalledWith('pty-1', 2)
  exit('pty-1')
  expect(useTerminal.getState().tabs[0].exited).toBe(true)
  terminal.close(first)
  data('pty-1', 'late')
  const detached = registerPtyHandler('pty-1', write)
  expect(detached.backlog).toBe('')
  expect(write).toHaveBeenCalledTimes(2)
  detached.unregister()
  stopped.unregister()
  active.unregister()
})

it('opens and focuses the first terminal in one store update', () => {
  const before = useTerminal.getState().focusSeq
  const update = vi.fn()
  const unsubscribe = useTerminal.subscribe(update)
  useTerminal.getState().toggle()
  unsubscribe()
  expect(update).toHaveBeenCalledOnce()
  expect(useTerminal.getState()).toMatchObject({ visible: true, focusSeq: before + 1 })
  expect(useTerminal.getState().tabs).toHaveLength(1)
})

it('consumes a service launch once and never types it into a second shell', async () => {
  const { claimService } = await import('./terminal')
  const store = useTerminal.getState()
  const id = store.open('/repo', '', 'pnpm dev', true)
  const source = useTerminal.getState().tabs.find(tab => tab.id === id)!
  expect(claimService(source)).toBe(true)
  expect(claimService(source)).toBe(false)
  expect(store.setPtyId(id, 'service')).toBeUndefined()
  store.markExited('service', 17)
  expect(useTerminal.getState().tabs.find(tab => tab.id === id)?.exitCode).toBe(17)
  store.retarget('/other')
  expect(claimService(source)).toBe(false)
  expect(useTerminal.getState().tabs.find(tab => tab.id === id)?.service).toBeUndefined()
})

it('preserves existing sessions while disabled and never respawns on project switch', () => {
  const terminal = useTerminal.getState()
  const id = terminal.open('/one')
  const existing = useTerminal.getState().tabs[0]
  useSettings.setState({ terminalEnabled: false })
  expect(terminal.open('/one', '', 'npm run dev', true)).toBe('')
  terminal.restart(id)
  expect(useTerminal.getState().tabs).toEqual([existing])
  terminal.retarget('/two')
  expect(useTerminal.getState().tabs).toEqual([])
  terminal.toggle()
  expect(useTerminal.getState().visible).toBe(false)
})
