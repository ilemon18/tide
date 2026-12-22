import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const components = join(root, 'src', 'components')

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) return []
    return [{ rel: relative(root, path).split('\\').join('/'), text: readFileSync(path, 'utf8') }]
  })
}

const sources = sourceFiles(components)
const issues = []
for (const file of sources) {
  if (file.text.includes('bg-black/')) issues.push(`${file.rel}: write scrims through --overlay-scrim`)
  if (/DialogControls|dialogBackdrop/.test(file.text)) issues.push(`${file.rel}: use the shared overlay primitives`)
  if (file.rel !== 'src/components/overlay/Overlay.tsx' && file.text.includes('role="alertdialog"')) {
    issues.push(`${file.rel}: render AlertOverlay instead of a hand-written alert dialog`)
  }
  if (!file.rel.startsWith('src/components/overlay/') && file.text.includes('z-[var(--z-dialog)]')) {
    issues.push(`${file.rel}: leave modal z-index ownership to the overlay layer`)
  }
}

if (issues.length) {
  console.error('Overlay guard failed:\n' + issues.map(issue => `  - ${issue}`).join('\n'))
  process.exitCode = 1
} else {
  console.log(`Overlay guard passed (${sources.length} component source files).`)
}
