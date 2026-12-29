import { describe, expect, it } from 'vitest'
import { clientConfig, formats } from './mcpClientConfig'
import { getSettingsSections } from './settingsSections'

describe('MCP integration', () => {
  it('puts the server immediately after Agent on each platform', () => {
    const ids = getSettingsSections().map((v) => v.id)
    expect(ids[ids.indexOf('agent') + 1]).toBe('mcp')
  })
  it.each(formats)('keeps the bearer out of the %s URL', (format) => {
    const url = 'http://127.0.0.1:17391/mcp'
    const value = clientConfig(format, url, 'private')
    if (format === 'Codex') {
      expect(value).toContain('url = "' + url + '"')
      expect(value).toContain('Authorization = "Bearer private"')
    } else {
      const entry = JSON.parse(value)[format === 'VS Code' ? 'servers' : 'mcpServers'].tide
      expect(entry.url).toBe(url)
      expect(entry.headers.Authorization).toBe('Bearer private')
    }
  })
})
