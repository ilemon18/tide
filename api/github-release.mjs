import site from '../site/site.config.json' with { type: 'json' }

const LIMIT = 512 * 1024
/** Public release metadata only; this endpoint cannot proxy caller-supplied URLs. */
export default async function githubRelease(request, response) {
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  if (request.method !== 'GET') {
    response.statusCode = 405
    response.setHeader('Allow', 'GET')
    response.end('{}')
    return
  }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  const close = () => controller.abort()
  response.once('close', close)
  try {
    const upstream = await fetch(
      `https://github.com/${site.repository}/releases/latest/download/latest.json`,
      { signal: controller.signal },
    )
    if (!upstream.ok || !upstream.body || Number(upstream.headers.get('content-length')) > LIMIT)
      throw new Error('Unavailable')
    const reader = upstream.body.getReader(),
      chunks = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > LIMIT) {
          await reader.cancel()
          throw new Error('Too large')
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    const bytes = Buffer.concat(chunks),
      data = JSON.parse(bytes.toString('utf8'))
    if (typeof data.version !== 'string' || !data.assets) throw new Error('Invalid manifest')
    if (controller.signal.aborted) return
    response.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-if-error=300')
    response.statusCode = 200
    response.end(JSON.stringify(data))
  } catch {
    if (!response.destroyed) {
      response.statusCode = 503
      response.end('{"error":"unavailable"}')
    }
  } finally {
    clearTimeout(timeout)
    response.removeListener('close', close)
  }
}
