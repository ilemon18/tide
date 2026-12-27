import { expect, it } from 'vitest'
import { resolveAgentCodeFileLink, resolveAgentFileLink, resolveIndexedBareFile } from './agentLinks'

it.each([
  ['./src/main.ts', { rel: 'src/main.ts' }],
  ['src/../README.md', { rel: 'README.md' }],
  ['/repo/src/main.ts:12:3', { rel: 'src/main.ts', line: 12, col: 3 }],
  ['README.md:12', { rel: 'README.md', line: 12, col: 1 }],
  ['src/main.ts#L12C3', { rel: 'src/main.ts', line: 12, col: 3 }],
  ['src/my%20file.ts', { rel: 'src/my file.ts' }],
])('resolves %s within the chat workspace', (href, result) => {
  expect(resolveAgentFileLink('/repo', href)).toEqual(result)
})

it.each([
  '', '#heading', '../private.txt', 'src/../../private.txt', '/repo-other/file',
  '/repo/../private.txt', '/elsewhere/file', '//server/share', 'https://example.com',
  'javascript:123', 'javascript:alert(1)', 'data:text/html,test', 'file:///repo/file',
  '%2e%2e/private.txt', '%2F%2Fserver/share', '%00file', 'src/%zz', 'src/main.ts:0',
  'src/main.ts#L9007199254740992', 'src\\..\\file',
])('rejects unsafe or unsupported references: %s', href => {
  expect(resolveAgentFileLink('/repo', href)).toBeNull()
})

it('uses the owning root and handles Windows drive paths without sending absolute paths', () => {
  expect(resolveAgentFileLink('', 'src/file.ts')).toBeNull()
  expect(resolveAgentFileLink('C:\\repo', 'C:/repo/src/file.ts:2')).toEqual({ rel: 'src/file.ts', line: 2, col: 1 })
  expect(resolveAgentFileLink('C:/repo', 'D:/repo/src/file.ts')).toBeNull()
})

it.each([
  ['apps/ds/src/pages/AbnormalManagement/AddOrEditModal/index.service.ts:159', { rel: 'apps/ds/src/pages/AbnormalManagement/AddOrEditModal/index.service.ts', line: 159, col: 1 }],
  ['src/main.ts', { rel: 'src/main.ts' }],
  ['./src/main.ts', { rel: 'src/main.ts' }],
  ['plan.wav', { rel: 'plan.wav' }],
  ['README.md', { rel: 'README.md' }],
  ['package.json', { rel: 'package.json' }],
  ['Dockerfile', { rel: 'Dockerfile' }],
  ['scripts/Makefile', { rel: 'scripts/Makefile' }],
  ['logs/app.log', { rel: 'logs/app.log' }],
  ['index.ts:4:2', { rel: 'index.ts', line: 4, col: 2 }],
  ['src/main.ts#L3C2', { rel: 'src/main.ts', line: 3, col: 2 }],
  ['/repo/src/main.ts:12', { rel: 'src/main.ts', line: 12, col: 1 }],
])('links inline-code file reference %s within the chat workspace', (code, result) => {
  expect(resolveAgentCodeFileLink('/repo', code)).toEqual(result)
})

it.each([
  'inline', 'console.log', 'process.env', 'arr.map', 'Math.max', 'v1.2.3',
  '/hermes/ent/empDriver/byVendor', '/hermes/ent/empDriver/byVendor/v2', '/api/users',
  'https://example.com/a.ts', 'file:///repo/a.ts', 'src/main.ts()', 'some value.ts',
  'src/main.ts,', '../private.ts', '/etc/nginx/nginx.conf', 'src/',
])('keeps non-file inline code as text: %s', code => {
  expect(resolveAgentCodeFileLink('/repo', code)).toBeNull()
})

it('resolves a bare filename from the workspace index only when it is unique', () => {
  const files = ['package.json', 'src/lib/displayScale.test.ts', 'src/lib/a.ts', 'src/lib/a.ts']
  expect(resolveIndexedBareFile(files, 'package.json')).toBe('package.json')
  expect(resolveIndexedBareFile(files, 'displayScale.test.ts')).toBe('src/lib/displayScale.test.ts')
  expect(resolveIndexedBareFile(['src/a/index.ts', 'src/b/index.ts'], 'index.ts')).toBeNull()
  expect(resolveIndexedBareFile(files, 'missing.ts')).toBeNull()
  expect(resolveIndexedBareFile(files, 'src/lib/a.ts')).toBeNull()
})

it('requires a chat root and resolves Windows inline-code paths', () => {
  expect(resolveAgentCodeFileLink('', 'src/main.ts')).toBeNull()
  expect(resolveAgentCodeFileLink('C:/repo', 'C:/repo/src/main.ts:2')).toEqual({ rel: 'src/main.ts', line: 2, col: 1 })
  expect(resolveAgentCodeFileLink('C:/repo', 'D:/repo/src/main.ts')).toBeNull()
})
