/**
 * Lightweight MCP tool discovery (`initialize` + `tools/list`) for both `stdio`
 * and Streamable `http` MCP servers, with disk + memory caching and single-flight
 * deduplication so the Asset Library can display every installed server's tools
 * and descriptions without repeatedly spawning processes.
 */

import { spawn } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { McpServerConfig, McpToolCatalogEntry, McpToolInfo } from '@magic-agents/dsh-team-craft/shared'

interface JsonRpcResponse {
  readonly id?: string | number
  readonly result?: unknown
  readonly error?: { readonly code?: number; readonly message?: string }
}

interface StoredToolCatalogFile {
  readonly version: 1
  readonly entries: Readonly<Record<string, McpToolCatalogEntry>>
}

const MCP_PROTOCOL_VERSION = '2024-11-05'
const CLIENT_INFO = { name: 'dsh-team-craft', version: '0.1.0' }
const STDIO_TIMEOUT_MS = 20_000
const HTTP_TIMEOUT_MS = 15_000
const MAX_TOOL_PAGES = 10
const MAX_TOOLS = 500

function normalizeTools(raw: unknown): McpToolInfo[] {
  if (!Array.isArray(raw)) return []
  const out: McpToolInfo[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as { name?: unknown; description?: unknown }
    if (typeof rec.name !== 'string' || !rec.name.trim()) continue
    const name = rec.name.trim()
    if (seen.has(name)) continue
    seen.add(name)
    const desc = typeof rec.description === 'string' && rec.description.trim() ? rec.description.trim() : undefined
    out.push(desc ? { name, description: desc } : { name })
    if (out.length >= MAX_TOOLS) break
  }
  return out
}

function parseJsonRpcFrames(buffer: string): { readonly messages: JsonRpcResponse[]; readonly rest: string } {
  const messages: JsonRpcResponse[] = []
  let rest = buffer

  while (rest.length > 0) {
    const trimmedLeading = rest.replace(/^[\r\n]+/, '')
    if (!trimmedLeading) {
      rest = ''
      break
    }

    // Support Content-Length framing (LSP-style) in case a custom MCP server emits it.
    if (/^content-length\s*:/i.test(trimmedLeading)) {
      const headerEnd = trimmedLeading.indexOf('\r\n\r\n')
      const altHeaderEnd = headerEnd >= 0 ? headerEnd : trimmedLeading.indexOf('\n\n')
      const sepLen = headerEnd >= 0 ? 4 : 2
      if (altHeaderEnd < 0) {
        rest = trimmedLeading
        break
      }
      const headerBlock = trimmedLeading.slice(0, altHeaderEnd)
      const match = /content-length\s*:\s*(\d+)/i.exec(headerBlock)
      const len = match ? Number(match[1]) : NaN
      if (!Number.isFinite(len) || len < 0) {
        rest = trimmedLeading.slice(altHeaderEnd + sepLen)
        continue
      }
      const bodyStart = altHeaderEnd + sepLen
      const bodyBytes = Buffer.from(trimmedLeading.slice(bodyStart), 'utf8')
      if (bodyBytes.length < len) {
        rest = trimmedLeading
        break
      }
      const jsonText = bodyBytes.subarray(0, len).toString('utf8')
      rest = bodyBytes.subarray(len).toString('utf8')
      try {
        const parsed = JSON.parse(jsonText) as JsonRpcResponse
        if (parsed && typeof parsed === 'object') messages.push(parsed)
      } catch {
        // skip malformed frame
      }
      continue
    }

    // Standard MCP stdio transport: newline-delimited JSON-RPC.
    const nl = rest.indexOf('\n')
    if (nl < 0) break
    const line = rest.slice(0, nl).trim()
    rest = rest.slice(nl + 1)
    if (!line || !line.startsWith('{')) continue
    try {
      const parsed = JSON.parse(line) as JsonRpcResponse
      if (parsed && typeof parsed === 'object') messages.push(parsed)
    } catch {
      // ignore non-JSON stdout banners
    }
  }

  return { messages, rest }
}

