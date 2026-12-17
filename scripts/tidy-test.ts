// @ts-nocheck
// The tidy-up route: sends the right instructions, falls to the next model when one is busy, and never errors on empty input.
let fails = 0
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m) } else console.log('ok  ', m) }
process.env.GROQ_API_KEY = 'g'
const { POST } = await import('../api/tidy.ts')
let sent = [], busy = new Set()
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'openai/gpt-oss-120b' }, { id: 'llama-3.3-70b-versatile' }] })
  const b = JSON.parse(init.body); sent.push(b)
  if (busy.has(b.model)) return new Response('{}', { status: 429 })
  return Response.json({ choices: [{ message: { content: 'Hi, I will be there at 3pm.' } }] })
}
const ask = async body => { sent = []; const r = await POST(new Request('http://x/api/tidy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })); return { status: r.status, ...(await r.json()) } }
let r = await ask({ text: 'um hi uh I will be there at three pm', mode: 'tidy' })
ok(r.text === 'Hi, I will be there at 3pm.' && sent[0].model === 'openai/gpt-oss-120b', 'best model first: ' + JSON.stringify(r))
ok(sent[0].messages[0].content.includes('Remove fillers') && sent[0].messages[1].content.includes('<said>'), 'the cleaning rules and the words are sent')
busy.add('openai/gpt-oss-120b')
r = await ask({ text: 'hello', mode: 'warmer' })
ok(r.model === 'llama-3.3-70b-versatile' && sent[1].messages[0].content.includes('warmer'), 'busy model: the next one takes it, with the tone asked for: ' + JSON.stringify(r))
r = await ask({ text: 'yes see you then', mode: 'shorter', replyTo: 'Are you coming at 3?' })
ok(sent.at(-1).messages[1].content.includes('<replying_to>') && sent.at(-1).messages[0].content.includes('replying to'), 'the message being answered is included')
r = await ask({ text: '   ', mode: 'tidy' })
ok(r.status === 200 && r.text === '' && sent.length === 0, 'nothing said: nothing sent, no error')
const { polish } = await import('../api/tidy.ts')
ok(polish("hey I'll be there by seven") === "Hey I'll be there by seven", 'first letter capitalised')
ok(polish('meet at 3:30 at the library  \nbring your notes okay') === 'Meet at 3:30 at the library\nBring your notes okay', 'each line capitalised, no stray spaces')
ok(polish('Sure. see you at e.g. noon? yes') === 'Sure. See you at e.g. noon? Yes', 'each sentence capitalised')
console.log(fails ? fails + ' failed' : 'all passed'); process.exit(fails ? 1 : 0)
