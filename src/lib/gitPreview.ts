import limits from './gitPreviewLimits.json'
export function normalizeGitPreview(bytes: number, lines: number) {
  const clamp = (value: number, range: { min: number; max: number }, fallback: number) => Number.isFinite(value) ? Math.round(Math.min(range.max, Math.max(range.min, value))) : fallback
  return { bytes: clamp(bytes, limits.bytes, limits.defaults.bytes), lines: clamp(lines, limits.lines, limits.defaults.lines) }
}
/** Scan without splitting or encoding a second copy; stop as soon as a limit is crossed. */
export function gitPreviewTooLarge(patch: string, bytes: number, lines: number): boolean {
  if (patch.length > bytes) return true
  let size = 0, count = patch ? 1 : 0
  for (let i = 0; i < patch.length; i++) {
    const code = patch.charCodeAt(i)
    if (code === 10 && i < patch.length - 1 && ++count > lines) return true
    size += code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xd800 && code <= 0xdbff && i + 1 < patch.length && patch.charCodeAt(i + 1) >= 0xdc00 && patch.charCodeAt(i + 1) <= 0xdfff ? (i++, 4) : 3
    if (size > bytes) return true
  }
  return false
}
