import { readdirSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
const root = fileURLToPath(new URL('..', import.meta.url))
const { budgets } = JSON.parse(readFileSync(join(root, 'site/site.config.json'), 'utf8'))
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
  )
const output = files(join(root, 'site-dist'))
const runtime = output
  .filter((path) => /\.(?:js|css)$/.test(path))
  .reduce((sum, path) => sum + gzipSync(readFileSync(path)).length, 0)
const images = output
  .filter((path) => /screenshots\/.+\.webp$/.test(path))
  .reduce((sum, path) => sum + readFileSync(path).length, 0)
if (runtime > budgets.runtimeGzipBytes || images > budgets.imageBytes)
  throw new Error(`Website budget exceeded: runtime ${runtime}, screenshots ${images}`)
console.log(`Website: ${runtime} bytes gzip runtime; ${images} bytes of screenshots`)
