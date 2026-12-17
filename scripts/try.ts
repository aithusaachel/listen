import { speakProse, speakCode } from '../src/lib/normalize.ts'
const t = [
 'The number of grey levels is L = 2^k.',
 'For any two pixels, D8 ≤ De ≤ D4.',
 'A 512 × 512 image stored as uint8 takes 256 KiB.',
 'Call cv2.resize(img, (400, 300)) before saving.',
 'DCIT 407 meets on Tuesdays at 9:30 am.',
 'The file is 2.5 MiB, about 3% of the 80 MB limit.',
 'Pixels are indexed as (row, column), with α = 0.5 and σ² = 4.',
 'We use OpenCV and NumPy, e.g., np.zeros((3, 3)).',
 'INTRODUCTION TO DIGITAL IMAGE PROCESSING',
 'The CPU runs at 3.2 GHz with 8-bit colour; see Fig. 3 and Eq. (4) [12].',
 'In 1998, 1/2 of RGB images were 640x480; the 3rd lecture covers it.',
 'Latency dropped from 120 ms to 45 ms, a 62.5% cut, costing $1,250.',
 'Chapter IV: f(x) = x^2 + 3x - 1 → f′(x) = 2x + 3.',
]
for (const s of t) console.log(s, '\n  →', speakProse(s))
for (const c of ['img = cv2.resize(img, (400, 300))', 'gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)', 'for i in range(10):  # loop', 'arr = np.zeros((512, 512), dtype=np.uint8)'])
  console.log('CODE', c, '\n  →', speakCode(c))
