import { describe, expect, it } from 'vitest'
import {
  customProvidersEqual,
  enabledCustomModels,
  findCustomProvider,
  isValidBaseUrl,
  normalizeCustomModel,
  normalizeCustomProvider,
  normalizeCustomProviders,
  PROVIDER_LIMITS,
  usableCustomProviders,
  type CustomProvider,
} from './customProviders'

const newId = () => 'cp-fixed'

describe('normalizeCustomProvider', () => {
  it('fills defaults and keeps a usable entry', () => {
    const provider = normalizeCustomProvider({ name: 'Company' }, newId)
    expect(provider).toMatchObject({
      id: 'cp-fixed',
      name: 'Company',
      cli: 'claude',
      enabled: true,
      baseUrl: '',
      hasApiKey: false,
      models: [],
    })
  })

  it('keeps a cleared name empty instead of writing the id back', () => {
    // Typing then clearing the name must stay cleared; the UI shows the id as a placeholder.
    const cleared = normalizeCustomProvider({ id: 'cp-27jouapc', name: '   ' }, newId)
    expect(cleared?.name).toBe('')
    const missing = normalizeCustomProvider({ id: 'cp-x' }, newId)
    expect(missing?.name).toBe('')
  })

  it('never keeps an apiKey field; only the boolean survives', () => {
    const provider = normalizeCustomProvider(
      { name: 'n', apiKey: 'sk-should-not-survive', hasApiKey: true },
      newId,
    )
    expect(provider?.hasApiKey).toBe(true)
    expect(JSON.stringify(provider)).not.toContain('sk-should-not-survive')
  })

  it('drops base URLs that are not absolute http(s)', () => {
    for (const bad of ['file:///etc/passwd', 'ftp://x.com', '//x.com', 'x.com', 'https://']) {
      expect(normalizeCustomProvider({ name: 'n', baseUrl: bad }, newId)?.baseUrl).toBe('')
    }
    expect(
      normalizeCustomProvider({ name: 'n', baseUrl: 'https://api.example.com/v1' }, newId)?.baseUrl,
    ).toBe('https://api.example.com/v1')
  })

  it('falls back to a known CLI and wire format', () => {
    expect(normalizeCustomProvider({ name: 'n', cli: 'gemini' }, newId)?.cli).toBe('claude')
    expect(normalizeCustomProvider({ name: 'n', wireApi: 'nope' }, newId)?.wireApi).toBe('responses')
    expect(normalizeCustomProvider({ name: 'n', cli: 'codex' }, newId)?.cli).toBe('codex')
  })

  it('deduplicates model ids and drops empty ones', () => {
    const provider = normalizeCustomProvider(
      {
        name: 'n',
        models: [{ id: 'a' }, { id: 'a' }, { id: '' }, { id: '  b  ', label: 'B' }, 'junk'],
      },
      newId,
    )
    expect(provider?.models.map((model) => model.id)).toEqual(['a', 'b'])
    expect(provider?.models[1]).toEqual({ id: 'b', label: 'B' })
  })

  it('distinguishes no explicit effort support from automatic capability lookup', () => {
    expect(normalizeCustomModel({ id: 'm', efforts: [] })?.efforts).toEqual([])
    expect(normalizeCustomModel({ id: 'm' })?.efforts).toBeUndefined()
  })

  it('keeps declared efforts trimmed and unique', () => {
    expect(normalizeCustomModel({ id: 'm', efforts: [' low', 'low', 'high', 7] })).toEqual({
      id: 'm',
      efforts: ['low', 'high'],
    })
  })
})

  it('keeps only an explicit false as disabled and compares it', () => {
    // Missing or truthy values stay selectable, so older saves keep their models.
    expect(normalizeCustomModel({ id: 'm' })?.enabled).toBeUndefined()
    expect(normalizeCustomModel({ id: 'm', enabled: true })?.enabled).toBeUndefined()
    expect(normalizeCustomModel({ id: 'm', enabled: false })?.enabled).toBe(false)

    const on = normalizeCustomProvider({ name: 'n', models: [{ id: 'm' }] }, newId)!
    const off = normalizeCustomProvider({ name: 'n', models: [{ id: 'm', enabled: false }] }, newId)!
    expect(customProvidersEqual([on], [off])).toBe(false)
  })

  it('offers only enabled models to the pickers', () => {
    const provider = normalizeCustomProvider(
      { name: 'n', models: [{ id: 'a' }, { id: 'b', enabled: false }] },
      newId,
    )!
    expect(enabledCustomModels(provider).map((model) => model.id)).toEqual(['a'])
  })

