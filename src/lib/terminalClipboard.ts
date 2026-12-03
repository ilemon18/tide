import { readText, writeHtml, writeText } from '@tauri-apps/plugin-clipboard-manager'
import { t } from '../i18n'
import { useUi } from '../store/ui'

/**
 * Terminal clipboard access goes through the native clipboard (see `tauri-plugin-clipboard-manager`
 * in `src-tauri/Cargo.toml`): WKWebView rejects or silently drops `navigator.clipboard.readText()` and
 * writing `text/html` without a user gesture. Failures surface as one shared toast instead of
 * leaving the menu item looking successful.
 */
function reportFailure() {
  useUi.getState().toast(t('copy.clipboardUnavailable'), 'error')
}

export async function copyTerminalSelection(text: string): Promise<boolean> {
  if (!text) return false
  try {
    await writeText(text)
    return true
  } catch {
    reportFailure()
    return false
  }
}

/** HTML with a plain-text alternative, so a paste target without rich support still gets the text. */
export async function copyTerminalHtml(html: string, text: string): Promise<boolean> {
  if (!html) return false
  try {
    await writeHtml(html, text)
    return true
  } catch {
    reportFailure()
    return false
  }
}

/** Clipboard text for the paste action; null keeps an empty/failed read from writing anything. */
export async function readClipboardText(): Promise<string | null> {
  try {
    const text = await readText()
    return text || null
  } catch {
    reportFailure()
    return null
  }
}