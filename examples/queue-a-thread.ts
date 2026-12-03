// Put a thread in your next open posting slot.
import SocialMCP from '@socialmcp/sdk'

const social = new SocialMCP()
const post = await social.posts.create({
  parts: [
    { text: 'Three things we learned shipping our first 100 releases 🧵' },
    { text: '1. Small releases are easier to roll back.' },
    { text: '2. Changelogs are marketing. Write them for people.' },
    { text: '3. Post about every release. Nobody sees the ones you don’t.' },
  ],
  postingTime: 'next',
})
console.log(`Queued for ${post.scheduledAt}`)
