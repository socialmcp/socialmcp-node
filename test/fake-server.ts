import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface Seen {
  method: string
  path: string
  query: URLSearchParams
  headers: IncomingMessage['headers']
  body: Buffer
  json?: any
}

type Handler = (req: Seen, res: ServerResponse) => void | Promise<void>

/** A real HTTP server standing in for the SocialMCP API. Routes answer in order of registration. */
export async function fakeApi() {
  const seen: Seen[] = []
  const routes: { method: string; path: string | RegExp; handler: Handler }[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const url = new URL(req.url!, 'http://x')
    const body = Buffer.concat(chunks)
    const s: Seen = { method: req.method!, path: url.pathname, query: url.searchParams, headers: req.headers, body }
    if (String(req.headers['content-type']).startsWith('application/json')) s.json = JSON.parse(body.toString())
    seen.push(s)
    const i = routes.findIndex((r) => r.method === s.method && (typeof r.path === 'string' ? r.path === s.path : r.path.test(s.path)))
    if (i === -1) return send(res, 404, { error: { code: 'no_route', message: `${s.method} ${s.path}` } })
    await routes[i].handler(s, res)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}/api/v1`,
    origin: `http://127.0.0.1:${port}`,
    seen,
    /** Answer `times` requests (default: every request) to method+path. */
    on(method: string, path: string | RegExp, handler: Handler | { status?: number; body?: unknown; headers?: Record<string, string> }, times = Infinity) {
      const h: Handler = typeof handler === 'function' ? handler : (_, res) => send(res, handler.status ?? 200, handler.body ?? {}, handler.headers)
      const route = {
        method,
        path,
        handler: async (s: Seen, res: ServerResponse) => {
          if (--times <= 0) routes.splice(routes.indexOf(route), 1)
          await h(s, res)
        },
      }
      routes.push(route)
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  }
}

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

export const post = (over: Record<string, unknown> = {}) => ({
  id: 'pst_1',
  status: 'scheduled',
  kind: 'post',
  parts: [{ text: 'hello' }],
  scheduledAt: '2030-01-01T09:00:00.000Z',
  slotAt: null,
  splitFrom: null,
  publishedAt: null,
  updatedAt: '2029-12-01T09:00:00.000Z',
  createdVia: 'api',
  createdByAgent: null,
  needsApproval: false,
  targets: [],
  ...over,
})
