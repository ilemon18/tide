// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { MarkdownRenderer } from './MarkdownRenderer'

afterEach(cleanup)

it('renders a README header with a local image and keeps links inside the preview', async () => {
  const source = `<p align="center"><img src="assets/icon.png" width="88" alt="Tide app icon" /></p>
<h1 align="center">Tide</h1>
<p align="center"><strong>Lightweight</strong><br />Code with AI.</p>
<p align="center">English · <a href="README.zh-CN.md">简体中文</a></p>

- [x] Done`
  const loadImage = async (src: string) => src === 'assets/icon.png' ? 'blob:icon' : null
  render(<MarkdownRenderer source={source} loadImage={loadImage} />)

  expect(screen.getByRole('heading', { name: 'Tide', level: 1 }).getAttribute('align')).toBe('center')
  expect(screen.getByText('Lightweight')).toBeTruthy()
  const icon = await screen.findByAltText('Tide app icon')
  expect(icon.getAttribute('src')).toBe('blob:icon')
  expect(icon.getAttribute('width')).toBe('88')
  expect(fireEvent.click(screen.getByRole('link', { name: '简体中文' }))).toBe(false)
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
})

it('blocks active HTML and alternate image URLs even when the local image loads', async () => {
  const source = `<picture><source srcset="https://remote.test/a.png">
<img src="icon.png" alt="Icon" srcset="https://remote.test/b.png" onerror="alert(1)" /></picture>
<script>alert(1)</script><iframe src="https://remote.test"></iframe>
<a href="javascript:alert(1)" style="position:fixed">Unsafe</a>`
  const { container } = render(<MarkdownRenderer source={source} loadImage={async () => 'blob:icon'} />)
  await waitFor(() => expect(screen.getByAltText('Icon').getAttribute('src')).toBe('blob:icon'))
  expect(container.querySelector('script, iframe, [srcset], [onerror], [style]')).toBeNull()
  expect(screen.getByText('Unsafe').getAttribute('href')).toBeFalsy()
})
