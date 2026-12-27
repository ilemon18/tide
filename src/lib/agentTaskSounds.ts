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

  const deadline = performance.now() + 2000
  nextSoundAt = deadline
  playClip(sound, () => {
    if (nextSoundAt === deadline) nextSoundAt = 0
  })
}

/** Local previews should not consume the background notification cooldown. */
export function playClip(sound: Sound, onFailure: () => void) {
  try {
    current?.pause()
    const clip = new Audio(`/sounds/agent/${sound}.wav`)
    current = clip
    void clip.play().catch(() => {
      // Starting another preview intentionally interrupts this one.
      if (current === clip) onFailure()
    })
  } catch {
    onFailure()
  }
}
