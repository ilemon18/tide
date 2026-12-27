import { create } from 'zustand'
import type { VoiceSettings } from './agentVoice'

// Unsaved credentials stay in this window, outside persisted settings and chat recovery.
type Draft = { edit?: VoiceSettings; key?: string; busy?: boolean; error?: string }
export const useVoiceDrafts = create(() => new Map<string, Draft>())

export function setVoiceDraft(id: string, draft?: Draft) {
  const next = new Map(useVoiceDrafts.getState())
  if (draft) next.set(id, draft)
  else next.delete(id)
  useVoiceDrafts.setState(next, true)
}

// Uploading while recording is opt-in for the current window only.
export const useVoicePreview = create(() => ({ enabled: false }))
