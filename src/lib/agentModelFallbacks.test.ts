import { describe, expect, it } from 'vitest'
import type { AgentCatalog } from './ipc'
import { effortOptions, fallbackEfforts, normalizeEffort } from './agentModelFallbacks'

const codexCatalog: AgentCatalog = {
  provider: 'codex',
  models: [
    { id: 'codex-standard', label: 'Standard', efforts: ['low', 'high'], defaultEffort: 'high' },
    { id: 'codex-extended', label: 'Extended', efforts: ['low', 'max'], defaultEffort: 'low' },
    { id: 'codex-unspecified', label: 'Unspecified', efforts: [], defaultEffort: '' },
  ],
  efforts: ['low', 'high', 'max'],
  defaultModel: '',
}

describe('agent model fallback efforts', () => {
  it('offers only conservative Codex values when discovery fails', () => {
    expect(fallbackEfforts('codex')).toEqual(['low', 'medium', 'high', 'xhigh'])
  })

  it('keeps Claude Code values supported by its CLI', () => {
    expect(fallbackEfforts('claude')).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })

  it('uses only the selected Codex model levels and conservative levels for unknown models', () => {
    expect(effortOptions('codex', 'codex-standard', codexCatalog)).toEqual(['low', 'high'])
    expect(effortOptions('codex', 'custom-model', codexCatalog)).toEqual(fallbackEfforts('codex'))
    expect(effortOptions('codex', 'codex-unspecified', codexCatalog)).toEqual([])
  })

  it('uses the official default model capability rather than the four-level fallback', () => {
    const catalog: AgentCatalog = {
      ...codexCatalog,
      defaultModel: 'astra',
      models: [...codexCatalog.models, {
        id: 'astra', label: 'Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'], defaultEffort: 'medium',
      }],
    }
    expect(effortOptions('codex', '', catalog)).toEqual(catalog.models[3].efforts)
    expect(normalizeEffort('codex', '', catalog, 'persistent')).toBe('persistent')
    expect(normalizeEffort('codex', 'codex-standard', catalog, 'persistent')).toBe('high')
    expect(normalizeEffort('codex', '', catalog, 'unsupported')).toBe('medium')
    expect(normalizeEffort('codex', '', catalog, '')).toBe('')
  })

  it('uses Claude initialization capabilities independently for each alias and default', () => {
    const claude: AgentCatalog = {
      provider: 'claude', defaultModel: 'opus', efforts: ['low', 'high'],
      models: [{ id: 'opus', label: 'Opus', efforts: ['low', 'high', 'max'], defaultEffort: '' },
        { id: 'haiku', label: 'Haiku', efforts: [], defaultEffort: '' }],
    }
    expect(effortOptions('claude', '', claude)).toEqual(['low', 'high'])
    expect(effortOptions('claude', 'haiku', claude)).toEqual([])
    expect(normalizeEffort('claude', 'haiku', claude, 'max')).toBe('')
  })

  it('repairs stale Codex values to that model default or the CLI default', () => {
    expect(normalizeEffort('codex', 'codex-standard', codexCatalog, 'max')).toBe('high')
    expect(normalizeEffort('codex', 'custom-model', codexCatalog, 'max')).toBe('')
    expect(normalizeEffort('codex', 'codex-extended', codexCatalog, 'max')).toBe('max')
  })

  it('uses configured custom-model levels when present', () => {
    expect(effortOptions('codex', 'custom-model', codexCatalog, ['medium', 'max'])).toEqual(['medium', 'max'])
    expect(normalizeEffort('codex', 'custom-model', codexCatalog, 'max', ['medium', 'max'])).toBe('max')
  })
})
