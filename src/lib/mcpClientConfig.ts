export const formats = ['JSON', 'Claude Code', 'Codex', 'Cursor', 'VS Code'] as const
export function clientConfig(format: string, url: string, token: string) {
  const headers = { Authorization: 'Bearer ' + token }
  if (format === 'Codex')
    return (
      '[mcp_servers.tide]\nurl = "' +
      url +
      '"\nhttp_headers = { Authorization = "' +
      headers.Authorization +
      '" }'
    )
  const server = { type: format === 'Cursor' || format === 'JSON' ? undefined : 'http', url, headers }
  return JSON.stringify({ [format === 'VS Code' ? 'servers' : 'mcpServers']: { tide: server } }, null, 2)
}

export function connectionInfo(format: string, url: string, token: string) {
  return [
    'MCP: tide',
    'Transport: Streamable HTTP',
    'URL: ' + url,
    'Authorization: Bearer ' + token,
    '',
    format,
    clientConfig(format, url, token),
  ].join('\n')
}
