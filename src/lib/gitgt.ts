import { updateApi } from './update'
import { errorText } from './ipc'
import { useUi } from '../store/ui'

export const GITGT_URL = 'https://github.com/biugle/gitgt'

/** Open the full GitGT client page through Tide's allowlisted HTTPS browser opener. */
export async function openGitGT(): Promise<void> {
  try {
    await updateApi.openPage(GITGT_URL)
  } catch (error) {
    useUi.getState().toast(errorText(error), 'error')
  }
}
