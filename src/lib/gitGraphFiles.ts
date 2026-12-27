import type { GitFile } from './ipc'

export type GitFileRow = { path: string; name: string; depth: number; file?: GitFile }
/** Derived only from resident file pages; no repository tree or file content is loaded. */
export function prepareGitFileRows(files: GitFile[], tree: boolean, locale: string) {
  const compare = new Intl.Collator(locale, { numeric: true }).compare
  if (!tree) {
    const rows = [...files].sort((a, b) => compare(a.path, b.path))
      .map(file => ({ path: file.path, name: file.path, depth: 0, file }))
    return (_collapsed: ReadonlySet<string>): GitFileRow[] => rows
  }
  type Node = { path: string; name: string; file?: GitFile; children: Map<string, Node> }
  const root: Node = { path: '', name: '', children: new Map() }
  for (const file of files) {
    let node = root, path = ''
    const parts = file.path.split('/')
    for (const [index, name] of parts.entries()) {
      path = path ? `${path}/${name}` : name
      let child = node.children.get(name)
      if (!child) { child = { path, name, children: new Map() }; node.children.set(name, child) }
      if (index === parts.length - 1) child.file = file
      node = child
    }
  }
  // Sort siblings once. A toggle only traverses expanded folders.
  const prepare = (node: Node, depth: number): GitFileRow[] => {
    const children = [...node.children.values()].sort((a, b) =>
      Number(Boolean(a.file)) - Number(Boolean(b.file)) || compare(a.name, b.name))
    return children.map(child => {
      const row = { path: child.path, name: child.name, depth, file: child.file }
      if (!child.file) folders.set(row.path, prepare(child, depth + 1))
      return row
    })
  }
  const folders = new Map<string, GitFileRow[]>()
  const top = prepare(root, 0)
  return (collapsed: ReadonlySet<string>) => {
    const rows: GitFileRow[] = []
    const visit = (children: GitFileRow[]) => {
      for (const row of children) {
        rows.push(row)
        if (!row.file && !collapsed.has(row.path)) visit(folders.get(row.path)!)
      }
    }
    visit(top)
    return rows
  }
}

/** Calendar comparisons use local dates, including midnight and daylight-saving transitions. */
export function gitCommitDay(time: number, now = new Date()): 'today' | 'yesterday' | null {
  const date = new Date(time * 1000)
  const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (same(date, now)) return 'today'
  const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1)
  return same(date, yesterday) ? 'yesterday' : null
}
