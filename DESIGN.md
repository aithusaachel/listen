# Listen design system

Built from one reference, more-nutrition.webflow.io: how it works, not what it sells. Tokens are at the top of
`src/styles.css`; the landing page is `src/landing/`.

## Identity
- **One colour family owns everything**, cornflower blue: a pale page (`--paper` #E6ECF8), a mid-tone field for
  the hero, cards and badges (`--field` #A3BAEE), and a deep tone for every word (`--ink` #1B2F6E). Never black.
- Headlines are **two-tone**: the last line or phrase goes lighter (`--tone` #7393E3).
- One warm exception: the yellow highlighter on the word being read.
- **The product is the reading card**: white, tilted, a sentence lit and a player bar. It sits in a white ring with
  round stat badges, and turns as you scroll.

## Type
- One family, Archivo (variable width): **condensed (75%)** for headlines, 80–87.5% for body text, 100% inside the reader.
- Headlines weight 600, line height 0.8–0.9, tracking −0.02 to −0.03em. Card headlines are UPPERCASE and white.
- The pen: Reenie Beanie for notes in the margin, always with a scribbled arrow or a hand-drawn circle.

## Shapes
- A round button joined to a pill (`.duo`) for every main action. Pill chips for navigation.
- Mid-tone cards tilted ±2.5°, each with a round badge on top holding a real fragment in type ("Aa", "x²", "PDF", "¶").
- White-bordered snapshot cards, overlapping and tilted. A white ribbon behind the features. A curved band of uppercase text.

## Motion
- Lines rise from behind their own edge, staggered 90 ms. Cards drop into their tilt with a spring (overshoot ~14%).
  Round things pop. The pen draws itself. Plain paragraphs simply appear.
- Scroll is scrubbed, not just triggered: the card turns, the ribbon draws, snapshots straighten, the band runs faster.
- Loader: a flat field of the hero colour with a small spinner in the corner, then it slides away.
- Hover changes colour or turns a round button. Nothing lifts with a shadow.

## Never (the things that make a site look machine-made)
Purple/blue gradients, glowing blobs, frosted glass, icon-library pictograms (sparkles, bolts, shields) in tinted
squares, identical fade-up on every element, lift-and-shadow hovers, three equal feature columns, numbered
"how it works" steps, eyebrow pills over headings, invented praise or numbers (ratings, "loved by thousands",
logo walls), template copy ("seamless", "unlock", "effortless", "No X. No Y. Just Z."), em-dash rhythm,
gradient text, default Tailwind indigo/slate, perfect symmetry everywhere.
