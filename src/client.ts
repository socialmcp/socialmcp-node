import { APIConnectionError, APIError, APITimeoutError, SocialMCPError } from './errors.js'
import type {
  Account,
  AccountUpdate,
  CreatedPost,
  DateInput,
  DeletedPost,
  Link,
  Me,
  Media,
  Network,
  NetworkInfo,
  OpenPostingTime,
  Post,
  PostCreateParams,
  PostListParams,
  PostPage,
  PostUpdateParams,
  SetPostingTimesParams,
  SetPostingTimesResult,
  Settings,
  SettingsUpdate,
  Upload,
} from './types.js'
import { VERSION } from './version.js'

export const DEFAULT_BASE_URL = 'https://getsocialmcp.com/api/v1'
const KEYS_URL = 'https://getsocialmcp.com/app/settings?section=developers'
const IMAGE_LIMIT = 5 * 1024 * 1024
/** Default timeout for each video part (up to 16 MB) and for completing the upload: slow uplinks need minutes. */
const PART_TIMEOUT = 10 * 60_000

export interface ClientOptions {
  /** Defaults to the SOCIALMCP_API_KEY environment variable. */
  apiKey?: string
  /** Defaults to SOCIALMCP_BASE_URL, then https://getsocialmcp.com/api/v1. */
  baseUrl?: string
  /** Milliseconds before a request is abandoned. Default 60 000. */
  timeout?: number
  /** Retries after a network error, timeout or 5xx. Default 2. */
  maxRetries?: number
  /** A custom fetch (e.g. for a proxy or tests). Defaults to the global fetch. */
  fetch?: typeof fetch
  /** Extra headers sent with every request. They can't replace Authorization, User-Agent or X-SocialMCP-Client. */
  defaultHeaders?: Record<string, string>
  /**
   * For SocialMCP's own tools built on this SDK (the CLI): who is calling, sent as `X-SocialMCP-Client: <name>/<version>`
   * and `User-Agent: socialmcp-<name>/<version>`, so posts are recorded as made there. Defaults to this SDK.
   */
  clientInfo?: { name: string; version: string }
}

export interface RequestOptions {
  timeout?: number
  maxRetries?: number
  signal?: AbortSignal
}

/** Something media.upload can send: a file path (Node, Bun, Deno), bytes, or a Blob/File. */
export type Uploadable = string | Uint8Array | ArrayBuffer | Blob

export interface UploadOptions extends RequestOptions {
  /** What the image or video shows, for people who can't see it. */
  alt?: string
  /** Defaults to the file's name. */
  filename?: string
  /**
   * Defaults from the file name (jpg, png, webp, gif, mp4, m4v, mov), else from a Blob's type. Pass a `video/…`
   * type to send a file with no or another extension as a video.
   */
  contentType?: string
}

interface Req {
  method: string
  path: string
  query?: Record<string, string | number | undefined>
  body?: unknown
  form?: FormData
  /** Full URL with no API key (upload links). */
  url?: string
  raw?: BodyInit
}

const env = (name: string): string | undefined =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name] || undefined

/** A random UUID. Node 18 has no global crypto, so it falls back to node:crypto there. */
async function uuid(): Promise<string> {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  return (await import('node:crypto')).randomUUID()
}

const iso = (d: DateInput | undefined): string | undefined => (d instanceof Date ? d.toISOString() : d)

/**
 * The SocialMCP API client.
 *
 * ```ts
 * const social = new SocialMCP() // reads SOCIALMCP_API_KEY
 * await social.posts.create({ text: 'Shipped dark mode today 🌙', networks: ['x', 'linkedin'] })
 * ```
 */
export class SocialMCP {
  readonly baseUrl: string
  readonly timeout: number
  readonly maxRetries: number
  readonly #apiKey: string
  readonly #fetch: typeof fetch
  readonly #headers: Record<string, string>
  readonly #client: { name: string; version: string }

  readonly networks = new Networks(this)
  readonly settings = new SettingsResource(this)
  readonly accounts = new Accounts(this)
  readonly postingTimes = new PostingTimes(this)
  readonly loginLinks = new LoginLinks(this)
  readonly posts = new Posts(this)
  readonly media = new MediaResource(this)
  readonly uploads = new Uploads(this)

