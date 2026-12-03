export type Asset = { name: string; url: string; size: number; sha256: string }
export type Release = {
  version: string
  date: string
  notes: string
  assets: Partial<Record<'macos' | 'windows', Asset>>
}
export type HistoryEntry = { version: string; date: string; notes: string; notesEn?: string }
const versionPattern = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))

/** Detection only seeds the picker; a manual platform choice always wins. */
export function defaultPlatform(userAgent: string, touchPoints = 0): 'macos' | 'windows' | '' {
  if (
    /Android|iPhone|iPad|iPod/i.test(userAgent) ||
    (touchPoints > 1 && /Macintosh/i.test(userAgent))
  )
    return ''
  if (/Windows/i.test(userAgent)) return 'windows'
  return /Macintosh|Mac OS X/i.test(userAgent) ? 'macos' : ''
}

export function assetUrl(value: unknown, repository: string): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname.startsWith(`/${repository}/releases/download/`)
      ? url.href
      : null
  } catch {
    return null
  }
}
export function parseManifest(value: unknown, repository: string): Release | null {
  if (
    !record(value) ||
    typeof value.version !== 'string' ||
    !versionPattern.test(value.version) ||
    !record(value.assets)
  )
    return null
  const assets: Release['assets'] = {}
  for (const platform of ['macos', 'windows'] as const) {
    const raw = value.assets[platform]
    if (!record(raw)) continue
    const url = assetUrl(raw.url, repository)
    if (
      !url ||
      typeof raw.name !== 'string' ||
      !raw.name.endsWith(platform === 'macos' ? '.dmg' : '.exe')
    )
      continue
    assets[platform] = {
      name: raw.name.slice(0, 240),
      url,
      size:
        typeof raw.size === 'number' && Number.isSafeInteger(raw.size) && raw.size > 0
          ? raw.size
          : 0,
      sha256:
        typeof raw.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(raw.sha256) ? raw.sha256 : '',
    }
  }
  return {
    version: value.version,
    assets,
    date: typeof value.publishedAt === 'string' ? value.publishedAt : '',
    notes: typeof value.notes === 'string' ? value.notes.slice(0, 48000) : '',
  }
}
export function parseGithubRelease(value: unknown, repository: string): Release | null {
  if (
    !record(value) ||
    value.draft ||
    value.prerelease ||
    typeof value.tag_name !== 'string' ||
    !Array.isArray(value.assets)
  )
    return null
  const assets: Record<string, unknown> = {}
  for (const raw of value.assets.slice(0, 40)) {
    if (!record(raw) || typeof raw.name !== 'string') continue
    const platform = raw.name.endsWith('.dmg')
      ? 'macos'
      : raw.name.endsWith('.exe')
        ? 'windows'
        : null
    if (platform && !assets[platform])
      assets[platform] = {
        ...raw,
        url: raw.browser_download_url,
        sha256: typeof raw.digest === 'string' ? raw.digest.replace(/^sha256:/, '') : '',
      }
  }
  return parseManifest(
    {
      version: value.tag_name.replace(/^v/, ''),
      publishedAt: value.published_at,
      notes: value.body,
      assets,
    },
    repository,
  )
}
export function parseHistory(value: unknown): HistoryEntry[] {
  if (!record(value) || !Array.isArray(value.releases)) return []
  return value.releases
    .filter(record)
    .filter(
      (item) =>
        typeof item.version === 'string' &&
        versionPattern.test(item.version) &&
        typeof item.date === 'string' &&
        typeof item.notes === 'string',
    )
    .slice(0, 6)
    .map((item) => ({
      version: item.version as string,
      date: item.date as string,
      notes: (item.notes as string).slice(0, 48000),
      notesEn: typeof item.notesEn === 'string' ? item.notesEn.slice(0, 48000) : undefined,
    }))
}
export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  )
/** A small, escaped Markdown subset. External HTML and images never become active content. */
export function renderNotes(notes: string): string {
  const inline = (line: string) =>
    escapeHtml(line)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  let list = false,
    output = ''
  for (const line of notes.slice(0, 48000).split('\n')) {
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line)
    if (bullet) {
      if (!list) output += '<ul>'
      list = true
      output += `<li>${inline(bullet[1])}</li>`
      continue
    }
    if (list) {
      output += '</ul>'
      list = false
    }
    if (!line.trim()) continue
    const heading = /^#{1,4}\s+(.+)$/.exec(line)
    output += heading ? `<h3>${inline(heading[1])}</h3>` : `<p>${inline(line)}</p>`
  }
  return output + (list ? '</ul>' : '')
}
export async function readJson(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal })
  const limit = 512 * 1024
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit)
    throw new Error('Unavailable')
  const reader = response.body.getReader(),
    decoder = new TextDecoder()
  let size = 0,
    text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw new Error('Too large')
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } finally {
    reader.releaseLock()
  }
}
