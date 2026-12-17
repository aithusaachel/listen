// A mixed test: news, email, fiction, notes and a web page. Prints what will be said next to the original.
import { cleanText, parseBlocks, toSentences } from '../src/lib/structure.ts'
const samples: Record<string, string> = {
  news: `Inflation eased to 3.2% in March, the lowest since 2021, according to figures released on Tuesday by the
statistics office. Prices rose 0.4% month on month. Analysts at J.P. Morgan had expected 3.5%.
The central bank's governor, Dr. Ama Mensah, said rates would stay at 27% "for now".
"We are not out of the woods," she told reporters at 10:30 a.m. in Accra.`,
  email: `Hi Sam,

Thanks for sending the draft — I've read it twice. A few notes:

- The intro is great, but cut the 2nd paragraph.
- Can we move the call to Thu 14 Nov at 3:15 pm?
- The budget line ($12,450) looks off vs. last year's.

Let me know ASAP. OK?

Best,
Jo`,
  novel: `It was past midnight when Mrs. Okafor finally heard the gate. She did not move. Outside, the rain
had thinned to a mist, and the street lamp on the corner — the only one still working — threw a yel-
low circle onto the wet road.

"You're late," she said, without turning round.

He set his bag down. "I know." A pause. "I'm sorry."`,
  notes: `CHAPTER 3: SAMPLING AND QUANTISATION

The number of grey levels is L = 2^k, so an 8-bit image has 256 levels.
A 512 × 512 image therefore needs 512 × 512 × 8 = 2,097,152 bits (about 256 KiB).

Key points
1. Sampling decides the spatial resolution (e.g. 1920x1080).
2. Quantisation decides the number of intensity levels.
3. For distances, D8 ≤ De ≤ D4.

| Method | Output size | Time |
| Nearest | 400 × 300 | 1.2 ms |
| Bilinear | 400 × 300 | 3.8 ms |

    img = cv2.resize(img, (400, 300))
    print(img.shape)  # (300, 400, 3)

12`,
  web: `Home  |  About  |  Contact

How to sleep better: 7 tips backed by science

Updated 3 June 2025 · 6 min read

Most adults need 7–9 hours a night, yet about 1 in 3 get less than that [1]. Here's what actually helps.

1) Keep a fixed wake-up time, even at weekends.
2) Cut caffeine after 2 pm; it has a half-life of ~5 hours.
3) Keep the room cool, around 18°C.

Read more at www.sleepfoundation.org/sleep-hygiene.`,
}
for (const [name, raw] of Object.entries(samples)) {
  const md = cleanText(raw)
  console.log(`\n================ ${name.toUpperCase()} — cleaned text ================\n${md}`)
  console.log(`---------------- what will be said ----------------`)
  for (const s of toSentences(parseBlocks(md))) console.log(`[${s.pause}ms] ${s.spoken}`)
}
