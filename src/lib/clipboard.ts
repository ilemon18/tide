import { t } from '../i18n'
import { useUi } from '../store/ui'

/** navigator.clipboard is occasionally unavailable in WKWebView; retain an execCommand fallback. */
function legacyCopy(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(area)
  return ok
}

export async function writeClipboardText(text: string): Promise<boolean> {
  if (!text) return false
  if (!navigator.clipboard?.writeText) return legacyCopy(text)
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return legacyCopy(text)
  }
}

export async function copyText(text: string, label: string): Promise<boolean> {
  const copied = await writeClipboardText(text)
  if (copied) {
    useUi.getState().toast(t('copy.copied', { label }), 'success')
  } else {
    useUi.getState().toast(t('copy.failed', { label }), 'error')
  }
  return copied
}
