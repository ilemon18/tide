/**
 * Short project identity used by the explorer rail.
 *
 * Two or more words use the first character of the first two words (ds-web → DW).
 * A single word uses its first two characters, except wide-script names which stay one glyph.
 */
export function projectInitials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const first = Array.from(words[0] ?? '')
  const two = Array.from(words[1] ?? '')
  const raw =
    words.length >= 2 && first[0] && two[0] ? first[0] + two[0] : first.slice(0, 2).join('')
  if (!raw) return '·'
  const wide = Array.from(raw).some((ch) => (ch.codePointAt(0) ?? 0) > 0x2e7f)
  return (wide ? Array.from(raw)[0] : raw).toUpperCase()
}
