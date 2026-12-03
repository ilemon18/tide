import './styles.css'
import config from '../site.config.json'
import { createScreenshotMarquee } from './marquee'
import { en, zh } from './messages'
import {
  defaultPlatform,
  escapeHtml as h,
  parseManifest,
  parseGithubRelease,
  parseHistory,
  readJson,
  renderNotes,
  type HistoryEntry,
  type Release,
} from './release'

const root = document.querySelector<HTMLDivElement>('#site')!
const lifecycle = new AbortController(),
  scheme = matchMedia('(prefers-color-scheme: dark)')
const repository = `https://github.com/${config.repository}`
const releasesUrl = `${repository}/releases/latest`
const storage = (key: string) => {
  try {
    return localStorage.getItem(`tide.site.${key}`)
  } catch {
    return null
  }
}
const save = (key: string, value: string) => {
  try {
    localStorage.setItem(`tide.site.${key}`, value)
  } catch {}
}
let locale =
  storage('locale') === 'en'
    ? 'en'
    : storage('locale') === 'zh-CN' || navigator.language.startsWith('zh')
      ? 'zh-CN'
      : 'en'
let explicitTheme = storage('theme')
let theme = explicitTheme === 'dark' || (!explicitTheme && scheme.matches) ? 'dark' : 'light'
let platform = defaultPlatform(navigator.userAgent, navigator.maxTouchPoints)
let release: Release | null = null,
  history: HistoryEntry[] = [],
  state: 'loading' | 'ready' | 'error' = 'loading'
let stars: number | undefined
let keyboard = false
let marquee: ReturnType<typeof createScreenshotMarquee> | undefined
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
let request = 0,
  currentShot = 0,
  originShot: number | null = null,
  zoomed = false
marquee?.pause('zoom', false)
const copy = () => (locale === 'zh-CN' ? zh : en)
const shots = config.screenshots.flatMap((shot) => [
  { ...shot, mode: 'light', src: shot.light },
  { ...shot, mode: 'dark', src: shot.dark },
])
const shotLabel = (id: string) =>
  id === 'history' ? copy().history : id === 'home' ? copy().home : copy().workspace
const icon = (name: string) =>
  `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${
    {
      github:
        '<path d="M9 19c-4 1-4-2-6-2m12 5v-4a3.5 3.5 0 0 0-1-3c3.5-.4 7-1.7 7-6a5 5 0 0 0-1.5-3.5 4.6 4.6 0 0 0-.1-3.5S18 1.6 15 3a12 12 0 0 0-6 0C6 1.6 4.6 2 4.6 2a4.6 4.6 0 0 0-.1 3.5A5 5 0 0 0 3 9c0 4.3 3.5 5.6 7 6a3.5 3.5 0 0 0-1 3v4"/>',
      star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z"/>',
      arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
      close: '<path d="m6 6 12 12M6 18 18 6"/>',
      external:
        '<path d="M14 3h7v7m0-7-11 11M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5"/>',
      sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
      moon: '<path d="M20.7 13A9 9 0 0 1 11 3.3 9 9 0 1 0 20.7 13Z"/>',
    }[name] ?? ''
  }</svg>`

