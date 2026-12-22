import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const agentMenuBarRecentFiles = vi.fn().mockResolvedValue(undefined)
vi.mock('./ipc', () => ({ api: { agentMenuBarRecentFiles } }))

describe('noteRecentFile', () => {
  beforeEach(() => { vi.useFakeTimers(); agentMenuBarRecentFiles.mockClear(); vi.resetModules() })
  afterEach(() => { vi.useRealTimers() })

  async function fresh() {
    // Re-import after resetModules so each test starts with an empty list
    return import('./menuBarRecentFiles')
  }

  it('records a file and flushes after debounce', async () => {
    const { noteRecentFile } = await fresh()
    noteRecentFile('/repo', 'src/main.ts', 'main.ts')
    expect(agentMenuBarRecentFiles).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(agentMenuBarRecentFiles).toHaveBeenCalledWith([{ root: '/repo', rel: 'src/main.ts', name: 'main.ts' }])
  })

  it('dedupes and moves existing entry to front', async () => {
    const { noteRecentFile } = await fresh()
    noteRecentFile('/repo', 'a.ts', 'a.ts')
    noteRecentFile('/repo', 'b.ts', 'b.ts')
    noteRecentFile('/repo', 'a.ts', 'a.ts')
    vi.runAllTimers()
    const sent = agentMenuBarRecentFiles.mock.calls.at(-1)![0]
    expect(sent[0].rel).toBe('a.ts')
    expect(sent[1].rel).toBe('b.ts')
    expect(sent).toHaveLength(2)
  })

  it('caps the list at MAX_RECENT (8)', async () => {
    const { noteRecentFile } = await fresh()
    for (let i = 0; i < 10; i++) noteRecentFile('/repo', `f${i}.ts`, `f${i}.ts`)
    vi.runAllTimers()
    expect(agentMenuBarRecentFiles.mock.calls.at(-1)![0]).toHaveLength(8)
  })

  it('ignores empty root or rel', async () => {
    const { noteRecentFile } = await fresh()
    noteRecentFile('', 'a.ts', 'a.ts')
    noteRecentFile('/repo', '', 'a.ts')
    vi.runAllTimers()
    expect(agentMenuBarRecentFiles).not.toHaveBeenCalled()
  })
})
