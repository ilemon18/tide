// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { projectChoice, saveProjectChoice, subscribeProjectChoices } from './agentProjectDefaults'

const choice = { provider: 'codex', customProviderId: 'saved', model: 'model-a', effort: 'high' }

afterEach(() => { localStorage.clear() })

it('stores only the allowed choices, keyed by the full project root', () => {
  const chat = { ...choice, messages: ['private'], permissionMode: 'full-access', token: 'secret', url: 'http://test' }
  const listener = vi.fn()
  const stop = subscribeProjectChoices(listener)
  try {
    expect(saveProjectChoice('/a/repo', chat)).toBe(true)
    expect(projectChoice('/a/repo')).toEqual(choice)
    expect(projectChoice('/b/repo')).toBeNull()
    expect(JSON.parse(localStorage.getItem(localStorage.key(0)!)!)).toEqual(choice)
    expect(saveProjectChoice('/a/repo', null)).toBe(true)
    expect(projectChoice('/a/repo')).toBeNull()
    expect(listener).toHaveBeenCalledTimes(2)
  } finally { stop() }
})

it('rejects invalid choices and ignores damaged local data', () => {
  expect(saveProjectChoice('', choice)).toBe(false)
  expect(saveProjectChoice('/repo', { ...choice, provider: '' })).toBe(false)
  expect(saveProjectChoice('/repo', { ...choice, model: 'one\ntwo' })).toBe(false)
  saveProjectChoice('/repo', choice)
  const key = localStorage.key(0)!
  localStorage.setItem(key, '{broken')
  expect(projectChoice('/repo')).toBeNull()
  localStorage.setItem(key, JSON.stringify({ ...choice, customProviderId: 123 }))
  expect(projectChoice('/repo')).toBeNull()
})
