import { describe, expect, it } from 'vitest'
import { gitPreviewTooLarge, normalizeGitPreview } from './gitPreview'
import limits from './gitPreviewLimits.json'

describe('Git preview limits', () => {
  it('counts UTF-8 bytes and actual lines without counting a trailing newline twice', () => {
    expect(gitPreviewTooLarge('\u4f60\u597d', 6, 1)).toBe(false)
    expect(gitPreviewTooLarge('\u4f60\u597d', 5, 1)).toBe(true)
    expect(gitPreviewTooLarge('😀', 4, 1)).toBe(false)
    expect(gitPreviewTooLarge('a\nb\n', 20, 2)).toBe(false)
    expect(gitPreviewTooLarge('a\nb\nc', 20, 2)).toBe(true)
  })
  it('keeps developer defaults and clamps damaged configuration', () => {
    expect(limits.defaults).toEqual({ bytes: 204800, lines: 2000 })
    expect(normalizeGitPreview(NaN, Infinity)).toEqual(limits.defaults)
    expect(normalizeGitPreview(0, 99999)).toEqual({ bytes: limits.bytes.min, lines: limits.lines.max })
  })
})