function parseSseJsonRpcResponse(body: string, expectedId: number): JsonRpcResponse | null {
  const lines = body.split(/\r?\n/)
  let dataLines: string[] = []
  const candidates: JsonRpcResponse[] = []

  const flush = () => {
    if (!dataLines.length) return
    const payload = dataLines.join('\n').trim()
    dataLines = []
    if (!payload || payload === '[DONE]') return
    try {
      const parsed = JSON.parse(payload) as JsonRpcResponse
      if (parsed && typeof parsed === 'object') candidates.push(parsed)
    } catch {
      // skip non-JSON SSE data
    }
  }

  for (const line of lines) {
    if (line === '') {
      flush()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }
  flush()

  return candidates.find(c => c.id === expectedId) ?? candidates[candidates.length - 1] ?? null
}

/**
 * Inspect a prepared `stdio` MCP server by performing `initialize` + `tools/list`
 * over JSON-RPC 2.0 stdio and cleanly terminating the child process.
 */
export async function inspectStdioMcpTools(
  server: McpServerConfig,
  options?: { readonly timeoutMs?: number; readonly baseEnv?: Readonly<Record<string, string | undefined>> },
): Promise<McpToolInfo[]> {
  if (server.transport !== 'stdio' || !server.command) {
    throw new Error('Stdio MCP server is missing a command')
  }
  const timeoutMs = options?.timeoutMs ?? STDIO_TIMEOUT_MS
  const env: Record<string, string | undefined> = {
    ...(options?.baseEnv ?? process.env),
    ...(server.env ?? {}),
  }

  return new Promise<McpToolInfo[]>((resolvePromise, rejectPromise) => {
    const child = spawn(server.command!, [...(server.args ?? [])], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env,
    })

    let settled = false
    let stdoutBuf = ''
    let stderrBuf = ''
    let nextId = 1
    const pending = new Map<number, { resolve: (res: JsonRpcResponse) => void; reject: (err: Error) => void }>()

    const cleanup = () => {
      clearTimeout(timer)
      try {
        child.stdin?.end()
      } catch {
        // ignore
      }
      if (!child.killed) {
        try {
          child.kill()
        } catch {
          // ignore
        }
      }
    }

    const fail = (err: Error) => {
      if (settled) return
      settled = true
      for (const p of pending.values()) p.reject(err)
      pending.clear()
      cleanup()
      rejectPromise(err)
    }

    const succeed = (tools: McpToolInfo[]) => {
      if (settled) return
      settled = true
      pending.clear()
      cleanup()
      resolvePromise(tools)
    }

    const timer = setTimeout(() => {
      fail(new Error(`Timed out waiting for MCP server tools/list after ${Math.round(timeoutMs / 1000)}s`))
    }, timeoutMs)

    const sendRaw = (payload: Record<string, unknown>) => {
      if (!child.stdin || child.stdin.destroyed) {
        throw new Error('MCP server stdin closed unexpectedly')
      }
      child.stdin.write(`${JSON.stringify(payload)}\n`, 'utf8')
    }

    const request = (method: string, params: Record<string, unknown>): Promise<JsonRpcResponse> => {
      const id = nextId++
      return new Promise<JsonRpcResponse>((res, rej) => {
        pending.set(id, { resolve: res, reject: rej })
        try {
          sendRaw({ jsonrpc: '2.0', id, method, params })
        } catch (err) {
          pending.delete(id)
          rej(err instanceof Error ? err : new Error(String(err)))
        }
      })
    }

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdoutBuf += chunk
      const { messages, rest } = parseJsonRpcFrames(stdoutBuf)
      stdoutBuf = rest
      for (const msg of messages) {
        if (typeof msg.id === 'number' && pending.has(msg.id)) {
          const waiter = pending.get(msg.id)!
          pending.delete(msg.id)
          waiter.resolve(msg)
        }
      }
    })

    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      if (stderrBuf.length < 2000) stderrBuf += chunk
    })

    child.on('error', err => fail(err))
    child.on('close', code => {
      if (!settled) {
        const detail = stderrBuf.trim()
        fail(new Error(`MCP server exited before returning tools (code ${code ?? 'unknown'})${detail ? `: ${detail}` : ''}`))
      }
    })

    void (async () => {
      try {
        const initRes = await request('initialize', {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: CLIENT_INFO,
        })
        if (initRes.error) {
          throw new Error(initRes.error.message || 'MCP initialize failed')
        }
        sendRaw({ jsonrpc: '2.0', method: 'notifications/initialized' })

        const collected: McpToolInfo[] = []
        const seen = new Set<string>()
        let cursor: string | undefined
        for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
          const listRes = await request('tools/list', cursor ? { cursor } : {})
          if (listRes.error) {
            throw new Error(listRes.error.message || 'MCP tools/list failed')
          }
          const result = listRes.result as { tools?: unknown; nextCursor?: unknown } | undefined
          for (const tool of normalizeTools(result?.tools)) {
            if (!seen.has(tool.name)) {
              seen.add(tool.name)
              collected.push(tool)
            }
          }
          cursor = typeof result?.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined
          if (!cursor || collected.length >= MAX_TOOLS) break
        }
        succeed(collected)
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)))
      }
    })()
  })
}

/**
 * Inspect a Streamable HTTP MCP server by posting `initialize` + `tools/list`.
 */
