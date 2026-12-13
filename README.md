# SocialMCP Node.js SDK

[![npm](https://img.shields.io/npm/v/@socialmcp/sdk.svg)](https://www.npmjs.com/package/@socialmcp/sdk)
[![CI](https://github.com/socialmcp/socialmcp-node/actions/workflows/ci.yml/badge.svg)](https://github.com/socialmcp/socialmcp-node/actions/workflows/ci.yml)

Post and schedule to X (Twitter), LinkedIn and more from your code. Write the post once; [SocialMCP](https://getsocialmcp.com) checks it fits every network, threads it where it can, and puts it on your calendar, where you can see and edit it before it goes out.

- Fully typed, zero dependencies, ESM and CommonJS
- Works in Node 18+, Bun, Deno and Cloudflare Workers
- Safe retries: a post is never sent twice
- Large videos upload straight from disk

## Install

```bash
npm install @socialmcp/sdk
```

## Get an API key

Sign up at [getsocialmcp.com](https://getsocialmcp.com) (start free, no card needed), connect your accounts, then create a key under [Settings → Developers](https://getsocialmcp.com/app/settings?section=developers).

```bash
export SOCIALMCP_API_KEY=smcp_...
```

## Post now

```ts
import SocialMCP from '@socialmcp/sdk'

const social = new SocialMCP() // reads SOCIALMCP_API_KEY

const post = await social.posts.create({
  text: 'Shipped dark mode today 🌙',
  networks: ['x', 'linkedin'],
})

console.log(post.targets.map((t) => `${t.network}: ${t.status}`))
```

## Examples

### A thread

On X, Bluesky and Threads each part is its own post in a chain. On LinkedIn the parts are joined into one post (you can change that in Settings).

```ts
await social.posts.create({
  parts: [
    { text: 'We rebuilt our editor from scratch. Here is what we learned 🧵' },
    { text: '1. Start with the undo stack, not the toolbar.' },
    { text: '2. Measure typing latency on the slowest laptop you can find.' },
  ],
})
```

### Schedule it

```ts
await social.posts.create({
  text: 'Our Black Friday sale starts now',
  scheduledAt: new Date('2027-11-26T09:00:00Z'),
})
```

### Put it in your next posting slot

Set the times you like to post once, and new posts fill the next free slot, like a queue.

```ts
await social.postingTimes.set({
  times: [{ time: '09:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] }],
})

const post = await social.posts.create({ text: 'Tip of the day: …', postingTime: 'next' })
console.log(post.scheduledAt)
```

### Images and videos

```ts
const image = await social.media.upload('./screenshot.png', { alt: 'The new dashboard in dark mode' })
const video = await social.media.upload('./demo.mp4', { alt: 'A 30-second tour' }) // up to 1 GB

await social.posts.create({
  parts: [{ text: 'Dark mode is here', mediaIds: [image.id] }],
})

// Or from a link (Dropbox and Google Drive share links work too):
const fromLink = await social.media.create({ url: 'https://example.com/launch.mp4' })
```

`media.upload` takes a file path, a `Buffer`/`Uint8Array`, or a `Blob`/`File`. Videos go up in parts of up to 16 MB; each part gets 10 minutes (or your client's `timeout`, if longer), so a slow connection still gets there. Pass `timeout` to `media.upload` to set your own. A file with no video extension goes up as a video when you pass `contentType: 'video/mp4'`.

### An X Article

A long-form post with a title, written in Markdown: headings, bold, lists, quotes, code blocks, tables and images. Articles go to X only, on accounts with X Premium.

```ts
const cover = await social.media.upload('./cover.png')

await social.posts.create({
  article: { title: 'How we cut our build time in half', cover: cover.id }, // cover is optional
  text: '## The problem\n\nOur CI took **22 minutes**.\n\n- Cache the dependencies\n- Split the test suite',
  networks: ['x'],
})
```

To put an uploaded image in the body, give it a line of its own: `![What it shows](${image.id} "Caption")`. `accounts.list()` says which X accounts can publish Articles (`account.x.allowsArticles`).

### A different version for each network

```ts
await social.posts.create({
  text: 'v2.0 is out: faster sync, offline mode and a new API.',
  overrides: {
    linkedin: [{ text: 'Today we released v2.0. Three things our customers asked for most: …' }],
  },
})
```

### List posts

```ts
// One page
const { posts, nextCursor } = await social.posts.list({ status: 'scheduled', limit: 50 })

// Every page, fetched as you go
for await (const post of social.posts.listAll({ status: ['failed', 'missed'] })) {
  await social.posts.retry(post.id)
}

// Catch every post that published or failed since you last checked: the least recently changed come first,
// so keep the updatedAt of the last one and pass it next time.
let lastChecked = new Date(Date.now() - 3600e3)
for await (const post of social.posts.listAll({ updatedSince: lastChecked, status: ['published', 'partial', 'failed'] })) {
  console.log(post.status, post.id, post.targets.map((t) => t.url))
  lastChecked = new Date(post.updatedAt)
}
```

### Edit, cancel, delete

```ts
await social.posts.update(post.id, { text: 'Fixed a typo', scheduledAt: '2027-01-15T10:00:00Z' })
await social.posts.cancel(post.id)
await social.posts.delete(post.id, { fromNetworks: true }) // also removes it from X, LinkedIn…
```

### Accounts, networks and settings

```ts
const accounts = await social.accounts.list()
const networks = await social.networks.list() // character limits, threads, images per post
const me = await social.me() // you, your plan and what you've used this month
await social.settings.update({ timezone: 'Europe/Berlin' })

// A link that opens the dashboard to connect another account
const { url } = await social.accounts.connect('linkedin')
```

## Errors

Every error is a `SocialMCPError`. When the API says no, you get an `APIError` with a stable `code` to branch on:

```ts
import SocialMCP, { APIError, RateLimitError } from '@socialmcp/sdk'

try {
  await social.posts.create({ text: longText, networks: ['x'] })
} catch (err) {
  if (err instanceof RateLimitError) {
    // A posting limit: the daily limit, or another post on that account too close in time
  } else if (err instanceof APIError && err.code === 'too_long') {
    console.log(err.message, err.details) // "Part 1 is 312 characters on X; the limit is 280. …" { network: 'x', part: 1, length: 312, limit: 280 }
  } else {
    throw err
  }
}
```

| Status | Class |
|---|---|
| 400 | `BadRequestError` |
| 401 | `AuthenticationError` |
| 403 | `PermissionDeniedError` |
| 404 | `NotFoundError` |
| 409 | `ConflictError` |
| 410 | `GoneError` |
| 413 | `PayloadTooLargeError` |
| 415 | `UnsupportedMediaTypeError` |
| 422 | `UnprocessableEntityError` |
| 429 | `RateLimitError` |
| 5xx | `InternalServerError` |
| no answer | `APIConnectionError`, `APITimeoutError` |

## Retries

Network errors, timeouts and 5xx answers are retried twice with backoff. `posts.create` sends an idempotency key, so a retry never posts twice; pass your own `idempotencyKey` to make your own retries safe too. Posting limits (429) are not retried.

## Configuration

```ts
const social = new SocialMCP({
  apiKey: 'smcp_...', // default: SOCIALMCP_API_KEY
  baseUrl: 'https://getsocialmcp.com/api/v1', // default: SOCIALMCP_BASE_URL, then this
  timeout: 60_000, // ms
  maxRetries: 2,
})

// Per request
const controller = new AbortController()
await social.posts.list({}, { timeout: 5_000, maxRetries: 0, signal: controller.signal })
```

## Common questions

**Do I need my own X or LinkedIn developer app?**
No. You connect your accounts in [SocialMCP](https://getsocialmcp.com) once, with each network's normal sign-in, and the SDK posts to all of them with one SocialMCP API key. No developer accounts, app reviews or tokens to refresh.

**Which networks can I post to?**
X (Twitter), LinkedIn and Bluesky today, with more on the way. The API's networks list gives each one's character limit, thread support and images per post.

**What if a post is too long for one network?**
SocialMCP checks every part against each network's limits before it accepts the post, and the error says which network and part, and by how much. A post written in parts goes out as a thread where the network has threads, and as one post where it doesn't.

**Can I see or change a post before it goes out?**
Yes. Scheduled posts appear on your SocialMCP calendar, where you can edit, reschedule or cancel them, and the SDK can do the same from your code.

**Is it free?**
You can start free, no card needed. Paid plans are on the [pricing page](https://getsocialmcp.com/pricing).

**Can an AI agent post for me instead?**
Yes. Claude, ChatGPT, Cursor and other agents connect to the same account through the [SocialMCP MCP server](https://getsocialmcp.com/docs/mcp), so posts from your agent and from your code land on one calendar.

## Also available

[Python](https://github.com/socialmcp/socialmcp-python) · [Go](https://github.com/socialmcp/socialmcp-go) · [PHP](https://github.com/socialmcp/socialmcp-php) · [Ruby](https://github.com/socialmcp/socialmcp-ruby) · [Java](https://github.com/socialmcp/socialmcp-java) · [.NET](https://github.com/socialmcp/socialmcp-dotnet) · [Rust](https://github.com/socialmcp/socialmcp-rust) · [CLI](https://github.com/socialmcp/socialmcp-cli) · [n8n](https://github.com/socialmcp/n8n-nodes-socialmcp) · [Make](https://github.com/socialmcp/socialmcp-make) · [MCP server for AI agents](https://getsocialmcp.com/docs/mcp)

## Links

- [SocialMCP website](https://getsocialmcp.com)
- [API reference](https://getsocialmcp.com/docs/api)
- [Changelog](CHANGELOG.md)

## License

MIT
