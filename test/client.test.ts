import { getEventListeners } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { inspect } from 'node:util'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  APIConnectionError,
  APITimeoutError,
  AuthenticationError,
  InternalServerError,
  NotFoundError,
  RateLimitError,
  SocialMCP,
  SocialMCPError,
  UnprocessableEntityError,
  VERSION,
} from '../src/index.js'
import { fakeApi, post, send } from './fake-server.js'

let api: Awaited<ReturnType<typeof fakeApi>>
let social: SocialMCP

beforeEach(async () => {
  api = await fakeApi()
  social = new SocialMCP({ apiKey: 'smcp_test', baseUrl: api.url, maxRetries: 2 })
})
afterEach(() => api.close())

describe('client', () => {
  it('sends the API key and client headers', async () => {
    api.on('GET', '/api/v1/me', { body: { user: { id: 'u1' } } })
    const me = await social.me()
    expect(me.user.id).toBe('u1')
    const h = api.seen[0].headers
    expect(h.authorization).toBe('Bearer smcp_test')
    expect(h['user-agent']).toBe(`socialmcp-node/${VERSION}`)
    expect(h['x-socialmcp-client']).toBe(`node/${VERSION}`)
  })

  it("keeps its own Authorization, User-Agent and X-SocialMCP-Client over default headers, in any case", async () => {
    api.on('GET', '/api/v1/me', { body: { user: { id: 'u1' } } })
    const c = new SocialMCP({
      apiKey: 'smcp_test',
      baseUrl: api.url,
      defaultHeaders: { authorization: 'Bearer other', 'User-Agent': 'mine', 'x-socialmcp-client': 'mine', 'X-Trace': 't1' },
    })
    await c.me()
    const h = api.seen[0].headers
    expect(h.authorization).toBe('Bearer smcp_test')
    expect(h['user-agent']).toBe(`socialmcp-node/${VERSION}`)
    expect(h['x-socialmcp-client']).toBe(`node/${VERSION}`)
    expect(h['x-trace']).toBe('t1')
  })

  it('a tool built on the SDK names itself with clientInfo', async () => {
    api.on('GET', '/api/v1/me', { body: { user: { id: 'u1' } } })
    await new SocialMCP({ apiKey: 'smcp_test', baseUrl: api.url, clientInfo: { name: 'cli', version: '9.9.9' } }).me()
    expect(api.seen[0].headers['x-socialmcp-client']).toBe('cli/9.9.9')
    expect(api.seen[0].headers['user-agent']).toBe('socialmcp-cli/9.9.9')
  })

  it('never shows the API key when the client or its errors are printed', async () => {
    api.on('GET', '/api/v1/me', { status: 401, body: { error: { code: 'invalid_api_key', message: 'Bad key' } } })
    const c = new SocialMCP({ apiKey: 'smcp_secret_123', baseUrl: api.url, defaultHeaders: { 'X-Trace': 't1' } })
    const err = await c.me().catch((e) => e)
    const shown = [inspect(c, { depth: 5, showHidden: true }), String(c), inspect(err), String(err.stack), inspect(c.posts, { depth: 5 })]
    for (const s of shown) expect(s).not.toContain('smcp_secret_123')
  })

  it('reads the key and base URL from the environment', async () => {
    process.env.SOCIALMCP_API_KEY = 'smcp_env'
    process.env.SOCIALMCP_BASE_URL = api.url
    try {
      api.on('GET', '/api/v1/settings', { body: { timezone: 'UTC' } })
      await new SocialMCP().settings.get()
      expect(api.seen[0].headers.authorization).toBe('Bearer smcp_env')
    } finally {
      delete process.env.SOCIALMCP_API_KEY
      delete process.env.SOCIALMCP_BASE_URL
    }
  })

  it('explains a missing API key', () => {
    delete process.env.SOCIALMCP_API_KEY
    expect(() => new SocialMCP()).toThrow(SocialMCPError)
    expect(() => new SocialMCP()).toThrow(/SOCIALMCP_API_KEY.*section=developers/)
  })
})

