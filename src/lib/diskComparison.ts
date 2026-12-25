import { gitPreviewTooLarge } from './gitPreview'
import { budget } from './memoryBudget'

export type DiskChoice = 'local' | 'disk' | 'both'

export type DiskBlock = {
  localFrom: number
  localTo: number
  diskFrom: number
  diskTo: number
}

export type DiskComparison = {
  local: string[]
  disk: string[]
  blocks: DiskBlock[]
}

export function editorText(content: string) {
  return content.replace(/\r\n?/g, '\n')
}

/** Each line owns its terminator. An empty file has no rows and an unterminated last line stays distinguishable. */
function lines(text: string) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/** Compare bounded strings in memory. Never send unsaved text to Git or write a temporary file. */
export function compareDiskText(localText: string, diskText: string): DiskComparison | null {
  const tooLarge = (text: string) => gitPreviewTooLarge(text, budget.largeFileBytes(), budget.diffRows())
  if (tooLarge(localText) || tooLarge(diskText)) return null
  const local = lines(localText)
  const disk = lines(diskText)
  const blocks: DiskBlock[] = []
  let start = 0
  let end = local.length, otherEnd = disk.length
  while (start < end && start < otherEnd && local[start] === disk[start]) start++
  while (end > start && otherEnd > start && local[end - 1] === disk[otherEnd - 1]) {
    end--
    otherEnd--
  }
  const height = end - start, width = otherEnd - start
  if (!height || !width) {
    if (height || width) blocks.push({ localFrom: start, localTo: end, diskFrom: start, diskTo: otherEnd })
    return { local, disk, blocks }
  }

  // Intern once so repeated long lines can't make each LCS comparison scan the entire line.
  // Keep one row of scores and two bits per cell for the path through the changed middle.
  const ids = new Map<string, number>()
  const token = (line: string) => {
    if (!ids.has(line)) ids.set(line, ids.size)
    return ids.get(line)!
  }
  const left = local.slice(start, end).map(token), right = disk.slice(start, otherEnd).map(token)
  const scores = new Uint16Array(width + 1)
  const path = new Uint8Array(Math.ceil(height * width / 4))
  for (let i = height - 1; i >= 0; i--) {
    let diagonal = 0
    for (let j = width - 1; j >= 0; j--) {
      const below = scores[j]
      const cell = i * width + j
      if (left[i] === right[j]) scores[j] = diagonal + 1
      else if (below >= scores[j + 1]) path[cell >> 2] |= 1 << ((cell & 3) * 2)
      else {
        scores[j] = scores[j + 1]
        path[cell >> 2] |= 2 << ((cell & 3) * 2)
      }
      diagonal = below
    }
  }
  let i = start, j = start
  let localFrom = start, diskFrom = start
  while (i < end && j < otherEnd) {
    const cell = (i - start) * width + j - start
    const step = (path[cell >> 2] >> ((cell & 3) * 2)) & 3
    if (step === 1) i++
    else if (step === 2) j++
    else {
      if (localFrom < i || diskFrom < j) blocks.push({ localFrom, localTo: i, diskFrom, diskTo: j })
      localFrom = ++i
      diskFrom = ++j
    }
  }
  if (localFrom < end || diskFrom < otherEnd) blocks.push({ localFrom, localTo: end, diskFrom, diskTo: otherEnd })
  return { local, disk, blocks }
}

/** No implicit resolution. Both keeps the editor's lines first, adding a separator only if needed. */
export function mergeDiskBlocks(comparison: DiskComparison, choices: readonly (DiskChoice | undefined)[]) {
  const { local, disk, blocks } = comparison
  const result: string[] = []
  let from = 0
  for (const [index, block] of blocks.entries()) {
    const choice = choices[index]
    if (!choice) return null
    result.push(...local.slice(from, block.localFrom))
    if (choice !== 'disk') result.push(...local.slice(block.localFrom, block.localTo))
    if (choice === 'both' && block.localTo > block.localFrom && block.diskTo > block.diskFrom &&
        !local[block.localTo - 1].endsWith('\n')) result.push('\n')
    if (choice !== 'local') result.push(...disk.slice(block.diskFrom, block.diskTo))
    from = block.localTo
  }
  result.push(...local.slice(from))
  return result.join('')
}
