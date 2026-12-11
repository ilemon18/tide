import { describe, expect, it } from 'vitest'
import { fitTrailingItems } from './breadcrumbLayout'

const input = (widths: number[], available: number, pinned: number) => ({
  widths,
  available,
  overflowWidth: 20,
  firstIndex: 0,
  pinned,
})

describe('fitTrailingItems', () => {
  it('keeps the whole trail when it fits', () => {
    expect(fitTrailingItems(input([50, 120, 80], 300, 2))).toEqual({
      prefix: 0,
      start: 0,
      showOverflow: false,
    })
  })

  it('drops every directory when only the tail fits', () => {
    expect(fitTrailingItems(input([80, 100, 120], 200, 2))).toEqual({
      prefix: 0,
      start: 2,
      showOverflow: true,
    })
  })

  it('keeps the first directory when the tail still fits beside it', () => {
    expect(fitTrailingItems(input([40, 90, 100, 80], 260, 2))).toEqual({
      prefix: 1,
      start: 2,
      showOverflow: true,
    })
  })

  it('always keeps the pinned file name', () => {
    const fit = fitTrailingItems(input([50, 100, 120, 130], 220, 2))
    expect(fit.showOverflow).toBe(true)
    expect(fit.start).toBeLessThanOrEqual(2)
  })

  it('folds outer symbols before the pinned file when only the symbol tail is too wide', () => {
    expect(fitTrailingItems(input([120, 100, 80], 200, 0))).toEqual({
      prefix: 0,
      start: 2,
      showOverflow: true,
    })
  })

  it('shows everything when measurements are zero (jsdom or the first pass)', () => {
    expect(fitTrailingItems(input([0, 0, 0], 500, 2))).toEqual({
      prefix: 0,
      start: 0,
      showOverflow: false,
    })
    expect(fitTrailingItems(input([0, 0], 0, 1))).toEqual({
      prefix: 0,
      start: 0,
      showOverflow: false,
    })
  })

  it('does not fold a single path', () => {
    expect(fitTrailingItems(input([400], 100, 0))).toEqual({
      prefix: 0,
      start: 0,
      showOverflow: false,
    })
  })
})
