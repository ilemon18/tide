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
      ? { releases: [] }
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
  document.querySelector<HTMLButtonElement>('[data-theme]')!.click()
  expect(document.querySelector('[data-primary-download]')?.getAttribute('href')).toContain(
    'tide-win.exe',
  )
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

it('reads public stars once and preserves them across appearance changes', async () => {
  const original = read.getMockImplementation()!
  read.mockImplementation((url: string) =>
    url === 'https://api.github.com/repos/ilemon18/tide'
      ? Promise.resolve({ stargazers_count: 1234 })
      : original(url),
  )
  await import('./main')
  await vi.waitFor(() =>
    expect(document.querySelector('[data-star-count]')?.textContent).toBe('1.2K'),
  )
  document.querySelector<HTMLButtonElement>('[data-theme]')!.click()
  expect(document.querySelector('[data-star-count]')?.textContent).toBe('1.2K')
  expect(
    read.mock.calls.filter(([url]) => url === 'https://api.github.com/repos/ilemon18/tide'),
  ).toHaveLength(1)
})

it('keeps an unknown star count distinct from zero', async () => {
  const original = read.getMockImplementation()!
  read.mockImplementation((url: string) =>
    url === 'https://api.github.com/repos/ilemon18/tide'
      ? Promise.resolve({ stargazers_count: -1 })
      : original(url),
  )
  await import('./main')
  await vi.waitFor(() =>
    expect(document.querySelector('.platform a')?.getAttribute('href')).toContain('tide-macos.dmg'),
  )
  expect(document.querySelector('[data-star-count]')?.textContent).toBe('—')
})

it('renders theme-aware functional website icons while keeping the GitHub mark separate', async () => {
  await import('./main')
  await vi.waitFor(() => expect(document.querySelector('[data-theme] svg path, [data-theme] svg circle')).not.toBeNull())
  const themeIcon = document.querySelector<SVGElement>('[data-theme] svg')!
  expect(themeIcon.getAttribute('stroke')).toBe('currentColor')
  expect(themeIcon.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
  expect(document.querySelector('.repository-link svg')?.innerHTML).toContain('M9 19c-4')
})