describe('resources', () => {
  it('calls every endpoint with the right method, path, query and body', async () => {
    api.on('GET', '/api/v1/networks', { body: { networks: [{ id: 'x' }] } })
    api.on('PATCH', '/api/v1/settings', { body: { timezone: 'Europe/Paris' } })
    api.on('GET', '/api/v1/accounts', { body: { accounts: [{ id: 'acc_1' }] } })
    api.on('PATCH', '/api/v1/accounts/acc_1', { body: { id: 'acc_1' } })
    api.on('POST', '/api/v1/accounts/connect', { body: { url: 'https://c', expiresAt: 'z' } })
    api.on('PUT', '/api/v1/posting-times', { body: { accounts: [], moved: 1, kept: 0 } })
    api.on('GET', '/api/v1/posting-times/open', { body: { open: [{ at: 'a', accountIds: [] }] } })
    api.on('GET', '/api/v1/posting-times/next', { body: { next: [{ at: 'b', accountIds: ['acc_1'] }] } })
    api.on('POST', '/api/v1/login-links', { body: { url: 'https://l', expiresAt: 'z' } })
    api.on('GET', '/api/v1/posts/pst_1', { body: post() })
    api.on('PATCH', '/api/v1/posts/pst_1', { body: post() })
    api.on('DELETE', '/api/v1/posts/pst_1', { body: { deleted: true, deletedFrom: [], stillLive: [] } })
    api.on('POST', '/api/v1/posts/pst_1/cancel', { body: post({ status: 'canceled' }) })
    api.on('POST', '/api/v1/posts/pst_1/retry', { body: post() })
    api.on('POST', '/api/v1/media', { status: 201, body: { id: 'med_1' } })

    expect(await social.networks.list()).toEqual([{ id: 'x' }])
    await social.settings.update({ timezone: 'Europe/Paris' })
    expect(await social.accounts.list()).toEqual([{ id: 'acc_1' }])
    await social.accounts.update('acc_1', { xLongPosts: 'on' })
    await social.accounts.connect('linkedin')
    expect(await social.postingTimes.set({ times: [{ time: '09:00', days: ['mon'] }] })).toMatchObject({ moved: 1 })
    expect(await social.postingTimes.open({ from: new Date('2030-01-01T00:00:00Z'), to: '2030-01-08T00:00:00Z' })).toHaveLength(1)
    expect(await social.postingTimes.next({ accounts: ['acc_1', 'acc_2'], units: 3 })).toEqual([{ at: 'b', accountIds: ['acc_1'] }])
    await social.loginLinks.create({ path: '/app/settings' })
    await social.posts.get('pst_1')
    await social.posts.update('pst_1', { text: 'new', scheduledAt: new Date('2030-02-01T10:00:00Z') })
    await social.posts.delete('pst_1', { fromNetworks: true })
    expect((await social.posts.cancel('pst_1')).status).toBe('canceled')
    await social.posts.retry('pst_1')
    await social.media.create({ url: 'https://example.com/a.png', alt: 'A cat' })

    const calls = api.seen.map((s) => `${s.method} ${s.path}${s.query.size ? `?${s.query}` : ''}`)
    expect(calls).toEqual([
      'GET /api/v1/networks',
      'PATCH /api/v1/settings',
      'GET /api/v1/accounts',
      'PATCH /api/v1/accounts/acc_1',
      'POST /api/v1/accounts/connect',
      'PUT /api/v1/posting-times',
      'GET /api/v1/posting-times/open?from=2030-01-01T00%3A00%3A00.000Z&to=2030-01-08T00%3A00%3A00Z',
      'GET /api/v1/posting-times/next?accounts=acc_1%2Cacc_2&units=3',
      'POST /api/v1/login-links',
      'GET /api/v1/posts/pst_1',
      'PATCH /api/v1/posts/pst_1',
      'DELETE /api/v1/posts/pst_1?fromNetworks=true',
      'POST /api/v1/posts/pst_1/cancel',
      'POST /api/v1/posts/pst_1/retry',
      'POST /api/v1/media',
    ])
    const bodies = api.seen.map((s) => s.json)
    expect(bodies[1]).toEqual({ timezone: 'Europe/Paris' })
    expect(bodies[3]).toEqual({ xLongPosts: 'on' })
    expect(bodies[4]).toEqual({ network: 'linkedin' })
    expect(bodies[5]).toEqual({ times: [{ time: '09:00', days: ['mon'] }] })
    expect(bodies[8]).toEqual({ path: '/app/settings' })
    expect(bodies[10]).toEqual({ text: 'new', scheduledAt: '2030-02-01T10:00:00.000Z' })
    expect(bodies[14]).toEqual({ url: 'https://example.com/a.png', alt: 'A cat' })
  })

  it('creates a post with a generated idempotency key and ISO dates', async () => {
    api.on('POST', '/api/v1/posts', { status: 201, body: post() })
    await social.posts.create({ text: 'Shipped', networks: ['x'], scheduledAt: new Date('2030-01-01T09:00:00Z') })
    const body = api.seen[0].json
    expect(body).toMatchObject({ text: 'Shipped', networks: ['x'], scheduledAt: '2030-01-01T09:00:00.000Z' })
    expect(body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('publishes an X Article: the title and cover go beside the Markdown text, and on the part when editing', async () => {
    const article = { text: '# Why\n\nIt was **slow**.', article: { title: 'How we cut our build time in half', cover: 'med_cover' } }
    api.on('POST', '/api/v1/posts', { status: 201, body: post({ kind: 'article', parts: [{ ...article, mediaIds: ['med_cover'] }] }) })
    api.on('PATCH', '/api/v1/posts/pst_1', { body: post({ kind: 'article', parts: [{ text: 'Shorter.', article: { title: 'A new title' } }] }) })

    const created = await social.posts.create({ ...article, networks: ['x'], idempotencyKey: 'k' })
    expect(api.seen[0].json).toEqual({ ...article, networks: ['x'], idempotencyKey: 'k' })
    expect(created.kind).toBe('article')
    expect(created.parts[0].article).toEqual({ title: 'How we cut our build time in half', cover: 'med_cover' })

    const edited = await social.posts.update('pst_1', { parts: [{ text: 'Shorter.', article: { title: 'A new title' } }] })
    expect(api.seen[1].json).toEqual({ parts: [{ text: 'Shorter.', article: { title: 'A new title' } }] })
    expect(edited.parts[0].article?.title).toBe('A new title')
  })

  it('sends empty accounts and networks lists as [] instead of dropping them (dropped, they mean "default" or "every account")', async () => {
    api.on('POST', '/api/v1/posts', { status: 201, body: post() })
    api.on('PUT', '/api/v1/posting-times', { body: { accounts: [], moved: 0, kept: 0 } })
    await social.posts.create({ text: 'Hi', networks: [], accounts: [] })
    await social.postingTimes.set({ times: [], accounts: [] })
    expect(api.seen[0].json).toMatchObject({ networks: [], accounts: [] })
    expect(api.seen[1].json).toEqual({ times: [], accounts: [] })
  })

  it('keeps a given idempotency key and passes postingTime next', async () => {
    api.on('POST', '/api/v1/posts', { status: 201, body: post() })
    await social.posts.create({ text: 'Hi', postingTime: 'next', idempotencyKey: 'mine' })
    expect(api.seen[0].json).toEqual({ text: 'Hi', postingTime: 'next', idempotencyKey: 'mine' })
  })

  it('lists one page with filters, and listAll follows nextCursor', async () => {
    api.on('GET', '/api/v1/posts', (s, res) => {
      const cursor = s.query.get('cursor')
      if (!cursor) return send(res, 200, { posts: [post({ id: 'a' }), post({ id: 'b' })], nextCursor: 'c2' })
      if (cursor === 'c2') return send(res, 200, { posts: [post({ id: 'c' })], nextCursor: null })
    })
    const ids: string[] = []
    for await (const p of social.posts.listAll({ status: ['failed', 'missed'], limit: 2 })) ids.push(p.id)
    expect(ids).toEqual(['a', 'b', 'c'])
    expect(api.seen.map((s) => s.query.toString())).toEqual(['status=failed%2Cmissed&limit=2', 'status=failed%2Cmissed&limit=2&cursor=c2'])
  })
})

describe('posts changed since', () => {
  it('lists posts changed since a time (Date or string) and listAll passes updatedSince to every page', async () => {
    api.on('GET', '/api/v1/posts', (s, res) => {
      if (!s.query.get('cursor'))
        return send(res, 200, { posts: [post({ id: 'old', status: 'failed', updatedAt: '2030-01-01T10:00:00.000Z' })], nextCursor: 'n2' })
      return send(res, 200, { posts: [post({ id: 'new', status: 'published', updatedAt: '2030-01-01T11:00:00.000Z' })], nextCursor: '' })
    })
    const seen: string[] = []
    for await (const p of social.posts.listAll({ updatedSince: new Date('2030-01-01T09:30:00Z'), status: ['published', 'failed'] }))
      seen.push(`${p.id}@${p.updatedAt}`)
    expect(seen).toEqual(['old@2030-01-01T10:00:00.000Z', 'new@2030-01-01T11:00:00.000Z'])
    expect(api.seen.map((s) => s.query.get('updatedSince'))).toEqual(['2030-01-01T09:30:00.000Z', '2030-01-01T09:30:00.000Z'])
    expect(api.seen[1].query.get('cursor')).toBe('n2')

    await social.posts.list({ updatedSince: '2030-01-01T11:00:00.000Z' })
    expect(api.seen[2].query.get('updatedSince')).toBe('2030-01-01T11:00:00.000Z')
  })

  it('stops paging on a null or empty nextCursor', async () => {
    api.on('GET', '/api/v1/posts', { body: { posts: [post()], nextCursor: '' } })
    const ids: string[] = []
    for await (const p of social.posts.listAll()) ids.push(p.id)
    expect(ids).toEqual(['pst_1'])
    expect(api.seen).toHaveLength(1)
  })
})

describe('errors', () => {
  it('treats an answer missing a list it must have as an error, not an empty list', async () => {
    api.on('GET', '/api/v1/posts', { body: { nextCursor: null } })
    api.on('GET', '/api/v1/accounts', { body: { ok: true } })
    api.on('GET', '/api/v1/networks', { body: { networks: null } })
    for (const call of [() => social.posts.list(), () => social.accounts.list(), () => social.networks.list()]) {
      const err = await call().catch((e) => e)
      expect(err).toBeInstanceOf(SocialMCPError)
      expect(err.message).toMatch(/has no (posts|accounts|networks) list/)
    }
  })

  it('falls back to backoff when Retry-After is not a number or a date', async () => {
    api.on('GET', '/api/v1/me', { status: 503, body: {}, headers: { 'retry-after': 'soon' } }, 1)
    api.on('GET', '/api/v1/me', { body: { user: { id: 'u1' } } })
    const started = Date.now()
    expect((await social.me()).user.id).toBe('u1')
    expect(Date.now() - started).toBeLessThan(5000)
    expect(api.seen).toHaveLength(2)
  })

  it('turns error bodies into typed errors with code, message and details', async () => {
    api.on('POST', '/api/v1/posts', {
      status: 422,
      body: { error: { code: 'too_long', message: 'Too long for X (312/280).', details: { network: 'x', length: 312 } } },
    })
    const err = await social.posts.create({ text: 'x'.repeat(312) }).catch((e) => e)
    expect(err).toBeInstanceOf(UnprocessableEntityError)
    expect(err).toMatchObject({ status: 422, code: 'too_long', message: 'Too long for X (312/280).', details: { network: 'x', length: 312 } })
    expect(api.seen).toHaveLength(1)
  })

  it('turns a success answer that is not JSON into a SocialMCPError', async () => {
    api.on('GET', '/api/v1/me', (_, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<html>Sign in to the Wi-Fi</html>')
    })
    const err = await social.me().catch((e) => e)
    expect(err).toBeInstanceOf(SocialMCPError)
    expect(err.message).toContain('<html>Sign in to the Wi-Fi')
  })

  it('maps statuses to classes, and copes with a body that is not JSON', async () => {
    api.on('GET', '/api/v1/me', { status: 401, body: { error: { code: 'invalid_api_key', message: 'Bad key' } } })
    api.on('GET', '/api/v1/posts/nope', (_, res) => {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('Not here')
    })
    await expect(social.me()).rejects.toBeInstanceOf(AuthenticationError)
    const err = await social.posts.get('nope').catch((e) => e)
    expect(err).toBeInstanceOf(NotFoundError)
    expect(err).toMatchObject({ code: 'unknown', message: 'Not here' })
  })
})

describe('retries', () => {
  it('retries 503 and honours Retry-After, sending the same idempotency key', async () => {
    api.on('POST', '/api/v1/posts', { status: 503, body: { error: { code: 'busy', message: 'Busy' } }, headers: { 'retry-after': '0' } }, 1)
    api.on('POST', '/api/v1/posts', { status: 201, body: post() })
    const started = Date.now()
    await social.posts.create({ text: 'Hi' })
    expect(Date.now() - started).toBeLessThan(400)
    expect(api.seen).toHaveLength(2)
    expect(api.seen[0].json.idempotencyKey).toBe(api.seen[1].json.idempotencyKey)
  })

  it('gives up after maxRetries with the last error', async () => {
    api.on('GET', '/api/v1/me', { status: 500, body: { error: { code: 'internal', message: 'Oops' } }, headers: { 'retry-after': '0' } })
    await expect(social.me()).rejects.toBeInstanceOf(InternalServerError)
    expect(api.seen).toHaveLength(3)
  })

  it('never retries 429 (daily limit) or 422', async () => {
    api.on('POST', '/api/v1/posts', { status: 429, body: { error: { code: 'daily_limit', message: 'Limit' } } })
    await expect(social.posts.create({ text: 'Hi' })).rejects.toBeInstanceOf(RateLimitError)
    expect(api.seen).toHaveLength(1)
  })

  it('retries a dropped connection, then reports it', async () => {
    api.on('GET', '/api/v1/me', (_, res) => {
      res.socket!.destroy()
    })
    const err = await social.me({ maxRetries: 1 }).catch((e) => e)
    expect(err).toBeInstanceOf(APIConnectionError)
    expect(api.seen).toHaveLength(2)
  })

  it('times out', async () => {
    api.on('GET', '/api/v1/me', () => {}) // never answers
    const err = await social.me({ timeout: 100, maxRetries: 0 }).catch((e) => e)
    expect(err).toBeInstanceOf(APITimeoutError)
  })

  it('times out when the answer starts but its body never finishes', async () => {
    api.on('GET', '/api/v1/me', (_, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' })
      res.write('{"user":') // and nothing more
    })
    const err = await social.me({ timeout: 200, maxRetries: 0 }).catch((e) => e)
    expect(err).toBeInstanceOf(APITimeoutError)
  })

  it('retries a connection dropped halfway through the body, then reports it as a connection error', async () => {
    api.on('GET', '/api/v1/me', (_, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' })
      res.write('{"user":', () => res.socket!.destroy())
    })
    const err = await social.me({ maxRetries: 1 }).catch((e) => e)
    expect(err).toBeInstanceOf(APIConnectionError)
    expect(api.seen).toHaveLength(2)
  })

  it('stops waiting to retry as soon as the caller aborts', async () => {
    api.on('GET', '/api/v1/me', { status: 503, body: { error: { code: 'busy', message: 'Busy' } }, headers: { 'retry-after': '30' } })
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 100)
    const started = Date.now()
    const err = await social.me({ signal: controller.signal }).catch((e) => e)
    expect(err.name).toBe('AbortError')
    expect(Date.now() - started).toBeLessThan(2000)
    expect(api.seen).toHaveLength(1)
  })

  it('leaves no listeners on a signal shared by many requests', async () => {
    api.on('GET', '/api/v1/settings', { body: { timezone: 'UTC' } })
    const controller = new AbortController()
    for (let i = 0; i < 15; i++) await social.settings.get({ signal: controller.signal })
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  })
})

describe('media.upload', () => {
  it('sends an image as multipart with alt text', async () => {
    api.on('POST', '/api/v1/media', { status: 201, body: { id: 'med_img', mime: 'image/png', size: 4, alt: 'Logo' } })
    const dir = await mkdtemp(join(tmpdir(), 'smcp-'))
    const file = join(dir, 'logo.png')
    await writeFile(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const media = await social.media.upload(file, { alt: 'Logo' })
    expect(media.id).toBe('med_img')
    const s = api.seen[0]
    expect(s.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/)
    const text = s.body.toString('latin1')
    expect(text).toContain('name="file"; filename="logo.png"')
    expect(text).toContain('Content-Type: image/png')
    expect(text).toContain('name="alt"')
    expect(text).toContain('Logo')
  })

  it('sends a video in parts to the upload link without the API key, then completes', async () => {
    const size = 25
    api.on('POST', '/api/v1/uploads', (_, res) =>
      send(res, 201, { id: 'upl_1', mediaId: 'med_vid', size, partSize: 10, parts: 3, uploadUrl: `${api.origin}/u/upl_1`, expiresAt: 'z' }),
    )
    let failedOnce = false
    api.on('PUT', /^\/u\/upl_1\/parts\/\d$/, (s, res) => {
      if (s.path.endsWith('/2') && !failedOnce) {
        failedOnce = true
        return send(res, 503, { error: { code: 'busy', message: 'Busy' } }, { 'retry-after': '0' })
      }
      send(res, 200, { ok: true })
    })
    api.on('POST', '/u/upl_1/complete', { body: { id: 'med_vid', mime: 'video/mp4', size, alt: 'Demo' } })

    const bytes = new Uint8Array(size).map((_, i) => i)
    const media = await social.media.upload(bytes, { filename: 'demo.mp4', alt: 'Demo' })
    expect(media.id).toBe('med_vid')

    expect(api.seen[0].json).toEqual({ size, alt: 'Demo' })
    const parts = api.seen.filter((s) => s.method === 'PUT')
    expect(parts.map((p) => p.path)).toEqual(['/u/upl_1/parts/1', '/u/upl_1/parts/2', '/u/upl_1/parts/2', '/u/upl_1/parts/3'])
    for (const p of parts) {
      expect(p.headers.authorization).toBeUndefined()
      expect(p.headers['content-type']).toBe('application/octet-stream')
    }
    expect([...parts[0].body]).toEqual([...bytes.subarray(0, 10)])
    expect([...parts[3].body]).toEqual([...bytes.subarray(20, 25)])
    const complete = api.seen.at(-1)!
    expect(complete.path).toBe('/u/upl_1/complete')
    expect(complete.headers.authorization).toBeUndefined()
  })

  it('refuses an empty file before sending anything', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'smcp-'))
    const file = join(dir, 'empty.mp4')
    await writeFile(file, Buffer.alloc(0))
    const err = await social.media.upload(file).catch((e) => e)
    expect(err).toBeInstanceOf(SocialMCPError)
    expect(err.message).toContain('empty.mp4 is empty')
    expect(api.seen).toHaveLength(0)
  })

  it('sends a file that is an exact multiple of the part size in whole parts', async () => {
    api.on('POST', '/api/v1/uploads', (s, res) =>
      send(res, 201, { id: 'upl_3', mediaId: 'med_3', size: s.json.size, partSize: 8, parts: 3, uploadUrl: `${api.origin}/u/upl_3`, expiresAt: 'z' }),
    )
    api.on('PUT', /^\/u\/upl_3\/parts\/\d$/, { body: {} })
    api.on('POST', '/u/upl_3/complete', { body: { id: 'med_3', mime: 'video/mp4', size: 24, alt: null } })
    const bytes = new Uint8Array(24).map((_, i) => i)
    await social.media.upload(bytes, { filename: 'clip.mov' })
    const parts = api.seen.filter((s) => s.method === 'PUT')
    expect(parts.map((p) => [...p.body])).toEqual([[...bytes.subarray(0, 8)], [...bytes.subarray(8, 16)], [...bytes.subarray(16, 24)]])
  })

  it('gives a slow upload part longer than the client timeout, unless the upload sets its own', async () => {
    api.on('POST', '/api/v1/uploads', (s, res) =>
      send(res, 201, { id: 'upl_4', mediaId: 'med_4', size: s.json.size, partSize: 8, parts: 1, uploadUrl: `${api.origin}/u/upl_4`, expiresAt: 'z' }),
    )
    api.on('PUT', '/u/upl_4/parts/1', (_, res) => void setTimeout(() => send(res, 200, {}), 400)) // a slow uplink
    api.on('POST', '/u/upl_4/complete', { body: { id: 'med_4', mime: 'video/mp4', size: 8, alt: null } })
    const quick = new SocialMCP({ apiKey: 'smcp_test', baseUrl: api.url, timeout: 150, maxRetries: 0 })
    const bytes = new Uint8Array(8)
    expect((await quick.media.upload(bytes, { filename: 'clip.mp4' })).id).toBe('med_4')

    const err = await quick.media.upload(bytes, { filename: 'clip.mp4', timeout: 150 }).catch((e) => e)
    expect(err).toBeInstanceOf(APITimeoutError)
  })

  it('sends a file with no extension as a video when contentType says so', async () => {
    api.on('POST', '/api/v1/uploads', (s, res) =>
      send(res, 201, { id: 'upl_5', mediaId: 'med_5', size: s.json.size, partSize: 8, parts: 1, uploadUrl: `${api.origin}/u/upl_5`, expiresAt: 'z' }),
    )
    api.on('PUT', '/u/upl_5/parts/1', { body: {} })
    api.on('POST', '/u/upl_5/complete', { body: { id: 'med_5', mime: 'video/mp4', size: 4, alt: null } })
    await social.media.upload(new Uint8Array(4), { filename: 'recording', contentType: 'video/mp4' })
    expect(api.seen.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/v1/uploads', 'PUT /u/upl_5/parts/1', 'POST /u/upl_5/complete'])
  })

  it('sends a generic content type by the file extension: octet-stream .mp4 is a video, octet-stream .png an image', async () => {
    api.on('POST', '/api/v1/uploads', (s, res) =>
      send(res, 201, { id: 'upl_6', mediaId: 'med_6', size: s.json.size, partSize: 8, parts: 1, uploadUrl: `${api.origin}/u/upl_6`, expiresAt: 'z' }),
    )
    api.on('PUT', '/u/upl_6/parts/1', { body: {} })
    api.on('POST', '/u/upl_6/complete', { body: { id: 'med_6', mime: 'video/mp4', size: 4, alt: null } })
    api.on('POST', '/api/v1/media', { status: 201, body: { id: 'med_7', mime: 'image/png', size: 4, alt: null } })

    await social.media.upload(new Blob([new Uint8Array(4)], { type: 'application/octet-stream' }), { filename: 'clip.mp4' })
    await social.media.upload(new Uint8Array(4), { filename: 'clip.MP4', contentType: 'binary/octet-stream' })
    await social.media.upload(new Uint8Array(4), { filename: 'dot.png', contentType: 'application/octet-stream' })
    expect(api.seen.map((s) => `${s.method} ${s.path}`)).toEqual([
      'POST /api/v1/uploads', 'PUT /u/upl_6/parts/1', 'POST /u/upl_6/complete',
      'POST /api/v1/uploads', 'PUT /u/upl_6/parts/1', 'POST /u/upl_6/complete',
      'POST /api/v1/media',
    ])
    expect(api.seen.at(-1)!.body.toString('latin1')).toContain('Content-Type: image/png')
  })

  it('refuses an upload link whose size or parts do not fit the file, before sending any part', async () => {
    const links = [
      { size: 99, partSize: 8, parts: 1 },
      { size: 20, partSize: 8, parts: 2 },
      { size: 20, partSize: 0, parts: 0 },
    ]
    for (const [i, l] of links.entries())
      api.on('POST', '/api/v1/uploads', { status: 201, body: { id: `upl_b${i}`, mediaId: 'm', ...l, uploadUrl: `${api.origin}/u/b${i}`, expiresAt: 'z' } }, 1)
    for (const _ of links) {
      const err = await social.media.upload(new Uint8Array(20), { filename: 'clip.mp4' }).catch((e) => e)
      expect(err).toBeInstanceOf(SocialMCPError)
      expect(err.message).toContain("doesn't fit this file (20 bytes)")
    }
    expect(api.seen.every((s) => s.path === '/api/v1/uploads')).toBe(true)
  })

  it('sends an image over 5 MB through the upload link', async () => {
    api.on('POST', '/api/v1/uploads', (s, res) =>
      send(res, 201, { id: 'upl_2', mediaId: 'med_big', size: s.json.size, partSize: 8 * 1024 * 1024, parts: 1, uploadUrl: `${api.origin}/u/upl_2`, expiresAt: 'z' }),
    )
    api.on('PUT', '/u/upl_2/parts/1', { body: {} })
    api.on('POST', '/u/upl_2/complete', { body: { id: 'med_big', mime: 'image/png', size: 1, alt: null } })
    const big = new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: 'image/png' })
    expect((await social.media.upload(big)).id).toBe('med_big')
    expect(api.seen.filter((s) => s.method === 'PUT')[0].body.length).toBe(5 * 1024 * 1024 + 1)
  })
})
