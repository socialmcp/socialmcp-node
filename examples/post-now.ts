// npx tsx examples/post-now.ts "Shipped dark mode today"
import SocialMCP from '@socialmcp/sdk'

const social = new SocialMCP()
const post = await social.posts.create({ text: process.argv[2] ?? 'Hello from the SocialMCP SDK 👋' })
for (const t of post.targets) console.log(`${t.network} (${t.account}): ${t.status}`)