describe('normalizeCustomProviders', () => {
  it('bounds the list and drops duplicates and malformed entries', () => {
    const raw = [
      { id: 'a', name: 'A' },
      { id: 'a', name: 'A again' },
      ...Array.from({ length: PROVIDER_LIMITS.providers + 5 }, (_, index) => ({
        id: `cp-${index}`,
        name: `n${index}`,
      })),
      null,
      7,
    ]
    const list = normalizeCustomProviders(raw)
    expect(list).toHaveLength(PROVIDER_LIMITS.providers)
    expect(list[0].name).toBe('A')
    expect(new Set(list.map((provider) => provider.id)).size).toBe(list.length)
  })

  it('returns an empty list for anything that is not an array', () => {
    for (const value of [null, undefined, 'x', 3, {}]) {
      expect(normalizeCustomProviders(value)).toEqual([])
    }
  })
})

describe('customProvidersEqual', () => {
  const base: CustomProvider = {
    id: 'cp',
    name: 'n',
    cli: 'claude',
    enabled: true,
    baseUrl: 'https://x.com/v1',
    hasApiKey: false,
    wireApi: 'responses',
    models: [{ id: 'm', label: 'M', efforts: ['low'] }],
  }

  it('treats structurally identical lists as equal', () => {
    expect(customProvidersEqual([base], [structuredClone(base)])).toBe(true)
  })

  it('detects a changed nested field', () => {
    expect(customProvidersEqual([base], [{ ...base, models: [{ id: 'm' }] }])).toBe(false)
    expect(customProvidersEqual([base], [{ ...base, hasApiKey: true }])).toBe(false)
    expect(customProvidersEqual([base], [base, base])).toBe(false)
    expect(customProvidersEqual([], [base])).toBe(false)
  })
})

describe('lookups', () => {
  const providers: CustomProvider[] = [
    { ...({} as CustomProvider), id: 'a', name: 'A', cli: 'claude', enabled: true, models: [] },
    { ...({} as CustomProvider), id: 'b', name: 'B', cli: 'claude', enabled: false, models: [] },
    { ...({} as CustomProvider), id: 'c', name: 'C', cli: 'codex', enabled: true, models: [] },
  ]

  it('finds by id and ignores empty ids', () => {
    expect(findCustomProvider(providers, 'b')?.name).toBe('B')
    expect(findCustomProvider(providers, '')).toBeUndefined()
    expect(findCustomProvider(providers, undefined)).toBeUndefined()
    expect(findCustomProvider(providers, 'missing')).toBeUndefined()
  })

  it('offers only enabled providers of the requested CLI', () => {
    expect(usableCustomProviders(providers, 'claude').map((p) => p.id)).toEqual(['a'])
    expect(usableCustomProviders(providers, 'codex').map((p) => p.id)).toEqual(['c'])
  })
})

describe('isValidBaseUrl', () => {
  it('accepts empty (CLI default) and absolute http(s) only', () => {
    expect(isValidBaseUrl('')).toBe(true)
    expect(isValidBaseUrl('https://a.com/v1')).toBe(true)
    expect(isValidBaseUrl('http://127.0.0.1:8080/v1')).toBe(true)
    expect(isValidBaseUrl('javascript:alert(1)')).toBe(false)
    expect(isValidBaseUrl('data:text/html,x')).toBe(false)
  })
})