import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearImportResolverCache,
  isLinkableSpecifier,
  packageSpecifier,
  resolveSpecifier,
  type ImportFileIo,
} from './importResolver'

const root = '/repo'
const ctx = { root, rel: 'src/App.tsx' }

function workspace(files: Record<string, string>): ImportFileIo {
  return {
    isFile: async (_root, rel) => Object.hasOwn(files, rel),
    readText: async (_root, rel) => files[rel] ?? null,
  }
}

beforeEach(() => {
  clearImportResolverCache()
})

describe('local and project aliases', () => {
  it('keeps relative imports, including TS ESM extension swaps', async () => {
    const io = workspace({ 'src/ui.ts': 'export const ui = 1', 'root.ts': 'export const root = 1' })
    expect(await resolveSpecifier(ctx, './ui', io)).toBe('src/ui.ts')
    expect(await resolveSpecifier(ctx, './ui.js', io)).toBe('src/ui.ts')
    expect(
      await resolveSpecifier({ root, rel: 'App.tsx' }, './root', io),
    ).toBe('root.ts')
  })

  it('keeps the built-in @/ and ~/ → src fallback', async () => {
    const io = workspace({ 'src/components/Button.tsx': 'export function Button() {}' })
    expect(await resolveSpecifier(ctx, '@/components/Button', io)).toBe('src/components/Button.tsx')
    expect(await resolveSpecifier(ctx, '~/components/Button', io)).toBe('src/components/Button.tsx')
  })

  it('reads JSONC tsconfig paths, tries target arrays and handles exact aliases', async () => {
    const io = workspace({
      'tsconfig.json': `{
        // Project aliases may contain comments and trailing commas.
        "compilerOptions": {
          "baseUrl": ".",
          "paths": {
            "@components/*": ["missing/*", "src/components/*"],
            "@components": ["src/components/index.ts"],
          },
        },
      }`,
      'src/components/Button.tsx': 'export function Button() {}',
      'src/components/index.ts': 'export * from "./Button"',
    })
    expect(await resolveSpecifier(ctx, '@components/Button', io)).toBe('src/components/Button.tsx')
    expect(await resolveSpecifier(ctx, '@components', io)).toBe('src/components/index.ts')
  })

  it('lets the longest project alias prefix override another alias and the built-in fallback', async () => {
    const io = workspace({
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: {
            '@/*': ['legacy/*'],
            '@ui/*': ['src/ui/*'],
          },
        },
      }),
      'legacy/button.ts': 'export const legacy = true',
      'src/button.ts': 'export const fallback = true',
      'src/ui/button.ts': 'export const button = true',
    })
    expect(await resolveSpecifier(ctx, '@/button', io)).toBe('legacy/button.ts')
    expect(await resolveSpecifier(ctx, '@ui/button', io)).toBe('src/ui/button.ts')
  })

  it('follows tsconfig extends for inherited aliases', async () => {
    const io = workspace({
      'tsconfig.json': JSON.stringify({ extends: './tsconfig.base.json' }),
      'tsconfig.base.json': JSON.stringify({
        compilerOptions: { baseUrl: '.', paths: { '@shared/*': ['shared/*'] } },
      }),
      'shared/math.ts': 'export const add = (a: number, b: number) => a + b',
    })
    expect(await resolveSpecifier(ctx, '@shared/math', io)).toBe('shared/math.ts')
  })

  it('follows solution-style references for app aliases', async () => {
    const io = workspace({
      'tsconfig.json': JSON.stringify({ references: [{ path: './tsconfig.app.json' }] }),
      'tsconfig.app.json': JSON.stringify({
        // `baseUrl` is optional: paths resolve from the config directory.
        compilerOptions: { paths: { '@app/*': ['src/app/*'] } },
      }),
      'src/app/routes.ts': 'export const routes = []',
    })
    expect(await resolveSpecifier(ctx, '@app/routes', io)).toBe('src/app/routes.ts')
  })
})

