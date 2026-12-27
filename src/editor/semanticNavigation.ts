import ts from 'typescript'
import type { SymbolReference } from './references'

export type NavigationRequest = {
  root: string
  rel: string
  position: number
  definition: boolean
  files: Map<string, string>
  imports: Map<string, string>
}

/** A one-shot program over authorized snapshots only. Never read plugins, libraries or files from disk. */
export function semanticLocations(request: NavigationRequest): SymbolReference[] {
  const { files, imports, root, rel, position, definition } = request
  const options: ts.CompilerOptions = {
    allowJs: true, checkJs: true, noLib: true, types: [], target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve, baseUrl: '/', paths: { '@/*': ['/src/*'], '~/*': ['/src/*'] },
  }
  const readFile = (path: string) => files.get(path.slice(1))
  const fileExists = (path: string) => path.startsWith('/') && files.has(path.slice(1))
  const service = ts.createLanguageService({
    getCompilationSettings: () => options,
    getScriptFileNames: () => Array.from(files.keys(), path => '/' + path),
    getScriptVersion: () => '1',
    getScriptSnapshot(path) {
      const text = readFile(path)
      return text == null ? undefined : ts.ScriptSnapshot.fromString(text)
    },
    getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '/lib.d.ts',
    fileExists, readFile,
    resolveModuleNames: (names, source) => names.map(name => {
      const target = imports.get(source.slice(1) + '\0' + name)
      if (target && files.has(target)) return { resolvedFileName: '/' + target }
      return ts.resolveModuleName(name, source, options, { fileExists, readFile }).resolvedModule
    }),
  })
  try {
    const path = '/' + rel
    const definitions = service.getDefinitionAtPosition(path, position)
    // A renamed import has a file-local alias. Start at its export to include sibling imports.
    const target = definitions?.length === 1 && definitions[0].fileName !== path ? definitions[0] : undefined
    const entries = definition ? definitions
      : service.getReferencesAtPosition(target?.fileName ?? path, target?.textSpan.start ?? position)
    const hits: SymbolReference[] = []
    const program = service.getProgram()
    for (const { fileName, textSpan } of entries ?? []) {
      const file = program?.getSourceFile(fileName)
      if (!file || !fileExists(fileName)) continue
      const { line, character } = file.getLineAndCharacterOfPosition(textSpan.start)
      const start = file.getLineStarts()[line]
      const end = file.getLineStarts()[line + 1] ?? file.text.length
      const left = Math.max(start, textSpan.start - 80)
      hits.push({
        root, rel: fileName.slice(1), line: line + 1, column: character + 1, length: textSpan.length,
        preview: file.text.slice(left, Math.min(end, left + 200)).trim(),
      })
      if (hits.length > 200) break
    }
    return hits
  } finally {
    service.dispose()
  }
}
