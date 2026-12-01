/** Types for the SocialMCP REST API (https://getsocialmcp.com/docs/api). */

export type Network = 'x' | 'linkedin' | 'bluesky' | 'facebook' | 'instagram' | 'threads' | 'tiktok'

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

/** A date as an ISO 8601 string, or a Date. */
export type DateInput = string | Date

export interface NetworkInfo {
  id: Network
  name: string
  /** Characters per post (per part in a thread). */
  characterLimit: number
  /** Takes threads: several parts posted as a chain. */
  threads: boolean
  /** Images per post (per part in a thread). */
  maxImages: number
}

export interface Settings {
  /** e.g. Europe/London */
  timezone: string
  locale: string
  /** How late a delayed post may still go out. `ask` never posts late. */
  latePolicy: '30m' | '2h' | '6h' | 'always' | 'ask'
  /** LinkedIn has no threads: combine the parts into one post, or post the first part only. */
  linkedinThreads: 'combine' | 'first'
  /** Where posts go when no network is named; null = every connected account. */
  defaultNetworks: Network[] | null
  /** ask_first: posts made by agents wait for approval in the dashboard. */
  approvalMode: 'auto' | 'ask_first'
}

export type SettingsUpdate = Partial<Settings>

/** A posting slot: a time of day (24-hour, in your timezone) on some days of the week. */
export interface PostingTime {
  /** e.g. 09:00 */
  time: string
  days: Weekday[]
}

export interface Account {
  id: string
  network: Network
  username: string | null
  displayName: string | null
  avatarUrl: string | null
  status: 'active' | 'expiring' | 'expired' | 'revoked' | 'error' | 'disconnected'
  tokenExpiresAt: string | null
  connectedAt: string
  x: { subscription: string | null; longPosts: 'auto' | 'on' | 'off'; allowsLongPosts: boolean | null } | null
  /** When you usually post here. null: not set up yet; empty: none. */
  postingTimes: PostingTime[] | null
}

export interface AccountUpdate {
  /** Allow posts over 280 characters on X. auto follows the X subscription detected when you connected. */
  xLongPosts?: 'auto' | 'on' | 'off'
}

export interface Link {
  url: string
  expiresAt: string
}

export interface OpenPostingTime {
  /** The posting slot (ISO 8601). */
  at: string
  accountIds: string[]
}

export interface Part {
  text: string
  /** Ids from media.create / media.upload: images, or one video. */
  mediaIds?: string[]
}

export interface TikTokOptions {
  privacy: 'PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'FOLLOWER_OF_CREATOR' | 'SELF_ONLY'
  allowComment: boolean
  allowDuet: boolean
  allowStitch: boolean
  ownBrand: boolean
  brandedContent: boolean
  aiGenerated: boolean
  consent: true
}

/** A network's own version of the post. LinkedIn takes a single part. */
export type Overrides = Partial<Record<Exclude<Network, 'bluesky'>, Part[]>>

export type PostStatus = 'scheduled' | 'publishing' | 'published' | 'partial' | 'failed' | 'missed' | 'canceled'

export interface Target {
  id: string
  accountId: string
  network: Network
  account: string | null
  status: 'pending' | 'publishing' | 'published' | 'failed' | 'missed' | 'canceled'
  parts: Part[]
  tiktok?: TikTokOptions
  /** Link to the live post (the first post of a thread). */
  url: string | null
  partsPublished: number
  error: { code: string; message: string | null } | null
  attempts: number
  nextAttemptAt: string | null
  publishedAt: string | null
}

export interface Post {
  id: string
  status: PostStatus
  kind: 'post' | 'thread'
  parts: Part[]
  scheduledAt: string
  /** The posting slot this post was put in. null when the post has a time of its own. */
  slotAt: string | null
  /** Set when this post was split off another one because its accounts' posting slots differ. */
  splitFrom: string | null
  publishedAt: string | null
  createdVia: 'mcp' | 'api' | 'cli' | 'dashboard'
  createdByAgent: string | null
  needsApproval: boolean
  /** Each network's result. */
  targets: Target[]
}

export interface CreatedPost extends Post {
  /** With postingTime "next": posts split off for accounts whose next slots differ. */
  alsoCreated?: Post[]
}

export interface PostCreateParams {
  /** Shorthand for a single-part post. */
  text?: string
  /** One item per post in a thread, on networks that take threads. */
  parts?: Part[]
  /** Defaults to your default networks (Settings). */
  networks?: Network[]
  /** Specific account ids, instead of networks. */
  accounts?: string[]
  /** When to post. Omit to post now. */
  scheduledAt?: DateInput
  /** "next" for each account's next open posting slot, or one open slot from postingTimes.open(). */
  postingTime?: 'next' | DateInput
  overrides?: Overrides
  /** Sending the same key again returns the first post instead of posting twice. Generated for you when omitted. */
  idempotencyKey?: string
  /** TikTok options, by account id. */
  tiktok?: Record<string, TikTokOptions>
}

export interface PostUpdateParams {
  text?: string
  parts?: Part[]
  scheduledAt?: DateInput
  /** "next" for the next slot open on all its accounts, or one open slot. */
  postingTime?: 'next' | DateInput
  overrides?: Overrides
  tiktok?: Record<string, TikTokOptions>
}

export interface PostListParams {
  /** With from (a calendar range), earliest first; otherwise newest first. */
  from?: DateInput
  to?: DateInput
  status?: PostStatus | PostStatus[]
  /** 1–500 */
  limit?: number
  cursor?: string
}

export interface PostPage {
  posts: Post[]
  nextCursor: string | null
}

export interface LiveCopy {
  network: Network
  accountId: string
  url: string | null
}

export interface DeletedPost {
  deleted: true
  deletedFrom: LiveCopy[]
  stillLive: LiveCopy[]
}

export interface Media {
  id: string
  mime: string
  size: number
  alt: string | null
  /** Videos only, like the fields after it. */
  durationSeconds?: number
  width?: number | null
  height?: number | null
  frameRate?: number | null
  videoCodec?: string | null
  audioCodec?: string | null
}

export interface Upload {
  id: string
  /** The id the video will have once the upload is complete. */
  mediaId: string
  size: number
  partSize: number
  parts: number
  uploadUrl: string
  expiresAt: string
}

export interface Plan {
  plan: { id: string; name: string }
  limits: Record<string, unknown>
  day: string
  month: string
  used: Record<string, unknown>
  [key: string]: unknown
}

export interface Me {
  user: { id: string; name: string; email: string; plan: string; role: 'user' | 'admin'; paused: boolean }
  session: { limited: boolean }
  settings: Settings
  accounts: Account[]
  /** Networks you can connect and post to now. */
  connectableNetworks: Network[]
  plan: Plan
  billing: Record<string, unknown>
}

export interface SetPostingTimesParams {
  times: PostingTime[]
  /** Account ids. Default: every connected account. */
  accounts?: string[]
}

export interface SetPostingTimesResult {
  accounts: Account[]
  /** Upcoming posts moved to another slot. */
  moved: number
  /** Posts left with no slot that keep their time. */
  kept: number
}
