import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { NotFoundError, SocialMCP } from '../src/index.js'

/**
 * Runs against a real SocialMCP API when SOCIALMCP_TEST_API_KEY is set (and SOCIALMCP_TEST_BASE_URL,
 * e.g. http://localhost:8787/api/v1). Schedules a post 30 days out and removes it: nothing goes live.
 */
const key = process.env.SOCIALMCP_TEST_API_KEY

describe.skipIf(!key)('live API', () => {
  const social = new SocialMCP({ apiKey: key ?? 'unused', baseUrl: process.env.SOCIALMCP_TEST_BASE_URL })

  it('schedules, finds, edits, cancels and deletes a post', async () => {
    const me = await social.me()
    expect(me.user.id).toBeTruthy()
    expect(me.plan.linkCredits.balance).toBeTypeOf('number')
    expect(me.billing.subscribed).toBeTypeOf('boolean')
    expect((await social.networks.list()).length).toBeGreaterThan(0)
    const [account] = await social.accounts.list()
    expect(account, 'the test user needs a connected account').toBeTruthy()

    // Clear what an earlier, interrupted run left behind.
    for await (const p of social.posts.listAll({ status: 'scheduled' }))
      if (p.parts[0]?.text.startsWith('SDK live test')) await social.posts.delete(p.id)

    const when = new Date(Date.now() + 30 * 864e5)
    when.setUTCSeconds(0, 0)
    const created = await social.posts.create({ text: 'SDK live test (never published)', accounts: [account.id], scheduledAt: when })
    expect(created.status).toBe('scheduled')
    expect(created.createdVia).toBe('api')
    expect(new Date(created.scheduledAt).getTime()).toBe(when.getTime())

    // The same idempotency key returns the same post (an hour later: posts on one account need space between them).
    const later = new Date(when.getTime() + 3600e3)
    const again = await social.posts.create({ text: 'SDK live test 2', accounts: [account.id], scheduledAt: later, idempotencyKey: `live-${created.id}` })
    const repeat = await social.posts.create({ text: 'SDK live test 2', accounts: [account.id], scheduledAt: later, idempotencyKey: `live-${created.id}` })
    expect(repeat.id).toBe(again.id)

    try {
      // Just before the change; a second back covers a server clock a little behind ours.
      const beforeEdit = new Date(Date.now() - 1000)
      const edited = await social.posts.update(created.id, { text: 'SDK live test, edited' })
      expect(edited.parts[0].text).toBe('SDK live test, edited')
      expect(new Date(edited.updatedAt).getTime()).toBeGreaterThanOrEqual(beforeEdit.getTime())

      // updatedSince finds the edited post, the least recently changed first.
      const changed: { id: string; updatedAt: string }[] = []
      for await (const p of social.posts.listAll({ updatedSince: beforeEdit, limit: 2 })) changed.push(p)
      expect(changed.map((p) => p.id)).toContain(created.id)
      expect(changed.every((p) => p.updatedAt >= beforeEdit.toISOString())).toBe(true)
      const times = changed.map((p) => p.updatedAt)
      expect(times).toEqual([...times].sort())

      const found: string[] = []
      for await (const p of social.posts.listAll({ from: new Date(when.getTime() - 864e5), to: new Date(when.getTime() + 864e5) })) found.push(p.id)
      expect(found).toContain(created.id)

      expect((await social.posts.cancel(created.id)).status).toBe('canceled')
    } finally {
      for (const id of [created.id, again.id]) await social.posts.delete(id)
    }
    await expect(social.posts.get(created.id)).rejects.toBeInstanceOf(NotFoundError)
  })
})

describe.skipIf(!key)('live API: media', () => {
  const social = new SocialMCP({ apiKey: key ?? 'unused', baseUrl: process.env.SOCIALMCP_TEST_BASE_URL })
  // A 1×1 PNG.
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

  it('uploads an image, directly and through an upload link', async () => {
    const direct = await social.media.upload(png, { filename: 'dot.png', alt: 'A dot' })
    expect(direct).toMatchObject({ mime: 'image/png', alt: 'A dot' })
    const up = await social.uploads.create({ size: png.length })
    expect(up.parts).toBe(1)
  })

  it('uploads a real video in parts from disk', async () => {
    const video = await social.media.upload(fileURLToPath(new URL('./fixtures/clip.mp4', import.meta.url)), { alt: 'A one-second test clip' })
    expect(video).toMatchObject({ mime: 'video/mp4', alt: 'A one-second test clip' })
    expect(video.durationSeconds).toBeGreaterThan(0)
  })
})
