// npx tsx examples/upload-video.ts ./demo.mp4 "A 30-second demo"
import SocialMCP from '@socialmcp/sdk'

const [file, alt] = process.argv.slice(2)
const social = new SocialMCP()
const video = await social.media.upload(file, { alt })
const post = await social.posts.create({ parts: [{ text: 'New feature, quick demo 👇', mediaIds: [video.id] }], postingTime: 'next' })
console.log(`Scheduled ${post.id} for ${post.scheduledAt}`)
