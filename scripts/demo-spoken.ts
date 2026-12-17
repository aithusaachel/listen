import { speakProse } from '../src/lib/normalize.ts'
const lines = ["It's late, and the reading list is still long.", "Chapter 3 starts on p. 214, and it's due Fri 12 Dec at 9:30 am.", "So rest your eyes for a minute.", "I'll read every word, in the right order, at whatever speed you like."]
console.log(JSON.stringify(lines.map(t => [t, speakProse(t)])))
