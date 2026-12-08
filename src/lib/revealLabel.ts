import type { MessageKey } from '../i18n/types'
import { isMac } from './paths'

export type RevealInFileManagerKey = Extract<
  MessageKey,
  'explorer.revealInFinder' | 'explorer.revealInFolder'
>

/** Finder on macOS; folder wording on Windows and Linux. */
export function revealInFileManagerKey(): RevealInFileManagerKey {
  return isMac() ? 'explorer.revealInFinder' : 'explorer.revealInFolder'
}
