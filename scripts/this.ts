import { speakProse } from '../src/lib/normalize.ts'
const cases = ['This is Listen.', 'This one is long.', 'This — a test.', 'Thesis is done.', 'Then is the time.', 'Ohm is a unit.',
  'x is 5.', 'If L = 2^k, then L is a power of two.', 'For any two pixels, D8 ≤ De ≤ D4.', 'Hi is short for hello.', 'An is an article.', 'Th is odd.']
for (const t of cases) console.log(JSON.stringify(t).padEnd(48), '→', speakProse(t))
