// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { t } from '../i18n'
import { IconThemePicker } from './IconThemePicker'

afterEach(cleanup)

it('shows six theme cards plus the hidden option and applies a choice', () => {
  const onChange = vi.fn()
  render(<IconThemePicker value="material" onChange={onChange} />)

  const group = screen.getByRole('group', { name: t('settings.files.iconTheme') })
  expect(within(group).getAllByRole('button')).toHaveLength(6)
  expect(screen.getByRole('button', { name: new RegExp(t('icons.material')) }).getAttribute('aria-pressed')).toBe('true')

  fireEvent.click(screen.getByRole('button', { name: new RegExp(t('icons.vscode')) }))
  expect(onChange).toHaveBeenLastCalledWith('vscode')

  fireEvent.click(screen.getByRole('button', { name: new RegExp(t('icons.none')) }))
  expect(onChange).toHaveBeenLastCalledWith('none')
})

it('marks the stored theme without adding extra cards', () => {
  render(<IconThemePicker value="catppuccin" onChange={vi.fn()} />)
  const group = screen.getByRole('group', { name: t('settings.files.iconTheme') })
  expect(within(group).getAllByRole('button')).toHaveLength(6)
  expect(screen.getByRole('button', { name: new RegExp(t('icons.catppuccin')) }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: new RegExp(t('icons.material')) }).getAttribute('aria-pressed')).toBe('false')
})
