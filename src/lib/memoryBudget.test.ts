import { afterEach, describe, expect, it, vi } from 'vitest'
import { budget, setMemoryProfile, subscribeMemoryProfile } from './memoryBudget'

afterEach(() => setMemoryProfile('normal'))

describe('memory profile', () => {
  it('notifies subscribers once per effective change', () => {
    const listener = vi.fn()
    const stop = subscribeMemoryProfile(listener)
    setMemoryProfile('light')
    setMemoryProfile('light')
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    setMemoryProfile('normal')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('reads tighter tree, terminal and Agent limits at use time', () => {
    const normal = {
      restore: budget.restoreConcurrency(),
      directories: budget.treeCachedDirs(),
      chains: budget.folderChains(),
      backlog: budget.terminalBacklogChars(),
      messages: budget.agentWorkingMessages(),
      prefetch: budget.agentTranscriptPrefetch(),
    }
    setMemoryProfile('light')
    expect(budget.restoreConcurrency()).toBe(1)
    expect(normal.restore).toBeGreaterThan(1)
    expect(budget.treeCachedDirs()).toBeLessThan(normal.directories)
    expect(budget.folderChains()).toBeLessThan(normal.chains)
    expect(budget.terminalBacklogChars()).toBeLessThan(normal.backlog)
    expect(budget.agentWorkingMessages()).toBeLessThan(normal.messages)
    expect(budget.agentTranscriptPrefetch()).toBeLessThan(normal.prefetch)
  })
})
