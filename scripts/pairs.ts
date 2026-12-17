import { speakProse, speakCode } from '../src/lib/normalize.ts'
for (const t of ['512 × 512 px', 'Dr. Mensah, 3:15 pm', 'x² + y² ≤ r²', '£1,250 · 18°C · ~30%', 'e.g., etc., vs.', 'Chapter 3 starts on p. 214, and it\'s due Fri 12 Dec at 9:30 am.']) console.log(t, ' → ', speakProse(t))
console.log('cv2.resize(img, (400, 300))  → ', speakCode('cv2.resize(img, (400, 300))'))
