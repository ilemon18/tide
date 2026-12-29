import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { t } from '../i18n'
import { useUi } from '../store/ui'
import { api, errorText } from './ipc'

export async function copyMcpSecret(label: string, build: (token: string) => string): Promise<boolean> {
  let token: string
  try {
    token = await api.mcpControl<string>('token')
  } catch (error) {
    useUi.getState().toast(errorText(error), 'error')
    return false
  }

  // Token IPC can outlast WKWebView's user gesture. Keep secrets out of DOM copy fallbacks.
  try {
    await writeText(build(token))
  } catch {
    useUi.getState().toast(t('copy.failed', { label }), 'error')
    return false
  }
  useUi.getState().toast(t('copy.copied', { label }), 'success')
  return true
}