  constructor(options: ClientOptions = {}) {
    const apiKey = options.apiKey ?? env('SOCIALMCP_API_KEY')
    if (!apiKey)
      throw new SocialMCPError(
        `No API key. Pass { apiKey } or set the SOCIALMCP_API_KEY environment variable. Create a key at ${KEYS_URL}`,
      )
    this.#apiKey = apiKey
    this.baseUrl = (options.baseUrl ?? env('SOCIALMCP_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.timeout = options.timeout ?? 60_000
    this.maxRetries = options.maxRetries ?? 2
    const f = options.fetch ?? globalThis.fetch
    if (!f) throw new SocialMCPError('No fetch available. Use Node 18 or newer, or pass { fetch }.')
    this.#fetch = f.bind(globalThis)
    // The SDK's own Authorization, User-Agent and X-SocialMCP-Client always win, whatever their case.
    this.#client = options.clientInfo ?? { name: 'node', version: VERSION }
    this.#headers = Object.fromEntries(
      Object.entries(options.defaultHeaders ?? {}).filter(([k]) => !OWN_HEADERS.has(k.toLowerCase())),
    )
  }

  /** Who you are, your settings, connected accounts, and your plan with what you've used. */
  me(options?: RequestOptions): Promise<Me> {
    return this.request({ method: 'GET', path: '/me' }, options)
  }

  /** @internal */
  async request<T>(req: Req, options: RequestOptions = {}): Promise<T> {
    const maxRetries = options.maxRetries ?? this.maxRetries
    const timeout = options.timeout ?? this.timeout
    let url = req.url ?? this.baseUrl + req.path
    if (req.query) {
      const q = new URLSearchParams()
      for (const [k, v] of Object.entries(req.query)) if (v !== undefined) q.set(k, String(v))
      const s = q.toString()
      if (s) url += `?${s}`
    }
    // Upload links take no key and no extra headers (the link is the permission).
    const headers: Record<string, string> = req.url
      ? { Accept: 'application/json' }
      : {
          Accept: 'application/json',
          ...this.#headers,
          'User-Agent': `socialmcp-${this.#client.name}/${this.#client.version}`,
          'X-SocialMCP-Client': `${this.#client.name}/${this.#client.version}`,
          Authorization: `Bearer ${this.#apiKey}`,
        }
    let body: BodyInit | undefined = req.raw ?? req.form
    if (req.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(req.body)
    }
    if (req.raw) headers['Content-Type'] = 'application/octet-stream'

    for (let attempt = 0; ; attempt++) {
      // One controller per attempt, aborted by the timeout or by the caller's signal. The timeout also
      // covers reading the body, and the listener on the caller's signal is removed afterwards.
      const ctrl = new AbortController()
      let timedOut = false
      const id = setTimeout(() => {
        timedOut = true
        ctrl.abort()
      }, timeout)
      const onAbort = () => ctrl.abort(options.signal?.reason)
      if (options.signal?.aborted) onAbort()
      else options.signal?.addEventListener('abort', onAbort, { once: true })
      let res: Response | undefined
      let text = ''
      let failure: { err: unknown } | undefined
      try {
        res = await this.#fetch(url, { method: req.method, headers, body, signal: ctrl.signal })
        text = res.ok ? await res.text() : await res.text().catch(() => '')
      } catch (err) {
        failure = { err }
      } finally {
        clearTimeout(id)
        options.signal?.removeEventListener('abort', onAbort)
      }
      if (failure || !res) {
        const err = failure?.err
        if (options.signal?.aborted) throw err
        const e = timedOut
          ? new APITimeoutError(`Request timed out after ${timeout} ms.`, err)
          : new APIConnectionError(`Could not reach SocialMCP: ${(err as Error)?.message ?? err}`, err)
        if (attempt < maxRetries) {
          await sleep(backoff(attempt), options.signal)
          continue
        }
        throw e
      }
      if (res.ok) {
        if (!text) return undefined as T
        try {
          return JSON.parse(text) as T
        } catch {
          throw new SocialMCPError(`SocialMCP answered ${res.status} with something that isn't JSON: ${text.slice(0, 200)}`)
        }
      }
      if (attempt < maxRetries && RETRY_STATUSES.has(res.status)) {
        await sleep(retryAfter(res.headers) ?? backoff(attempt), options.signal)
        continue
      }
      throw APIError.from(res.status, text, res.headers)
    }
  }
}

const RETRY_STATUSES = new Set([408, 500, 502, 503, 504])
const OWN_HEADERS = new Set(['authorization', 'user-agent', 'x-socialmcp-client'])

/** The list a response must have. A missing one (a proxy page, an old server) is an error, not an empty list. */
function listOf<T>(body: unknown, key: string): T[] {
  const v = (body as Record<string, unknown> | undefined)?.[key]
  if (!Array.isArray(v)) throw new SocialMCPError(`SocialMCP's answer has no ${key} list.`)
  return v as T[]
}

function backoff(attempt: number): number {
  const base = Math.min(500 * 2 ** attempt, 8000)
  return base * (0.75 + Math.random() * 0.25)
}

function retryAfter(h: Headers): number | undefined {
  const v = h.get('retry-after')
  if (!v) return undefined
  const s = Number(v)
  const ms = Number.isFinite(s) ? s * 1000 : Date.parse(v) - Date.now()
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), 60_000) : undefined
}

