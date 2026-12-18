import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { cleanLocalAcceptanceOutputs } from './clean-local-acceptance.mjs'

test('cleans generated app outputs and installers while preserving Cargo build cache', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tide-acceptance-clean-'))
  try {
    const generated = [
      'dist/index.html',
      'release/tide-debug.app/Contents/MacOS/tide',
      'src-tauri/target/debug/bundle/macos/Tide.app/Contents/MacOS/tide',
      'src-tauri/target/release/bundle/macos/Tide.dmg',
      'src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Tide.dmg',
    ]
    for (const relativePath of generated) {
      const file = join(root, relativePath)
      await mkdir(join(file, '..'), { recursive: true })
      await writeFile(file, 'generated')
    }
    const cacheFile = join(root, 'src-tauri/target/debug/deps/keep.rlib')
    await mkdir(join(cacheFile, '..'), { recursive: true })
    await writeFile(cacheFile, 'build cache')

    await cleanLocalAcceptanceOutputs(root)

    for (const relativePath of generated) {
      await assert.rejects(access(join(root, relativePath)))
    }
    await access(cacheFile)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
