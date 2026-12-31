import { describe, expect, it } from 'vitest'
import type { CustomProvider } from './customProviders'
import { customEffortOptions, officialEffortProfile, suggestedEffortProfile } from './modelEffortProfiles'
import { normalizeEffort } from './agentModelFallbacks'

function provider(baseUrl: string, overrides: Partial<CustomProvider> = {}): CustomProvider {
  return { id: 'cp1', name: 'Provider', cli: 'codex', enabled: true, baseUrl, hasApiKey: true, wireApi: 'responses', models: [], ...overrides }
}

describe('endpoint-specific model capabilities', () => {
  it('uses distinct official tiers for the same DeepSeek model on different endpoints', () => {
    expect(officialEffortProfile(provider('https://api.deepseek.com/v1'), 'deepseek-v4-pro')).toEqual(['low', 'high', 'max'])
    expect(officialEffortProfile(provider('https://workspace.maas.aliyuncs.com/compatible-mode/v1'), 'deepseek-v4-pro')).toEqual(['high', 'max'])
    expect(customEffortOptions(provider('https://api.deepseek.com.evil.example'), 'deepseek-v4-pro')).toEqual([])
  })
  it('keeps verified provider-specific tiers and suggestions for an explicitly compatible Gemini relay', () => {
    const qwen = provider('https://dashscope.aliyuncs.com/compatible-mode/v1')
    expect(customEffortOptions(qwen, 'qwen3.8-max')).toEqual(['low', 'medium', 'xhigh'])
    expect(customEffortOptions(qwen, 'kimi-k3.1-pro')).toEqual(['low', 'medium', 'high', 'max'])
    expect(customEffortOptions(provider('https://api.minimax.io/anthropic', { cli: 'claude' }), 'MiniMax-M3')).toEqual([])
    const relay = provider('https://relay.example')
    expect(customEffortOptions(relay, 'gemini-helium')).toEqual([])
    expect(suggestedEffortProfile(relay, 'google/gemini-helium')).toEqual(['minimal', 'low', 'medium', 'high', 'xhigh'])
  })
  it('preserves explicit empty and declared open Codex effort ids; filters Claude CLI-only values', () => {
    const models = [{ id: 'plain', efforts: [] }, { id: 'future', efforts: ['none', 'high', 'custom-level', 'persistent'] }]
    const direct = provider('https://api.deepseek.com', { models })
    expect(customEffortOptions(direct, 'plain')).toEqual([])
    expect(customEffortOptions(direct, 'future')).toEqual(['none', 'high', 'custom-level', 'persistent'])
    expect(normalizeEffort('codex', 'future', undefined, 'custom-level', customEffortOptions(direct, 'future'))).toBe('custom-level')
    expect(customEffortOptions({ ...direct, cli: 'claude' }, 'future')).toEqual(['high'])
    expect(normalizeEffort('claude', 'future', undefined, 'persistent', ['high'])).toBe('')
  })
  it('does not infer support from a mismatched wire protocol or apply a profile to an empty native endpoint', () => {
    expect(customEffortOptions(provider('https://api.deepseek.com', { wireApi: 'chat' }), 'deepseek-v4-pro')).toEqual([])
    expect(customEffortOptions(provider(''), 'gpt-6.3-astra')).toBeUndefined()
  })
})
