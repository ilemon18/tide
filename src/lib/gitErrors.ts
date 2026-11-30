import { errorText } from './ipc'
import { budget } from './memoryBudget'
import { useUi } from '../store/ui'

/** Keep one bounded error. Authentication values never enter the dialog or clipboard. */
export function reportGitError(error: unknown, root = '', operation = '') {
  const params = error && typeof error === 'object' && 'params' in error
    ? (error as { params?: Record<string, string> }).params ?? {} : {}
  const clean = (text: string) => text.replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/(authorization:\s*(?:basic|bearer)\s+)\S+/gi, '$1[redacted]')
    .replace(/((?:password|passwd|token|secret|oauth_token|access_token)\s*[=:]\s*)[^\s&]+/gi, '$1[redacted]')
  const message = clean(errorText(error))
  useUi.getState().showGitFailure({ message: message.slice(0, budget.gitErrorChars()), root: clean(params.root ?? root),
    operation, command: clean(params.command ?? ''), exitCode: params.exitCode ?? '', truncated: message.length > budget.gitErrorChars() })
}
