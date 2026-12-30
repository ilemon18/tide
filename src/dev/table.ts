// Bound both dimensions: even a small input can contain hundreds of thousands of separators.
export function table(text: string, separator: string) {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false, closed = false, cells = 0
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch !== '"') field += ch
      else if (text[i + 1] === '"') { field += '"'; i++ }
      else { quoted = false; closed = true }
    } else if (ch === separator || ch === '\n' || ch === '\r' || ch === undefined) {
      if (ch === undefined && !row.length && !field && !closed) break
      if (++cells > 50000 || row.length === 100) return null
      row.push(field)
      field = ''
      closed = false
      if (ch !== separator) {
        rows.push(row)
        row = []
        if (ch === '\r' && text[i + 1] === '\n') i++
      }
    } else if (closed) return null
    else if (ch === '"' && !field) quoted = true
    else field += ch
  }
  return quoted ? null : rows
}

// Validate with the native parser but preserve numeric literals and duplicate keys.
export function pretty(text: string) {
  JSON.parse(text)
  let result = '', depth = 0, quoted = false, escaped = false, prev = ''
  for (const c of text) {
    if (quoted) {
      result += c
      if (!escaped && c === '"') quoted = false
      escaped = !escaped && c === '\\'
      continue
    }
    if (/\s/.test(c)) continue
    if (c === '}' || c === ']') depth--
    if ((prev === '{' || prev === '[' || prev === ',' || c === '}' || c === ']') &&
        !(prev === '{' && c === '}' || prev === '[' && c === ']'))
      result += '\n' + '  '.repeat(depth)
    if (c === '{' || c === '[') depth++
    if (depth > 100 || result.length > 1000000) return null
    result += c === ':' ? ': ' : c
    quoted = c === '"'
    prev = c
  }
  return result
}
