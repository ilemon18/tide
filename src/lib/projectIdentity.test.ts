import { describe, expect, it } from 'vitest'
import { projectInitials } from './projectIdentity'

describe('projectInitials', () => {
  it('matches the explorer badge for Latin names', () => {
    expect(projectInitials('ds-web')).toBe('DW')
    expect(projectInitials('tide')).toBe('TI')
    expect(projectInitials('my great app')).toBe('MG')
  })

  it('uses one visible character for wide-script names and never returns empty text', () => {
    expect(projectInitials('\u6f6e\u6c50\u5de5\u4f5c\u53f0')).toBe('\u6f6e')
    expect(projectInitials('DS \u6f6e\u6c50')).toBe('D')
    expect(projectInitials('---')).toBe('·')
  })
})