describe('package entries', () => {
  it('resolves a scoped package through conditional exports', async () => {
    const io = workspace({
      'node_modules/@scope/pkg/package.json': JSON.stringify({
        exports: {
          types: './dist/index.d.ts',
          import: './dist/index.js',
          require: './dist/index.cjs',
        },
      }),
      'node_modules/@scope/pkg/dist/index.js': 'export const value = 1',
      'node_modules/@scope/pkg/dist/index.cjs': 'exports.value = 1',
      'node_modules/@scope/pkg/dist/index.d.ts': 'export declare const value: number',
    })
    expect(await resolveSpecifier(ctx, '@scope/pkg', io)).toBe('node_modules/@scope/pkg/dist/index.js')
  })

  it('resolves export subpaths and wildcard mappings', async () => {
    const io = workspace({
      'node_modules/@scope/pkg/package.json': JSON.stringify({
        exports: {
          './feature/*': './dist/features/*.js',
          './package.json': './package.json',
        },
      }),
      'node_modules/@scope/pkg/dist/features/a.js': 'export const a = 1',
    })
    expect(await resolveSpecifier(ctx, '@scope/pkg/feature/a', io)).toBe(
      'node_modules/@scope/pkg/dist/features/a.js',
    )
  })

  it('falls back from module to main to types and then the package index', async () => {
    const io = workspace({
      'node_modules/fields/package.json': JSON.stringify({
        module: './dist/esm.js',
        main: './dist/index.js',
      }),
      'node_modules/fields/dist/index.js': 'module.exports = {}',
      'node_modules/types-only/package.json': JSON.stringify({ types: './index.d.ts' }),
      'node_modules/types-only/index.d.ts': 'export declare const value: number',
      'node_modules/plain/package.json': JSON.stringify({}),
      'node_modules/plain/index.js': 'module.exports = {}',
    })
    expect(await resolveSpecifier(ctx, 'fields', io)).toBe('node_modules/fields/dist/index.js')
    expect(await resolveSpecifier(ctx, 'types-only', io)).toBe('node_modules/types-only/index.d.ts')
    expect(await resolveSpecifier(ctx, 'plain', io)).toBe('node_modules/plain/index.js')
  })

  it('never falls back to the package root entry for a subpath import', async () => {
    const io = workspace({
      'node_modules/entry/package.json': JSON.stringify({ main: './root.js' }),
      'node_modules/entry/root.js': 'module.exports = "root"',
      'node_modules/entry/sub.js': 'module.exports = "sub"',
    })
    expect(await resolveSpecifier(ctx, 'entry/sub', io)).toBe('node_modules/entry/sub.js')
  })

  it('prefers the nearest nested node_modules', async () => {
    const io = workspace({
      'src/node_modules/dep/package.json': JSON.stringify({ main: './nearest.js' }),
      'src/node_modules/dep/nearest.js': 'module.exports = "nearest"',
      'node_modules/dep/package.json': JSON.stringify({ main: './root.js' }),
      'node_modules/dep/root.js': 'module.exports = "root"',
    })
    expect(await resolveSpecifier(ctx, 'dep', io)).toBe('src/node_modules/dep/nearest.js')
  })
})

describe('specifier boundaries', () => {
  it('splits scoped package names without treating a bare scope as a package', () => {
    expect(packageSpecifier('@scope/pkg/sub/path')).toEqual({
      name: '@scope/pkg',
      subpath: 'sub/path',
      exportKey: './sub/path',
    })
    expect(packageSpecifier('@components')).toBeNull()
    expect(packageSpecifier('@/components')).toBeNull()
  })

  it('accepts bare aliases and packages but rejects URLs, builtins and traversal', async () => {
    expect(isLinkableSpecifier('@components/Button')).toBe(true)
    expect(isLinkableSpecifier('@scope/pkg')).toBe(true)
    expect(isLinkableSpecifier('react')).toBe(true)
    expect(isLinkableSpecifier('node:fs')).toBe(false)
    expect(isLinkableSpecifier('https://example.com/a.js')).toBe(false)
    expect(isLinkableSpecifier('data:text/javascript,1')).toBe(false)
    expect(await resolveSpecifier(ctx, '../../outside', workspace({ 'outside.ts': '' }))).toBeNull()
    expect(await resolveSpecifier(ctx, 'node:fs', workspace({}))).toBeNull()
  })
})