export async function inspectHttpMcpTools(
  server: McpServerConfig,
  options?: { readonly timeoutMs?: number; readonly fetchImpl?: typeof fetch },
): Promise<McpToolInfo[]> {
  if (!server.url) {
    throw new Error('HTTP MCP server is missing a url')
  }
  const fetchFn = options?.fetchImpl ?? fetch
  const timeoutMs = options?.timeoutMs ?? HTTP_TIMEOUT_MS
  let sessionId: string | undefined

  const postRpc = async (
    payload: Record<string, unknown>,
    expectedId?: number,
  ): Promise<JsonRpcResponse | null> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(server.headers ?? {}),
      ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
    }
    const res = await fetchFn(server.url!, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const sid = res.headers.get('mcp-session-id')
    if (sid) sessionId = sid
    if (!res.ok) {
      const bodyPreview = (await res.text().catch(() => '')).trim().slice(0, 240)
      throw new Error(`HTTP ${res.status} ${res.statusText}${bodyPreview ? `: ${bodyPreview}` : ''}`)
    }
    if (expectedId === undefined) return null
    const contentType = (res.headers.get('content-type') || '').toLowerCase()
    const text = await res.text()
    if (!text.trim()) return null
    if (contentType.includes('text/event-stream')) {
      return parseSseJsonRpcResponse(text, expectedId)
    }
    return JSON.parse(text) as JsonRpcResponse
  }

  const initRes = await postRpc(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      },
    },
    1,
  )
  if (initRes?.error) {
    throw new Error(initRes.error.message || 'MCP initialize failed')
  }

  await postRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => undefined)

  const collected: McpToolInfo[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  let nextId = 2
  for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
    const id = nextId++
    const listRes = await postRpc(
      {
        jsonrpc: '2.0',
        id,
        method: 'tools/list',
        params: cursor ? { cursor } : {},
      },
      id,
    )
    if (listRes?.error) {
      throw new Error(listRes.error.message || 'MCP tools/list failed')
    }
    const result = listRes?.result as { tools?: unknown; nextCursor?: unknown } | undefined
    for (const tool of normalizeTools(result?.tools)) {
      if (!seen.has(tool.name)) {
        seen.add(tool.name)
        collected.push(tool)
      }
    }
    cursor = typeof result?.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined
    if (!cursor || collected.length >= MAX_TOOLS) break
  }

  return collected
}

export class McpToolInspector {
  private readonly cacheFile: string
  private readonly memoryCache = new Map<string, McpToolCatalogEntry>()
  private readonly inFlight = new Map<string, Promise<McpToolCatalogEntry>>()
  private diskLoaded = false

  constructor(cacheRootDir: string) {
    this.cacheFile = join(cacheRootDir, 'tool-catalog.json')
  }

  private async ensureDiskLoaded(): Promise<void> {
    if (this.diskLoaded) return
    this.diskLoaded = true
    try {
      const parsed = JSON.parse(await readFile(this.cacheFile, 'utf8')) as Partial<StoredToolCatalogFile>
      if (parsed?.entries && typeof parsed.entries === 'object') {
        for (const [key, entry] of Object.entries(parsed.entries)) {
          if (entry && typeof entry.assetId === 'string' && typeof entry.contentHash === 'string' && Array.isArray(entry.tools)) {
            this.memoryCache.set(key, entry)
          }
        }
      }
    } catch {
      // ignore missing/corrupted cache file
    }
  }

  private async persistDisk(): Promise<void> {
    try {
      await mkdir(dirname(this.cacheFile), { recursive: true })
      const entries: Record<string, McpToolCatalogEntry> = {}
      for (const [k, v] of this.memoryCache.entries()) {
        entries[k] = v
      }
      const tmp = `${this.cacheFile}.${process.pid}.${Date.now()}.tmp`
      await writeFile(tmp, `${JSON.stringify({ version: 1, entries } satisfies StoredToolCatalogFile, null, 2)}\n`, 'utf8')
      await rename(tmp, this.cacheFile)
    } catch {
      // best-effort disk cache
    }
  }

  async inspect(req: {
    readonly assetId: string
    readonly contentHash: string
    readonly server: McpServerConfig
    readonly forceRefresh?: boolean
  }): Promise<McpToolCatalogEntry> {
    await this.ensureDiskLoaded()
    const cached = this.memoryCache.get(req.assetId)
    if (!req.forceRefresh && cached && cached.contentHash === req.contentHash && !cached.error) {
      return cached
    }

    const flightKey = `${req.assetId}:${req.contentHash}`
    const active = this.inFlight.get(flightKey)
    if (active) return active

    const task = (async (): Promise<McpToolCatalogEntry> => {
      try {
        const tools =
          req.server.transport === 'stdio'
            ? await inspectStdioMcpTools(req.server)
            : await inspectHttpMcpTools(req.server)
        const entry: McpToolCatalogEntry = {
          assetId: req.assetId,
          contentHash: req.contentHash,
          tools,
          discoveredAt: new Date().toISOString(),
        }
        this.memoryCache.set(req.assetId, entry)
        await this.persistDisk()
        return entry
      } catch (err) {
        return {
          assetId: req.assetId,
          contentHash: req.contentHash,
          tools: [],
          discoveredAt: new Date().toISOString(),
          error: err instanceof Error ? err.message : String(err),
        }
      }
    })()

    this.inFlight.set(flightKey, task)
    try {
      return await task
    } finally {
      if (this.inFlight.get(flightKey) === task) {
        this.inFlight.delete(flightKey)
      }
    }
  }

  async deleteAssetCache(assetId: string): Promise<void> {
    await this.ensureDiskLoaded()
    if (this.memoryCache.delete(assetId)) {
      await this.persistDisk()
    }
  }
}
