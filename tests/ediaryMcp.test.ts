import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EdiaryMcpClient, EdiaryMcpError } from '../src/main/importers/ediaryMcp'

const root = join(process.cwd(), 'tests', '.tmp-unit-ediary-mcp')
const fakeServer = join(root, 'fake-mcp.cjs')

const fakeScript = `
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
const tools = ['ediary_file_open','ediary_file_close','ediary_file_info','ediary_diary_list','ediary_diary_get','ediary_doc_list','ediary_doc_get','ediary_tag_list'];
function respond(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n'); }
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === 'initialize') { respond(msg.id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-mcp', version: '1.0.0' } }); return; }
  if (msg.method === 'notifications/initialized') return;
  if (msg.method === 'tools/list') { respond(msg.id, { tools: tools.map((name) => ({ name, inputSchema: { type: 'object' } })) }); return; }
  if (msg.method === 'tools/call') {
    const params = msg.params || {};
    const args = params.arguments || {};
    if (params.name === 'ediary_diary_list') return;
    if (params.name === 'ediary_diary_get' && args.id === 'err') {
      respond(msg.id, { isError: true, content: [{ type: 'text', text: JSON.stringify({ code: -32002, message: 'failed', data: { error: '密码不正确' } }) }] });
      return;
    }
    if (params.name === 'ediary_diary_get' && args.id === 'crash') { process.exit(3); return; }
    respond(msg.id, { content: [{ type: 'text', text: JSON.stringify({ ok: true, name: params.name, args }) }] });
    return;
  }
});
process.stdout.write('server booted\\n');
`

beforeAll(() => {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  writeFileSync(fakeServer, fakeScript, 'utf8')
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function makeClient(overrides: { requestTimeoutMs?: number } = {}) {
  return new EdiaryMcpClient({
    exePath: process.execPath,
    command: process.execPath,
    args: [fakeServer],
    handshakeTimeoutMs: 4000,
    requestTimeoutMs: overrides.requestTimeoutMs ?? 1500
  })
}

describe('EdiaryMcpClient', () => {
  it('connects, lists tools and calls whitelisted read-only tools', async () => {
    const client = makeClient()
    await client.connect()
    const tools = await client.listTools()
    expect(tools.has('ediary_diary_get')).toBe(true)
    expect(tools.size).toBe(8)

    const opened = await client.callTool<any>('ediary_file_open', { file: 'C:\\test.edf' })
    expect(opened).toEqual({ ok: true, name: 'ediary_file_open', args: { file: 'C:\\test.edf' } })

    await expect(client.callTool('ediary_diary_delete', { id: '1' })).rejects.toThrow(/不允许调用非只读工具/)
    await expect(client.callTool('ediary_diary_get', { id: 'err' })).rejects.toThrow('密码不正确')

    client.close()
    expect(client.isAlive()).toBe(false)
  })

  it('times out hung tool calls', async () => {
    const client = makeClient()
    await client.connect()
    await expect(client.callTool('ediary_diary_list', {}, 250)).rejects.toThrow(/超时/)
    client.close()
  })

  it('rejects pending calls when the process exits', async () => {
    const client = makeClient({ requestTimeoutMs: 4000 })
    await client.connect()
    const err = await client.callTool('ediary_diary_get', { id: 'crash' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EdiaryMcpError)
    expect(String((err as Error).message)).toMatch(/已退出/)
    expect(client.isAlive()).toBe(false)
  })
})
