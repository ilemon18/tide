import { api } from '../lib/ipc'

export function launch(
  root: string,
  config: object,
  output: (chunk: string) => void,
  finish: (code: number | null, error?: unknown) => void,
) {
  const id = crypto.randomUUID()
  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  const ready = api.devTool(root, id, 'start', config)
  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    void ready.then(() => api.devTool(root, id, 'stop')).catch(() => {})
  }
  function fail(error: unknown) {
    if (!stopped) {
      stop()
      finish(null, error)
    }
  }
  async function read() {
    if (stopped) return
    const batch = await api.devTool(root, id, 'read')
    if (!batch || stopped) return
    for (const chunk of batch.chunks) output(chunk)
    if (batch.done) {
      stopped = true
      finish(batch.code)
      return
    }
    timer = setTimeout(() => void read().catch(fail), batch.chunks.length ? 16 : 120)
  }
  let queue = ready.then(() => undefined as void)
  void ready.then(read).catch(fail)
  return {
    stop,
    send(message: unknown) {
      queue = queue
        .then(async () => {
          if (!stopped) await api.devTool(root, id, 'send', message)
        })
        .catch(fail)
    },
  }
}
