// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { read } = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('./release', async (original) => ({
  ...(await original<typeof import('./release')>()),
  readJson: read,
}))
const asset = (name: string) => ({
  name,
  url: `https://github.com/ilemon18/tide/releases/download/v1.0.0/${name}`,
  size: 1024,
  sha256: '',
})

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  document.body.innerHTML = '<div id="site"></div>'
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14)')
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  read.mockImplementation(async (url: string) =>
    url === 'release-history.json'
      ? { releases: [{ version: '0.9.0', date: '2026-12-01', notes: 'Earlier release' }] }
      : {
          version: '1.0.0',
          publishedAt: '2026-12-03',
          notes: '- Sample release',
          assets: {
            macos: asset('tide-macos.dmg'),
            windows: asset('tide-win.exe'),
          },
        },
  )
})
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'))
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('disables only the unsupported default and lets a mobile visitor select either installer', async () => {
  await import('./main')
  await vi.waitFor(() =>
    expect(document.querySelector('.platform a')?.getAttribute('href')).toContain('tide-macos.dmg'),
  )
  expect((document.querySelector('[data-primary-download]') as HTMLButtonElement).disabled).toBe(
    true,
  )
  expect(document.querySelectorAll('.platform a')).toHaveLength(2)

  let select = document.querySelector<HTMLSelectElement>('[data-platform]')!
  select.value = 'macos'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  expect(document.querySelector('[data-primary-download]')?.getAttribute('href')).toContain(
    'tide-macos.dmg',
  )
  select = document.querySelector<HTMLSelectElement>('[data-platform]')!
  select.value = 'windows'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  expect(document.querySelector('[data-primary-download]')?.getAttribute('href')).toContain(
    'tide-win.exe',
  )
  const language = document.querySelector<HTMLSelectElement>('[data-locale]')!
  expect(document.querySelector('a[href="#features"]')?.textContent).toBe('Features')
  expect(document.querySelector('#features')?.textContent).toContain('local agent CLI')
  language.value = 'zh-CN'
  language.dispatchEvent(new Event('change', { bubbles: true }))
  expect(document.title).toContain('VS Code 替代方案')
  expect(document.querySelector('a[href="#features"]')?.textContent).toBe('功能')
  expect(document.querySelector('#features')?.textContent).toContain('本地 Agent CLI')
  expect(document.querySelector('[data-primary-download]')?.getAttribute('href')).toContain(
    'tide-win.exe',
  )
  document.querySelector<HTMLButtonElement>('[data-theme]')!.click()
  expect(document.querySelector('[data-primary-download]')?.getAttribute('href')).toContain(
    'tide-win.exe',
  )
})
it('shows the latest release without appending archived notes', async () => {
  await import('./main')
  await vi.waitFor(() => expect(document.querySelector('#updates')?.textContent).toContain('Sample release'))
  expect(document.querySelector('#updates')?.textContent).not.toContain('Earlier release')
})

it('mounts only the current enlarged screenshot and releases it on close', async () => {
  await import('./main')
  await vi.waitFor(() =>
    expect(document.querySelector('.platform a')?.getAttribute('href')).toContain('tide-macos.dmg'),
  )
  const origin = document.querySelector<HTMLButtonElement>('[data-shot="0"]')!
  origin.click()
  expect(document.querySelectorAll('.lightbox-image img')).toHaveLength(1)
  document.querySelector<HTMLButtonElement>('[data-shot-next]')!.click()
  expect(document.querySelector('.lightbox-image img')?.getAttribute('src')).toContain(
    'workspace-dark.webp',
  )
  document.querySelector<HTMLButtonElement>('[data-close]')!.click()
  expect(document.querySelectorAll('.lightbox-image img')).toHaveLength(0)
  expect(document.activeElement).toBe(origin)
})
