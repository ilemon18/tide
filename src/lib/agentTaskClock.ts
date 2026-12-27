import { useEffect, useState } from 'react'

/** Display time only. Task execution and alerts continue in hidden windows. */
export function useAgentTaskClock(enabled: boolean, intervalMs = 1000) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setInterval> | undefined
    const tick = () => setNow(Date.now())
    const sync = () => {
      clearInterval(timer)
      if (document.hidden) return
      tick()
      timer = setInterval(tick, intervalMs)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [enabled, intervalMs])
  return now
}