function downloadButton(): string {
  const c = copy(),
    asset = platform ? release?.assets[platform] : null
  return platform
    ? `<a class="button primary" data-primary-download href="${h(asset?.url ?? releasesUrl)}">${h(asset ? `${c.download} ${platform === 'macos' ? 'macOS' : 'Windows'}` : c.viewReleases)}${icon('arrow')}</a>`
    : `<button class="button primary" data-primary-download disabled>${h(c.selectPlatform)}${icon('arrow')}</button>`
}
function screenshotWall(): string {
  const c = copy()
  return `<section id="showcase" class="showcase screenshot-flow"><div class="section-heading"><h2>${h(c.showcase)}</h2></div><div class="screenshot-wall">${(['light', 'dark'] as const).map((mode) => `<div class="shot-row"><span class="row-label">${h(c[mode])}</span><div class="shot-track"><div class="wall-track"><div class="wall-group" data-wall-originals>${shots.map((shot, index) => (shot.mode !== mode ? '' : `<button class="shot-card" data-wall-original data-shot="${index}" aria-label="${h(`${c.zoom}: ${shotLabel(shot.id)} · ${c[mode]}`)}"><img src="${h(shot.src)}" width="${shot.width}" height="${shot.height}" ${index ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async" alt="${h(`${shotLabel(shot.id)} · ${c[mode]}`)}"/><span>${h(shotLabel(shot.id))}${icon('external')}</span></button>`)).join('')}</div><div class="wall-group" data-wall-copy aria-hidden="true"></div></div></div></div>`).join('')}</div><p class="screenshot-note">${h(c.screenshotNote)}</p></section>`
}
function downloads(): string {
  const c = copy()
  return `<section id="download" class="downloads"><div class="section-heading"><h2>${h(c.downloadsTitle)}</h2><p>${h(c.downloadsIntro)}</p></div><p class="release-state" role="status">${h(state === 'loading' ? c.loading : state === 'error' ? c.unavailable : `${c.latest} · v${release?.version}`)}${state === 'error' ? `<button class="text-link" data-retry>${h(c.retry)}</button>` : ''}</p><div class="platforms">${(
    ['macos', 'windows'] as const
  )
    .map((key) => {
      const asset = release?.assets[key],
        label = key === 'macos' ? 'macOS' : 'Windows'
      return `<article class="platform"><h3>${label}</h3><p>${h(key === 'macos' ? c.mac : c.windows)}</p><a class="download-link" href="${h(asset?.url ?? releasesUrl)}"><span>${h(asset ? c.download : c.viewReleases)}${asset?.size ? `<small>${(asset.size / 1024 / 1024).toFixed(1)} ${c.size}</small>` : ''}</span>${icon('arrow')}</a>${asset?.sha256 ? `<button class="checksum" data-checksum="${asset.sha256}"><span>${h(c.checksum)}</span><code>${asset.sha256.slice(0, 12)}…</code></button>` : ''}</article>`
    })
    .join('')}</div><p class="requirements">${h(c.requirements)}</p></section>`
}
function updates(): string {
  const c = copy()
  const entries: HistoryEntry[] = [
    ...(release
      ? [
          {
            version: release.version,
            date: release.date,
            notes:
              release.notes ||
              history.find((item) => item.version === release!.version)?.notes ||
              '',
            notesEn: history.find((item) => item.version === release!.version)?.notesEn,
          },
        ]
      : []),
    ...history.filter((item) => item.version !== release?.version),
  ].slice(0, 6)
  return `<section id="updates" class="updates"><div class="section-heading"><h2>${h(c.updates)}</h2><a class="text-link" href="${repository}/releases">${h(c.allVersions)}${icon('external')}</a></div>${
    entries
      .map((item, index) => {
        const notes = locale === 'en' && item.notesEn ? item.notesEn : item.notes
        const date = new Date(item.date)
        return `<details class="release-entry" ${index === 0 ? 'open' : ''}><summary><strong>v${h(item.version)}</strong>${Number.isFinite(date.getTime()) ? `<time datetime="${h(item.date)}">${date.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })}</time>` : ''}<span>＋</span></summary><div class="release-notes">${notes ? renderNotes(notes) : `<p>${h(c.noNotes)}</p>`}<a class="text-link" href="${repository}/releases/tag/v${h(item.version)}">${h(c.originalNotes)}${icon('external')}</a></div></details>`
      })
      .join('') || `<p>${h(c.loading)}</p>`
  }</section>`
}
function render(): void {
  marquee?.dispose()
  const c = copy()
  document.documentElement.dataset.theme = theme
  document.documentElement.lang = locale
  document.title = c.title
  document.querySelector('meta[name="description"]')?.setAttribute('content', c.description)
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#182321' : '#f8faf9')
  root.innerHTML = `<a class="skip-link" href="#content">${h(c.skip)}</a><header class="site-header"><a class="wordmark" href="#home"><img src="icon.png" alt="" width="30" height="30"/>Tide</a><nav>${['showcase', 'features', 'download', 'updates'].map((id, index) => `<a href="#${id}">${h(c.nav[index])}</a>`).join('')}</nav><div class="header-tools"><a class="repository-link" href="${repository}" aria-label="${h(c.github)}"> ${icon('github')}<span>GitHub</span><span class="repository-stars" title="${h(c.stars)}: ${stars ?? '—'}">${icon('star')}<span data-star-count>${stars === undefined ? '—' : new Intl.NumberFormat(locale, { notation: 'compact' }).format(stars)}</span></span></a><select data-locale aria-label="${h(c.language)}"><option value="zh-CN" ${locale === 'zh-CN' ? 'selected' : ''}>简体中文</option><option value="en" ${locale === 'en' ? 'selected' : ''}>English</option></select><button class="icon-button" data-theme aria-label="${h(c.theme)}">${icon(theme === 'dark' ? 'moon' : 'sun')}</button></div></header><main id="content"><section id="home" class="hero"><div class="hero-top"><div class="hero-copy"><span class="eyebrow">${h(c.eyebrow)}</span><h1>${c.hero
    .split('\n')
    .map((line) => `<span>${h(line)}</span>`)
    .join(
      '',
    )}</h1><p>${h(c.intro)}</p></div><div class="hero-download"><label for="platform">${h(c.platform)}</label><select id="platform" data-platform><option value="" disabled ${!platform ? 'selected' : ''}>${h(c.selectPlatform)}</option><option value="macos" ${platform === 'macos' ? 'selected' : ''}>macOS</option><option value="windows" ${platform === 'windows' ? 'selected' : ''}>Windows</option></select>${downloadButton()}<small>${release ? `${h(c.latest)} · v${h(release.version)}` : 'macOS · Windows'}</small></div></div>${screenshotWall()}</section><section id="features" class="features"><h2>${h(c.featuresTitle)}</h2>${c.features.map(([title, description], index) => `<article class="feature-row"><span class="feature-number">${String(index + 1).padStart(2, '0')}</span><h3>${h(title)}</h3><p>${h(description)}</p></article>`).join('')}</section>${downloads()}${updates()}<section class="faq"><h2>${h(c.faq)}</h2>${c.questions.map(([question, answer]) => `<details><summary>${h(question)}<span>＋</span></summary><p>${h(answer)}</p></details>`).join('')}</section></main><footer><a class="wordmark" href="#home">Tide</a><p>${h(c.footer)}</p><a href="${repository}/blob/main/LICENSE">${h(c.license)}</a><a href="https://github.com/biugle/gitgt">${h(c.related)}${icon('external')}</a></footer><div class="sr-only" role="status" data-copy-status></div><dialog class="lightbox" aria-label="${h(c.zoom)}"><div class="lightbox-bar"><span data-shot-title></span><div><button class="icon-button" data-shot-prev aria-label="${h(c.previous)}">←</button><span data-shot-count></span><button class="icon-button" data-shot-next aria-label="${h(c.next)}">→</button><button class="icon-button" data-close aria-label="${h(c.close)}">${icon('close')}</button></div></div><div class="lightbox-image"></div></dialog>`
  marquee = createScreenshotMarquee(root.querySelector<HTMLElement>('.screenshot-flow')!, {
    speed: config.screenshotSpeed,
    reducedMotion,
    isKeyboard: () => keyboard,
  })
  marquee.pause('zoom', zoomed)
  root.querySelector<HTMLDialogElement>('dialog')!.addEventListener('cancel', closeZoom)
  if (zoomed) {
    updateZoom()
    root.querySelector<HTMLDialogElement>('dialog')!.showModal()
  }
}
function updateZoom(): void {
  const shot = shots[currentShot],
    c = copy()
  root.querySelector('[data-shot-title]')!.textContent =
    `${shotLabel(shot.id)} · ${shot.mode === 'dark' ? c.dark : c.light}`
  root.querySelector('[data-shot-count]')!.textContent = `${currentShot + 1} / ${shots.length}`
  root.querySelector('.lightbox-image')!.innerHTML =
    `<img src="${h(shot.src)}" width="${shot.width}" height="${shot.height}" alt="${h(shotLabel(shot.id))}"/>`
}
function closeZoom(): void {
  zoomed = false
  marquee?.pause('zoom', false)
  root.querySelector<HTMLDialogElement>('dialog')?.close()
  root.querySelector('.lightbox-image')?.replaceChildren()
  if (originShot !== null)
    root
      .querySelector<HTMLButtonElement>(`[data-shot="${originShot}"]`)
      ?.focus({ preventScroll: true })
  originShot = null
}
root.addEventListener('change', (event) => {
  const select = event.target
  if (!(select instanceof HTMLSelectElement)) return
  if (select.hasAttribute('data-platform'))
    platform = select.value === 'macos' || select.value === 'windows' ? select.value : ''
  if (select.hasAttribute('data-locale')) {
    locale = select.value === 'zh-CN' ? 'zh-CN' : 'en'
    save('locale', locale)
  }
  const attribute = select.hasAttribute('data-platform') ? 'data-platform' : 'data-locale'
  render()
  root.querySelector<HTMLSelectElement>(`[${attribute}]`)?.focus()
})
root.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button')
  if (!button || button.disabled) return
  if (button.hasAttribute('data-theme')) {
    theme = theme === 'dark' ? 'light' : 'dark'
    explicitTheme = theme
    save('theme', theme)
    render()
    root.querySelector<HTMLButtonElement>('[data-theme]')?.focus()
  } else if (button.hasAttribute('data-shot')) {
    currentShot = Number(button.dataset.shot)
    originShot = currentShot
    zoomed = true
    marquee?.pause('zoom', true)
    updateZoom()
    root.querySelector<HTMLDialogElement>('dialog')!.showModal()
  } else if (button.hasAttribute('data-close')) closeZoom()
  else if (button.hasAttribute('data-shot-next') || button.hasAttribute('data-shot-prev')) {
    currentShot =
      (currentShot + (button.hasAttribute('data-shot-next') ? 1 : shots.length - 1)) % shots.length
    updateZoom()
  } else if (button.hasAttribute('data-retry')) void loadRelease()
  else if (button.dataset.checksum)
    void navigator.clipboard
      .writeText(button.dataset.checksum)
      .then(() => {
        root.querySelector('[data-copy-status]')!.textContent = copy().copied
      })
      .catch(() => {
        root.querySelector('[data-copy-status]')!.textContent = copy().copyFailed
      })
})
root.addEventListener('keydown', (event) => {
  if (
    !root.querySelector<HTMLDialogElement>('dialog')?.open ||
    !['ArrowLeft', 'ArrowRight'].includes(event.key)
  )
    return
  event.preventDefault()
  currentShot = (currentShot + (event.key === 'ArrowRight' ? 1 : shots.length - 1)) % shots.length
  updateZoom()
})
async function fetchPublic(url: string): Promise<unknown> {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 8000)
  const cancel = () => controller.abort()
  lifecycle.signal.addEventListener('abort', cancel, { once: true })
  try {
    return await readJson(url, controller.signal)
  } finally {
    clearTimeout(timer)
    lifecycle.signal.removeEventListener('abort', cancel)
  }
}
async function loadRelease(): Promise<void> {
  const id = ++request
  state = 'loading'
  render()
  try {
    let next: Release | null = null
    try {
      next = parseManifest(await fetchPublic('/api/github-release'), config.repository)
    } catch {}
    if (!next && !lifecycle.signal.aborted)
      next = parseGithubRelease(
        await fetchPublic(`https://api.github.com/repos/${config.repository}/releases/latest`),
        config.repository,
      )
    if (!next) throw new Error('Unavailable')
    if (id !== request || lifecycle.signal.aborted) return
    release = next
    state = 'ready'
  } catch {
    if (id !== request || lifecycle.signal.aborted) return
    state = 'error'
  }
  render()
}
scheme.addEventListener(
  'change',
  () => {
    if (!explicitTheme) {
      theme = scheme.matches ? 'dark' : 'light'
      render()
    }
  },
  { signal: lifecycle.signal },
)
window.addEventListener(
  'keydown',
  () => {
    keyboard = true
    marquee?.keyboard()
  },
  { signal: lifecycle.signal },
)
window.addEventListener(
  'pointerdown',
  (event) => {
    keyboard = false
    marquee?.pointer(event.target)
  },
  { signal: lifecycle.signal },
)
window.addEventListener(
  'pagehide',
  () => {
    lifecycle.abort()
    marquee?.dispose()
  },
  { once: true },
)
render()
void fetchPublic('release-history.json')
  .then((value) => {
    if (lifecycle.signal.aborted) return
    history = parseHistory(value)
    render()
  })
  .catch(() => {})
void loadRelease()

void fetchPublic(`https://api.github.com/repos/${config.repository}`)
  .then((value) => {
    const count = (value as { stargazers_count?: unknown })?.stargazers_count
    if (
      lifecycle.signal.aborted ||
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0
    )
      return
    stars = count
    const element = root.querySelector<HTMLElement>('[data-star-count]')
    if (element) {
      element.textContent = new Intl.NumberFormat(locale, {
        notation: 'compact',
      }).format(count)
      element.parentElement!.title = `${copy().stars}: ${count}`
    }
  })
  .catch(() => {})
