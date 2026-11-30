import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyGitLocale, currentGitLocale, t } from './index'

afterEach(() => applyGitLocale('en'))

describe('Git-only locale catalogs', () => {
  it('loads Russian and French Git settings without changing the app locale', async () => {
    applyGitLocale('fr')
    await vi.waitFor(() => expect(t('git.settings.title')).toBe('Paramètres Git'))
    expect(currentGitLocale()).toBe('fr')

    applyGitLocale('ru')
    await vi.waitFor(() => expect(t('git.settings.title')).toBe('Настройки Git'))
    expect(currentGitLocale()).toBe('ru')
  })
})
