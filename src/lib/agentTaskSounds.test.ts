// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../store/settings'
import { playTaskSound } from './agentTaskSounds'

it('prioritizes enabled sounds, limits bursts and tolerates blocked playback', async () => {
  let now = 0
  const urls: string[] = []
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    urls.push(this.getAttribute('src')!)
    return Promise.reject(new Error('blocked'))
  })
  try {
    const enabled = { ...DEFAULT_SETTINGS, agentTaskSounds: true }
    const batch = new Set(['completed', 'failed', 'waiting'] as const)
    playTaskSound(batch, DEFAULT_SETTINGS)
    expect(urls).toHaveLength(0)
    playTaskSound(batch, enabled)
    now = 1999
    playTaskSound(batch, enabled)
    now = 2000
    playTaskSound(batch, { ...enabled, agentWaitingSound: false })
    now = 4000
    playTaskSound(batch, { ...enabled, agentWaitingSound: false, agentFailedSound: false, agentCompletedSound: false })
    playTaskSound(new Set(['review']), enabled)
    now = 6000
    playTaskSound(new Set(['plan']), { ...enabled, agentPlanSound: false })
    playTaskSound(new Set(['plan', 'waiting', 'completed']), enabled)
    await Promise.resolve()
    playTaskSound(new Set(['failed']), enabled)
    expect(urls).toEqual(['/sounds/agent/waiting.wav', '/sounds/agent/failed.wav',
      '/sounds/agent/completed.wav', '/sounds/agent/plan.wav', '/sounds/agent/failed.wav'])
  } finally {
    vi.restoreAllMocks()
  }
})
