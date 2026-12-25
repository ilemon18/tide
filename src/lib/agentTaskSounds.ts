import type { Settings } from './ipc'
import type { taskNotice } from './agentTasks'

type Notice = NonNullable<ReturnType<typeof taskNotice>>
type Sound = Exclude<Notice, 'review'>
let nextSoundAt = 0
let current: HTMLAudioElement | undefined

export function playTaskSound(notices: ReadonlySet<Notice>, settings: Settings) {
  if (!settings.agentTaskSounds || performance.now() < nextSoundAt) return
  let sound: Sound
  if (settings.agentWaitingSound && notices.has('waiting')) sound = 'waiting'
  else if (settings.agentFailedSound && notices.has('failed')) sound = 'failed'
  else if (settings.agentCompletedSound && (notices.has('completed') || notices.has('review'))) sound = 'completed'
  else return

  try {
    current?.pause()
    current = new Audio(`/sounds/agent/${sound}.wav`)
    nextSoundAt = performance.now() + 2000
    void current.play().catch(() => {})
  } catch {
    // WebView audio may be unavailable. Task notifications must still work.
  }
}
