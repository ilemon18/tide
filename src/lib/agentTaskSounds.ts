import type { Settings } from './ipc'
import type { taskNotice } from './agentTasks'

export type TaskSoundNotice = NonNullable<ReturnType<typeof taskNotice>> | 'plan'
type Sound = Exclude<TaskSoundNotice, 'review'>
let nextSoundAt = 0
let current: HTMLAudioElement | undefined

export function playTaskSound(notices: ReadonlySet<TaskSoundNotice>, settings: Settings) {
  if (!settings.agentTaskSounds || performance.now() < nextSoundAt) return
  let sound: Sound
  if (settings.agentPlanSound && notices.has('plan')) sound = 'plan'
  else if (settings.agentWaitingSound && notices.has('waiting')) sound = 'waiting'
  else if (settings.agentFailedSound && notices.has('failed')) sound = 'failed'
  else if (settings.agentCompletedSound && (notices.has('completed') || notices.has('review'))) sound = 'completed'
  else return

  if (playClip(sound)) nextSoundAt = performance.now() + 2000
}

/** Local previews should not consume the background notification cooldown. */
export function playClip(sound: Sound) {
  try {
    current?.pause()
    current = new Audio(`/sounds/agent/${sound}.wav`)
    void current.play().catch(() => {})
    return true
  } catch {
    // WebView audio may be unavailable. Task notifications must still work.
    return false
  }
}
