// @vitest-environment jsdom
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { UI_ICON_NAMES } from '../assets/uiIcons.generated'
import { Icon } from './Icon'

afterEach(() => cleanup())

it('renders geometry for every icon with inherited color defaults', () => {
  for (const name of UI_ICON_NAMES) {
    const { container, unmount } = render(<Icon name={name} />)
    const svg = container.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.getAttribute('fill')).toBe('none')
    expect(svg.getAttribute('stroke')).toBe('currentColor')
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.querySelector('path, circle, rect, line, polyline, polygon')).not.toBeNull()
    unmount()
  }
})

it('forwards size, stroke width, className, and SVG attributes', () => {
  const { container } = render(
    <Icon name="search" size={22} strokeWidth={1.9} className="icon-test" data-testid="search-icon" />,
  )
  const svg = container.querySelector('svg')!
  expect(svg.getAttribute('width')).toBe('22')
  expect(svg.getAttribute('height')).toBe('22')
  expect(svg.getAttribute('stroke-width')).toBe('1.9')
  expect(svg.getAttribute('class')).toBe('icon-test')
  expect(svg.getAttribute('data-testid')).toBe('search-icon')
})
