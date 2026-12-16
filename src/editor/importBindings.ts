import type { Text } from '@codemirror/state'
import type { SyntaxNode, Tree } from '@lezer/common'
import { parseImports } from './importJump'

/** Languages whose import bindings can be dimmed. */
export type ImportBindingLang = 'js' | 'python' | 'rust' | 'java'

export type ImportBinding = { name: string; from: number; to: number }
export type ImportStatementRange = { from: number; to: number }

export type ImportScan = {
  bindings: ImportBinding[]
  /** Whole import statements, skipped by the usage scan so module paths never count as use. */
  statements: ImportStatementRange[]
}

/**
 * Extract local import bindings from the language tree.
 *
 * The tree supplies the real declarations: commented-out imports, template strings and code samples
 * never become bindings. Ranges point at the local name only, which is what the editor dims.
 */
export function importScan(tree: Tree, doc: Text, lang: ImportBindingLang): ImportScan {
  switch (lang) {
    case 'js':
      return jsImports(tree, doc)
    case 'python':
      return pythonImports(tree, doc)
    case 'rust':
      return rustImports(tree, doc)
    case 'java':
      return javaImports(tree, doc)
  }
}

/* ------------------------------------------------------------------ */
/* JavaScript / TypeScript                                             */
/* ------------------------------------------------------------------ */

function jsImports(tree: Tree, doc: Text): ImportScan {
  const statements: ImportStatementRange[] = []
  tree.iterate({
    enter(ref) {
      if (ref.name === 'ImportDeclaration') statements.push({ from: ref.from, to: ref.to })
    },
  })
  if (!statements.length) return { bindings: [], statements }

  const bindings: ImportBinding[] = []
  for (const parsed of parseImports(doc)) {
    for (const target of [parsed.defaultName, parsed.namespace, ...parsed.names]) {
      if (!target) continue
      // `parseImports` is the tested fallback for syntax Lezer cannot represent (for example
      // `import Foo, * as NS`). The tree range keeps exactly the real declarations.
      if (!statements.some((range) => target.from >= range.from && target.from < range.to)) continue
      addBinding(bindings, target.name, target.from, target.to)
    }
  }
  return { bindings, statements }
}

/* ------------------------------------------------------------------ */
/* Python                                                              */
/* ------------------------------------------------------------------ */

function pythonImports(tree: Tree, doc: Text): ImportScan {
  const bindings: ImportBinding[] = []
  const statements: ImportStatementRange[] = []
  tree.iterate({
    enter(ref) {
      if (ref.name !== 'ImportStatement') return
      statements.push({ from: ref.from, to: ref.to })
      pythonStatementBindings(ref.node, doc, bindings)
    },
  })
  return { bindings, statements }
}

/**
 * Walk the direct children after the `import` token. Commas separate import items; the first
 * `VariableName` is the module path (plain import) or imported name (from-import), and an `as`
 * alias replaces the local binding.
 */
function pythonStatementBindings(statement: SyntaxNode, doc: Text, out: ImportBinding[]): void {
  let importToken: SyntaxNode | null = null
  for (let child = statement.firstChild; child; child = child.nextSibling) {
    if (child.name === 'import') {
      importToken = child
      break
    }
  }
  if (!importToken) return

  let first: SyntaxNode | null = null
  let alias: SyntaxNode | null = null
  let wantAlias = false

  const flush = () => {
    const local = alias ?? first
    if (local) addBinding(out, doc.sliceString(local.from, local.to), local.from, local.to)
    first = null
    alias = null
    wantAlias = false
  }

  for (let child = importToken.nextSibling; child; child = child.nextSibling) {
    if (child.name === 'VariableName') {
      if (wantAlias) {
        alias = child
        wantAlias = false
      } else if (!first) {
        first = child
      }
    } else if (child.name === 'as') {
      wantAlias = true
    } else if (child.name === ',') {
      flush()
    }
  }
  flush()
}

/* ------------------------------------------------------------------ */
/* Rust                                                                */
/* ------------------------------------------------------------------ */

function rustImports(tree: Tree, doc: Text): ImportScan {
  const bindings: ImportBinding[] = []
  const statements: ImportStatementRange[] = []
  tree.iterate({
    enter(ref) {
      if (ref.name !== 'UseDeclaration') return
      statements.push({ from: ref.from, to: ref.to })
      // `pub use` re-exports names instead of binding them for this module.
      if (directChild(ref.node, 'Vis')) return
      collectRustBindings(ref.node, doc, bindings)
    },
  })
  return { bindings, statements }
}

function collectRustBindings(node: SyntaxNode, doc: Text, out: ImportBinding[]): void {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'BoundIdentifier') {
      addBinding(out, doc.sliceString(child.from, child.to), child.from, child.to)
      continue
    }
    // `use foo::{self, Bar}` binds `foo`; only the `self` token itself is dimmed.
    if (child.name === 'self' && node.name === 'UseList') {
      const name = rustSelfBinding(node, doc)
      if (name) addBinding(out, name, child.from, child.to)
      continue
    }
    collectRustBindings(child, doc, out)
  }
}

function rustSelfBinding(list: SyntaxNode, doc: Text): string | null {
  const prefix = list.parent
  if (!prefix) return null
  const path = doc.sliceString(prefix.from, list.from).replace(/::\s*$/, '').trim()
  const name = path.split('::').at(-1)?.trim() ?? ''
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return null
  if (name === 'self' || name === 'super' || name === 'crate' || name === '_') return null
  return name
}

/* ------------------------------------------------------------------ */
/* Java                                                                */
/* ------------------------------------------------------------------ */

function javaImports(tree: Tree, doc: Text): ImportScan {
  const bindings: ImportBinding[] = []
  const statements: ImportStatementRange[] = []
  tree.iterate({
    enter(ref) {
      if (ref.name !== 'ImportDeclaration') return
      statements.push({ from: ref.from, to: ref.to })
      // `import a.b.*` / `import static a.b.C.*` have no single local binding.
      if (directChild(ref.node, 'Asterisk')) return
      const scoped = directChild(ref.node, 'ScopedIdentifier')
      if (!scoped) return
      const last = lastIdentifier(scoped)
      if (last) addBinding(bindings, doc.sliceString(last.from, last.to), last.from, last.to)
    },
  })
  return { bindings, statements }
}

function lastIdentifier(node: SyntaxNode): SyntaxNode | null {
  if (node.name === 'Identifier') return node
  let best: SyntaxNode | null = null
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const hit = lastIdentifier(child)
    if (hit && (!best || hit.from > best.from)) best = hit
  }
  return best
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

function directChild(node: SyntaxNode, name: string): SyntaxNode | null {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === name) return child
  }
  return null
}

function addBinding(out: ImportBinding[], name: string, from: number, to: number): void {
  if (out.some((binding) => binding.from === from && binding.to === to)) return
  out.push({ name, from, to })
}