/** Wait, or stop early (rejecting with the abort reason) when the caller aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const onAbort = () => {
      clearTimeout(t)
      reject(signal!.reason)
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

class Resource {
  constructor(protected readonly client: SocialMCP) {}
}

class Networks extends Resource {
  /** Networks you can post to, with their character and image limits. */
  async list(options?: RequestOptions): Promise<NetworkInfo[]> {
    return listOf(await this.client.request({ method: 'GET', path: '/networks' }, options), 'networks')
  }
}

class SettingsResource extends Resource {
  /** Your posting settings. */
  get(options?: RequestOptions): Promise<Settings> {
    return this.client.request({ method: 'GET', path: '/settings' }, options)
  }

  /** Change posting settings. Only the fields you pass change. */
  update(patch: SettingsUpdate, options?: RequestOptions): Promise<Settings> {
    return this.client.request({ method: 'PATCH', path: '/settings', body: patch }, options)
  }
}

class Accounts extends Resource {
  /** Your connected social accounts. */
  async list(options?: RequestOptions): Promise<Account[]> {
    return listOf(await this.client.request({ method: 'GET', path: '/accounts' }, options), 'accounts')
  }

  /** Change an account's settings. */
  update(id: string, patch: AccountUpdate, options?: RequestOptions): Promise<Account> {
    return this.client.request({ method: 'PATCH', path: `/accounts/${encodeURIComponent(id)}`, body: patch }, options)
  }

  /** A single-use link (10 minutes) that opens the dashboard to connect an account on this network. */
  connect(network: Network, options?: RequestOptions): Promise<Link> {
    return this.client.request({ method: 'POST', path: '/accounts/connect', body: { network } }, options)
  }
}

class PostingTimes extends Resource {
  /** Set your posting slots on some accounts (all connected accounts when none are given). An empty list turns them off. */
  set(params: SetPostingTimesParams, options?: RequestOptions): Promise<SetPostingTimesResult> {
    return this.client.request({ method: 'PUT', path: '/posting-times', body: params }, options)
  }

  /** Upcoming posting slots with no post yet, each with the accounts it is open on. Up to about two months at a time. */
  async open(params: { from: DateInput; to: DateInput }, options?: RequestOptions): Promise<OpenPostingTime[]> {
    const r = await this.client.request(
      { method: 'GET', path: '/posting-times/open', query: { from: iso(params.from), to: iso(params.to) } },
      options,
    )
    return listOf(r, 'open')
  }

  /** The next open slot of each account, as posts.create({ postingTime: 'next' }) would use them. Nothing is saved. */
  async next(params: { accounts: string[]; units?: number }, options?: RequestOptions): Promise<OpenPostingTime[]> {
    const r = await this.client.request(
      { method: 'GET', path: '/posting-times/next', query: { accounts: params.accounts.join(','), units: params.units } },
      options,
    )
    return listOf(r, 'next')
  }
}

class LoginLinks extends Resource {
  /** A single-use link (10 minutes) that opens the dashboard already signed in. path: /app, /app?post={id} or /app/settings. */
  create(params: { path?: string } = {}, options?: RequestOptions): Promise<Link> {
    return this.client.request({ method: 'POST', path: '/login-links', body: params }, options)
  }
}

