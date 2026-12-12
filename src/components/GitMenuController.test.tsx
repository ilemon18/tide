// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { applyGitLocale, applyLocale, awaitCatalog, t } from '../i18n'
import { buildGitMenuLabels } from './GitMenuController'

it('translates the native Git menu About item with the Git language', async () => {
  applyLocale('en')
  try {
    await awaitCatalog('zh-CN')
    applyGitLocale('zh-CN')
    const about = buildGitMenuLabels(t).about
    expect(about).toBe(t('git.settings.about'))
    expect(about).not.toBe(t('settings.section.about.label'))
  } finally {
    applyGitLocale('en')
  }
})
