import type { AgentVerificationResult, api } from './ipc'
import { projectScripts, type ProjectScript } from './terminalTools'
import type { MessageKey } from '../i18n'

export type VerificationTarget = { chatId: string; messageId: string; root: string }
export type CheckState = 'queued' | 'running' | 'passed' | 'failed' | 'timeout' | 'unknown' | 'stopped'
export type VerificationItem = {
  command: string
  status: CheckState
  startedAt?: number
  durationMs?: number
  exitCode?: number | null
  output?: string
  clipped?: boolean
}
export type VerificationRecord = {
  messageId: string
  items: Pick<VerificationItem, 'command' | 'status'>[]
  stale: boolean
}
export type VerificationBatch = VerificationTarget & {
  id: string
  items: VerificationItem[]
  history?: VerificationRecord[]
  stale: boolean
  stopping: boolean
}

export const verificationLabels = {
  queued: 'agent.verify.queued',
  running: 'agent.verify.running',
  passed: 'agent.verify.passed',
  failed: 'agent.verify.failed',
  unknown: 'agent.verify.unknown',
  timeout: 'agent.verify.timeout',
  stopped: 'agent.verify.stopped',
  stale: 'agent.verify.stale',
} as const satisfies Record<CheckState | 'stale', MessageKey>

export function verificationStatus(batch: VerificationRecord): Exclude<CheckState, 'queued' | 'timeout'> | 'stale' {
  const has = (status: CheckState) => batch.items.some(item => item.status === status)
  if (has('running') || has('queued')) return 'running'
  if (batch.stale) return 'stale'
  if (has('failed') || has('timeout')) return 'failed'
  if (has('unknown') || !batch.items.length) return 'unknown'
  if (has('stopped')) return 'stopped'
  return 'passed'
}

export function checkResult(result: AgentVerificationResult): CheckState {
  if (result.stopped) return 'stopped'
  if (result.timedOut) return 'timeout'
  if (result.exitCode == null) return 'unknown'
  if (result.exitCode !== 0) return 'failed'
  return result.success ? 'passed' : 'unknown'
}

const priority = ['typecheck', 'type-check', 'check:types', 'lint', 'test', 'test:unit', 'test:frontend', 'build', 'check', 'verify']
function rank(command: string) {
  const name = command.split(' run ')[1]?.toLowerCase() ?? ''
  const index = priority.indexOf(name)
  if (index >= 0) return index
  return /^(test|lint|check|typecheck|type-check|build):(ci|unit|integration|e2e|types|ts|app|web|node|client|server|backend|frontend|rust|docs)$/.test(name)
    ? priority.length : -1
}

/** Discovery is on demand. Script bodies are untrusted display text, never shell input. */
export async function verificationOptions(root: string, client: Pick<typeof api, 'statFile' | 'readFile'>) {
  const exists = (path: string) => client.statFile(root, path).then(() => true, () => false)
  const [pkg, cargo, go] = await Promise.all([
    projectScripts(root, client).catch(() => null), exists('Cargo.toml'), exists('go.mod'),
  ])
  const options: ProjectScript[] = (pkg?.scripts ?? []).filter(script => rank(script.command) >= 0)
    .sort((a, b) => rank(a.command) - rank(b.command))
  for (const command of [
    ...(cargo ? ['cargo check', 'cargo test', 'cargo build'] : []),
    ...(go ? ['go test ./...', 'go build ./...'] : []),
  ]) options.push({ command, body: '' })
  return options
}

/** Re-select only commands still available in this project. Never silently substitute a different script. */
export function initialChecks(options: ProjectScript[], previous?: VerificationBatch) {
  if (!previous) return options.slice(0, 1).map(item => item.command)
  return previous.items.map(item => item.command).filter(command => options.some(option => option.command === command))
}

export function sameTurn(batch: VerificationBatch | undefined, target: VerificationTarget) {
  return batch?.root === target.root && batch.chatId === target.chatId && batch.messageId === target.messageId
}