class Posts extends Resource {
  /**
   * Post now, schedule, or put the post in your next posting slot. Length and limits are checked for every
   * network before it's accepted. Safe to retry: an idempotency key is generated when you don't pass one.
   */
  async create(params: PostCreateParams, options?: RequestOptions): Promise<CreatedPost> {
    const body = {
      ...params,
      scheduledAt: iso(params.scheduledAt),
      postingTime: iso(params.postingTime),
      idempotencyKey: params.idempotencyKey ?? (await uuid()),
    }
    return this.client.request({ method: 'POST', path: '/posts', body }, options)
  }

  /**
   * One page of posts. Newest first; with `from` (a calendar range), earliest first; with `updatedSince`, the
   * least recently changed first.
   */
  async list(params: PostListParams = {}, options?: RequestOptions): Promise<PostPage> {
    const page = await this.client.request<PostPage>(
      {
        method: 'GET',
        path: '/posts',
        query: {
          from: iso(params.from),
          to: iso(params.to),
          updatedSince: iso(params.updatedSince),
          status: Array.isArray(params.status) ? params.status.join(',') : params.status,
          limit: params.limit,
          cursor: params.cursor,
        },
      },
      options,
    )
    listOf(page, 'posts')
    return page
  }

  /**
   * Every post matching `params`, fetching pages as you go.
   *
   * ```ts
   * for await (const post of social.posts.listAll({ status: 'failed' })) console.log(post.id)
   * ```
   */
  async *listAll(params: Omit<PostListParams, 'cursor'> = {}, options?: RequestOptions): AsyncGenerator<Post> {
    let cursor: string | undefined
    do {
      const page = await this.list({ ...params, cursor }, options)
      yield* page.posts
      cursor = page.nextCursor ?? undefined
    } while (cursor)
  }

  /** A post and its result on each network. */
  get(id: string, options?: RequestOptions): Promise<Post> {
    return this.client.request({ method: 'GET', path: `/posts/${encodeURIComponent(id)}` }, options)
  }

  /** Edit or reschedule a post that hasn't gone out. */
  update(id: string, patch: PostUpdateParams, options?: RequestOptions): Promise<Post> {
    const body = { ...patch, scheduledAt: iso(patch.scheduledAt), postingTime: iso(patch.postingTime) }
    return this.client.request({ method: 'PATCH', path: `/posts/${encodeURIComponent(id)}`, body }, options)
  }

  /** Remove a post from your calendar. With fromNetworks, also delete what already went out. */
  delete(id: string, params: { fromNetworks?: boolean } = {}, options?: RequestOptions): Promise<DeletedPost> {
    return this.client.request(
      {
        method: 'DELETE',
        path: `/posts/${encodeURIComponent(id)}`,
        query: { fromNetworks: params.fromNetworks === undefined ? undefined : String(params.fromNetworks) },
      },
      options,
    )
  }

  /** Cancel what hasn't gone out yet. */
  cancel(id: string, options?: RequestOptions): Promise<Post> {
    return this.client.request({ method: 'POST', path: `/posts/${encodeURIComponent(id)}/cancel` }, options)
  }

  /** Post failed or missed networks now. */
  retry(id: string, options?: RequestOptions): Promise<Post> {
    return this.client.request({ method: 'POST', path: `/posts/${encodeURIComponent(id)}/retry` }, options)
  }
}

class Uploads extends Resource {
  /** Start a video upload. Most people want media.upload(), which does the whole thing. */
  create(params: { size: number; alt?: string }, options?: RequestOptions): Promise<Upload> {
    return this.client.request({ method: 'POST', path: '/uploads', body: params }, options)
  }
}

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
}

interface Source {
  size: number
  name: string
  type: string
  read(start: number, end: number): Promise<Uint8Array | Blob>
  close(): Promise<void>
}

/** A content type that says nothing about the file: fall back to its extension. */
const GENERIC_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream'])
const specific = (type: string | undefined): string | undefined =>
  type && !GENERIC_TYPES.has(type.split(';')[0].trim().toLowerCase()) ? type : undefined

