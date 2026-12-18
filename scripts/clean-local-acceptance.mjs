import { access, readdir, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const LOCAL_ACCEPTANCE_OUTPUTS = [
  'dist',
  'release',
  'src-tauri/target/debug/bundle',
  'src-tauri/target/release/bundle',
]

async function localAcceptanceOutputs(root) {
  const outputs = [...LOCAL_ACCEPTANCE_OUTPUTS]
  let entries
  try {
    entries = await readdir(resolve(root, 'src-tauri/target'), { withFileTypes: true })
  } catch {
    return outputs
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === 'debug' || entry.name === 'release') continue
    for (const profile of ['debug', 'release']) {
      const relativePath = `src-tauri/target/${entry.name}/${profile}/bundle`
      try {
        await access(resolve(root, relativePath))
        outputs.push(relativePath)
      } catch {
        // No Tauri bundle exists for this target/profile.
      }
    }
  }
  return outputs
}

export async function cleanLocalAcceptanceOutputs(root = ROOT) {
  const outputs = await localAcceptanceOutputs(root)
  await Promise.all(
    outputs.map((relativePath) =>
      rm(resolve(root, relativePath), { recursive: true, force: true }),
    ),
  )
  return outputs
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cleanLocalAcceptanceOutputs()
    .then(() => console.info(`Cleaned local acceptance outputs: ${LOCAL_ACCEPTANCE_OUTPUTS.join(', ')}`))
    .catch((error) => {
      console.error(`Could not clean local acceptance outputs: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    })
}
