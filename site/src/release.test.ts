import { afterEach, expect, it, vi } from 'vitest'
import {
  assetUrl,
  defaultPlatform,
  parseManifest,
  parseHistory,
  readJson,
  renderNotes,
} from './release'

afterEach(() => vi.unstubAllGlobals())
it('does not treat Android or iOS as a supported desktop default', () => {
  expect(defaultPlatform('Mozilla/5.0 (Linux; Android 14)')).toBe('')
  expect(defaultPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('')
  expect(defaultPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 5)).toBe('')
  expect(defaultPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows')
  expect(defaultPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X)')).toBe('macos')
  expect(defaultPlatform('Mozilla/5.0 (X11; Linux x86_64)')).toBe('')
})
it('accepts only credential-free HTTPS installer assets for the configured repository', () => {
  const repository = 'ilemon18/tide'
  expect(
    assetUrl('https://github.com/ilemon18/tide/releases/download/v1.0.0/tide.dmg', repository),
  ).toBeTruthy()
  for (const value of [
    'javascript:alert(1)',
    'https://github.com.evil.test/ilemon18/tide/releases/download/a',
    'https://token@github.com/ilemon18/tide/releases/download/a',
    'https://github.com/other/repo/releases/download/a',
    'https://github.com/ilemon18/tide/releases/download/a?secret=1',
  ]) {
    expect(assetUrl(value, repository)).toBeNull()
  }
  expect(
    parseManifest(
      { version: '1.0.0', assets: { macos: { name: 'tide.dmg', url: 'https://evil.test/file' } } },
      repository,
    )?.assets,
  ).toEqual({})
})
it('keeps untrusted release HTML inactive and bounds history records', () => {
  const html = renderNotes(
    '- <img src=x onerror=alert(1)>\n# **Release**\n<script>alert(1)</script>',
  )
  expect(html).not.toContain('<img')
  expect(html).not.toContain('<script>')
  expect(html).toContain('&lt;img')
  expect(html).toContain('<strong>Release</strong>')
  expect(
    parseHistory({
      releases: [
        null,
        { version: '1.0.0', date: 123, notes: 'bad' },
        { version: '1.0.0', date: '2026-12-03', notes: 'Good', notesEn: 7 },
        { version: '0.9.0', date: '2026-12-01', notes: 'Earlier' },
      ],
    }),
  ).toEqual([{ version: '1.0.0', date: '2026-12-03', notes: 'Good', notesEn: undefined }])
})
it('cancels a streamed public response when it exceeds the byte budget', async () => {
  const cancel = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(512 * 1024 + 1))
          },
          cancel,
        }),
      ),
    ),
  )
  await expect(readJson('/api/github-release', new AbortController().signal)).rejects.toThrow(
    'Too large',
  )
  expect(cancel).toHaveBeenCalledOnce()
})