async function openSource(file: Uploadable, opts: UploadOptions): Promise<Source> {
  const typeOf = (name: string, own?: string) =>
    specific(opts.contentType) ?? specific(own) ?? TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? ''
  if (typeof file === 'string') {
    const fs = await import('node:fs/promises')
    const handle = await fs.open(file, 'r')
    let size: number
    try {
      ;({ size } = await handle.stat())
    } catch (e) {
      await handle.close()
      throw e
    }
    const name = opts.filename ?? file.split(/[\\/]/).pop() ?? 'file'
    return {
      size,
      name,
      type: typeOf(name),
      async read(start, end) {
        const buf = new Uint8Array(end - start)
        let off = 0
        while (off < buf.length) {
          const { bytesRead } = await handle.read(buf, off, buf.length - off, start + off)
          if (!bytesRead) break
          off += bytesRead
        }
        return buf.subarray(0, off)
      },
      close: () => handle.close(),
    }
  }
  if (typeof Blob !== 'undefined' && file instanceof Blob) {
    const name = opts.filename ?? (file as File).name ?? 'file'
    return { size: file.size, name, type: typeOf(name, file.type), read: async (s, e) => file.slice(s, e), close: async () => {} }
  }
  const bytes = file instanceof ArrayBuffer ? new Uint8Array(file) : (file as Uint8Array)
  const name = opts.filename ?? 'file'
  return { size: bytes.byteLength, name, type: typeOf(name), read: async (s, e) => bytes.subarray(s, e), close: async () => {} }
}

/** The upload link must be for this file: its parts have to cover it exactly, or the video would be cut or padded. */
function checkUpload(up: Upload, size: number): void {
  const ok =
    up.size === size &&
    Number.isInteger(up.partSize) && up.partSize > 0 &&
    Number.isInteger(up.parts) && up.parts === Math.ceil(size / up.partSize)
  if (!ok)
    throw new SocialMCPError(
      `The upload link doesn't fit this file (${size} bytes): it is for ${up.size} bytes in ${up.parts} parts of ${up.partSize}. Nothing was sent.`,
    )
}

class MediaResource extends Resource {
  /** Add an image or video from a public https link (Dropbox and Google Drive share links work too). */
  create(params: { url: string; alt?: string }, options?: RequestOptions): Promise<Media> {
    return this.client.request({ method: 'POST', path: '/media', body: params }, options)
  }

  /**
   * Upload an image (JPG, PNG, WebP, GIF up to 5 MB) or a video (MP4 or MOV up to 1 GB) and get its media id
   * for posts.create. Videos are sent in parts straight from disk, so large files never sit in memory.
   *
   * ```ts
   * const video = await social.media.upload('./demo.mp4', { alt: 'A 30-second demo of dark mode' })
   * await social.posts.create({ parts: [{ text: 'Dark mode is here', mediaIds: [video.id] }] })
   * ```
   */
  async upload(file: Uploadable, opts: UploadOptions = {}): Promise<Media> {
    const src = await openSource(file, opts)
    try {
      if (!src.size) throw new SocialMCPError(`${src.name} is empty (0 bytes): there is nothing to upload.`)
      if (!src.type.startsWith('video/') && src.size <= IMAGE_LIMIT) {
        const form = new FormData()
        const part = await src.read(0, src.size)
        form.set('file', part instanceof Blob ? part : new Blob([part as Uint8Array<ArrayBuffer>], { type: src.type }), src.name)
        if (opts.alt !== undefined) form.set('alt', opts.alt)
        return await this.client.request<Media>({ method: 'POST', path: '/media', form }, opts)
      }
      const up = await this.client.uploads.create({ size: src.size, alt: opts.alt }, opts)
      checkUpload(up, src.size)
      // Sending a part takes as long as the connection needs: unless you set a timeout for this upload,
      // each part (and complete, which puts the video together) gets 10 minutes, or the client's timeout if longer.
      const partOpts = { ...opts, timeout: opts.timeout ?? Math.max(this.client.timeout, PART_TIMEOUT) }
      for (let n = 1; n <= up.parts; n++) {
        const start = (n - 1) * up.partSize
        const chunk = await src.read(start, Math.min(start + up.partSize, src.size))
        await this.client.request({ method: 'PUT', path: '', url: `${up.uploadUrl}/parts/${n}`, raw: chunk as BodyInit }, partOpts)
      }
      return await this.client.request<Media>({ method: 'POST', path: '', url: `${up.uploadUrl}/complete` }, partOpts)
    } finally {
      await src.close()
    }
  }
}
