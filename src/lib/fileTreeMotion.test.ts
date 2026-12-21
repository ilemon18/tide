import { describe, expect, it } from 'vitest'
import { planTreeMotion } from './fileTreeMotion'

describe('planTreeMotion', () => {
  it('separates moved, entered and exiting visible rows', () => {
    const before = new Map([
      ['parent', { top: 24 }],
      ['below', { top: 48 }],
      ['gone', { top: 72 }],
    ])
    const after = new Map([
      ['parent', { top: 24 }],
      ['child', { top: 48 }],
      ['below', { top: 72 }],
    ])
    expect(planTreeMotion(before, after)).toEqual({
      moved: [{ key: 'below', deltaY: -24 }],
      entered: ['child'],
      exited: ['gone'],
    })
  })

  it('does not animate a row whose viewport position stayed fixed', () => {
    const before = new Map([['row', { top: 96 }]])
    const after = new Map([['row', { top: 96.2 }]])
    expect(planTreeMotion(before, after)).toEqual({ moved: [], entered: [], exited: [] })
  })
})
