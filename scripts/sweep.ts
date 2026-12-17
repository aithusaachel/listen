import { speakProse } from '../src/lib/normalize.ts'
const words = `the this that these those then than there their they them thus though through three thing think thanks thank today tomorrow
what when where which while who whom whose why how here hers his him her she he we you your yours our ours its it is in on at as an am
be by do go if me my no of oh ok or so to up us one two six ten all any are can did does done each even ever few for from get got had has
have just let like made make many may more most much must new not now off old once only other out over own per put said same say see
should since some still such sure take tell than too use very was way well were will with would yet also back because been before
being both but come could down every first good great into know last long look man might never next people right seem small sometimes
time under until upon want week work world year young hey hello Apple Google Python Java Excel Word`.split(/\s+/)
let bad = 0
for (const w of words) {
  const W = w[0].toUpperCase() + w.slice(1)
  for (const t of [`${W} is here.`, `I said ${w} is fine.`, `${W}, then more.`, `It was ${w}.`, `${W} equals that.`, `So ${w} — fine.`]) {
    const out = speakProse(t)
    const want = new RegExp('(^|[^A-Za-z])' + w + '([^A-Za-z]|$)', 'i')
    if (!want.test(out)) { bad++; console.log(JSON.stringify(t).padEnd(34), '→', out) }
  }
}
console.log(bad ? bad + ' changed' : `all ${words.length} words kept in every position`)
