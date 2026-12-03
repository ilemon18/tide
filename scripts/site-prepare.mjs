import { readFileSync, mkdirSync, cpSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
const root = fileURLToPath(new URL('..', import.meta.url))
const target = resolve(root, 'site/.generated/public')
const site = JSON.parse(readFileSync(resolve(root, 'site/site.config.json'), 'utf8'))
rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
cpSync(resolve(root, 'site/public'), target, { recursive: true })
cpSync(resolve(root, 'assets/icon.png'), resolve(target, 'icon.png'))
const history = JSON.parse(readFileSync(resolve(root, 'changes/releases.json'), 'utf8'))
const releases = history.releases.slice(0, 6).map((release) => ({
  version: release.version,
  date: release.date,
  notes: release.notes.slice(0, 48000),
  notesEn: release.commits
    .slice(0, 20)
    .map((commit) => `- ${commit.subject}`)
    .join('\n'),
}))
writeFileSync(resolve(target, 'release-history.json'), JSON.stringify({ releases }))
if (site.url) {
  const url = new URL(site.url)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('Use a public HTTPS website origin')
  writeFileSync(
    resolve(target, 'robots.txt'),
    `User-agent: *\nAllow: /\nSitemap: ${new URL('sitemap.xml', url)}\n`,
  )
  writeFileSync(
    resolve(target, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${url.href.replaceAll('&', '&amp;')}</loc></url></urlset>`,
  )
}
console.log('Prepared Tide website assets and published release history')
