import type { PatchRow } from './gitLineSelection'

export type ReviewNote = { path: string; rows: PatchRow[]; text: string; resolved: boolean }

export function validNotes(notes: unknown, paths: string[]): notes is ReviewNote[] {
  return Array.isArray(notes) && notes.length <= 30 && notes.every(note =>
    note && paths.includes(note.path) && typeof note.text === 'string' && note.text.trim() &&
    note.text.length <= 1000 && typeof note.resolved === 'boolean' && Array.isArray(note.rows) &&
    note.rows.length && note.rows.every((row: PatchRow) => row && row.changed === true &&
      [row.oldText, row.newText].every(v => v === null || typeof v === 'string') &&
      [row.oldLine, row.newLine].every(v => v === null || Number.isSafeInteger(v)))) &&
    JSON.stringify(notes).length <= 24000
}

/** Keep the original snapshot as the owner. A later patch can change the path, never the original line. */
export function followNotes(messages: readonly import('../store/agent').AgentMessage[], current: string) {
  const end = messages.findIndex(m => m.id === current)
  if (end < 1) return []
  const result: {owner:string; note:ReviewNote; index:number; path:string; sent?:string}[] = []
  for (let i = end - 1; i >= Math.max(0,end-100) && result.length < 30; i--) {
    const owner = messages[i]
    if (!owner.changes?.notes?.length) continue
    for (const [index,note] of owner.changes.notes.entries()) {
      if (note.resolved || result.length >= 30) continue
      const serialized = JSON.stringify(note)
      let path = note.path
      let sent: string | undefined
      for (let j = i+1; j <= end; j++) {
        const reply = messages[j]
        const rename = reply.changes?.files.find(f => f.oldPath === path)
        if (rename) path = rename.path
        if (reply.role === 'user' && reply.attachments?.some(a => a.kind === 'pasted-text' &&
          a.text.startsWith('{"reviewMessageId":' + JSON.stringify(owner.id) + ',') &&
          a.text.includes(serialized))) sent = reply.id
      }
      if (messages[end].changes?.files.some(f => f.path === path)) result.push({owner:owner.id,note,index,path,sent})
    }
  }
  return result
}
