// Hand-drawn icons: one stroke weight, round ends, slightly loose like a pen.
import type { SVGProps } from 'react'

const S = (p: SVGProps<SVGSVGElement> & { d?: string }) => {
  const { children, d, ...rest } = p
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      {d ? <path d={d} /> : children}
    </svg>
  )
}

export const Play = (p: SVGProps<SVGSVGElement>) => <S {...p}><path d="M8.2 5.6c0-.9 1-1.4 1.7-.9l8.4 5.6c.7.5.7 1.4 0 1.9l-8.4 5.6c-.7.5-1.7 0-1.7-.9z" fill="currentColor" stroke="none" /></S>
export const Pause = (p: SVGProps<SVGSVGElement>) => <S {...p}><rect x="6.6" y="5.2" width="3.6" height="13.6" rx="1.2" fill="currentColor" stroke="none" /><rect x="13.8" y="5.2" width="3.6" height="13.6" rx="1.2" fill="currentColor" stroke="none" /></S>
export const Back = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M6 5.5v13M18.5 6.2 9.6 12l8.9 5.8z" />
export const Fwd = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M18 5.5v13M5.5 6.2l8.9 5.8-8.9 5.8z" />
export const Arrow = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M19 12H5.5m5.6-6.2L5 12l6.1 6.2" />
export const ArrowR = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M5 12h13.5m-5.6-6.2L19 12l-6.1 6.2" />
export const Upload = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M12 15.5V4.6m-4.4 4.2L12 4.4l4.4 4.4M5 14.5v3.3c0 1 .8 1.8 1.8 1.8h10.4c1 0 1.8-.8 1.8-1.8v-3.3" />
export const Download = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M12 4.5v10.9m-4.4-4.2L12 15.6l4.4-4.4M5 15.5v2.3c0 1 .8 1.8 1.8 1.8h10.4c1 0 1.8-.8 1.8-1.8v-2.3" />
export const Gear = (p: SVGProps<SVGSVGElement>) => <S {...p}><path d="M4 7.5h9.5M17.5 7.5H20M4 16.5h2.5M10.5 16.5H20" /><circle cx="15.5" cy="7.5" r="2" /><circle cx="8.5" cy="16.5" r="2" /></S>
export const Sun = (p: SVGProps<SVGSVGElement>) => <S {...p}><circle cx="12" cy="12" r="3.6" /><path d="M12 3.5v1.6M12 18.9v1.6M3.5 12h1.6M18.9 12h1.6M6 6l1.1 1.1M16.9 16.9 18 18M6 18l1.1-1.1M16.9 7.1 18 6" /></S>
export const Moon = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M19.2 14.6A7.6 7.6 0 0 1 9.4 4.8a7.6 7.6 0 1 0 9.8 9.8z" />
export const Trash = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M5 7h14M10 7V5.3c0-.5.4-.8.8-.8h2.4c.5 0 .8.4.8.8V7m-7.3 0 .8 11.3c.1.7.6 1.2 1.3 1.2h6.4c.7 0 1.2-.5 1.3-1.2L17.3 7" />
export const Close = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M6.5 6.5l11 11m0-11-11 11" />
export const Check = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M5 12.5l4.3 4.3L19 7.2" />
export const Pen = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M5 19l1-4.2L15.6 5.2c.6-.6 1.5-.6 2.1 0l1.1 1.1c.6.6.6 1.5 0 2.1L9.2 18 5 19zM13.7 7.1l3.2 3.2" />
export const Ear = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M8 9.2a4.6 4.6 0 0 1 9.2 0c0 2.5-1.6 3.4-2.6 4.6-.9 1-1 2.1-1.4 3.4a2.6 2.6 0 0 1-4.9-.4M10.6 9.4a2 2 0 0 1 3.9 0c0 1-.9 1.4-1.5 2" />
export const Plus = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M12 5.5v13M5.5 12h13" />
export const Follow = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M12 5v11.5m-4.6-4.2L12 16.9l4.6-4.6M7 19.5h10" />
export const Doc = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M7 3.8h6.6L18 8.2v11c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V4.8c0-.6.4-1 1-1zM13.4 4v4.4H18M9 12.5h6M9 15.8h4.4" />

/** Headphones resting on a stack of loose pages, drawn in one ink. */
export function Shelf() {
  return (
    <svg className="drawing" viewBox="0 0 240 150" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M38 128.5c30 .8 129.5-.6 166-.2" />
      <path d="M56 127.2 52.6 111l118.8-4.6 4.4 16.8" />
      <path d="M53.2 111.4 58.8 98l114.4-1.8-1.6 10.2" />
      <path d="M59 98.2 55.6 86.4l121.6-2.2-3.8 12" />
      <path d="M64 118.4c22-.6 58.4-1.8 86-2.2M64.8 104.6c26.2-.6 62-1.2 92.6-1.6M66 92.2c24-.2 61.8-.8 98.2-1.2" opacity=".45" />
      <path d="M76.4 84.8c-3.2-26 13.4-47.8 40.6-49.6 29.6-2 47.2 19.8 45 48.4" />
      <path d="M81.6 84.2c-1.6-21.4 11.2-39.6 35-41 24-1.4 40.4 15.6 39.6 40" opacity=".55" />
      <path d="M70.2 66.6c-6.2.6-8.4 6.2-7.6 11.6.8 5.2 4 8.6 9.6 8l7.4-.8c1.6-.2 2.6-1.6 2.4-3.2l-1.6-13.2c-.2-1.6-1.6-2.6-3.2-2.4z" />
      <path d="M161.4 64.4c6.2-.2 9 5 8.8 10.4-.2 5.4-3 9-8.8 9.2l-7.4.2c-1.6 0-2.8-1.2-2.8-2.8l-.4-13.4c0-1.6 1.2-2.8 2.8-2.8z" />
      <path d="M190 52c4.6 4.4 7 10.2 6.8 16.4M196.6 44.6c7 6.6 10.6 15.4 10.2 24.8" opacity=".7" />
      <path d="M34.8 60.4c-3.8 4.6-5.6 10.4-5 16.4M27.4 53.8c-5.8 7-8.4 15.8-7.4 24.6" opacity=".7" />
    </svg>
  )
}

/** A page with the text gone: for PDFs that are only pictures. */
export function BlankPage() {
  return (
    <svg className="drawing" viewBox="0 0 240 150" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M84.6 20.4 140 19.6l20 19.6.8 92.4-76.8.6z" />
      <path d="M139.6 20.2l.6 19.4 20 .2" />
      <path d="M97 52.6c10-.2 34.4-.6 48-.4M97.4 62c8 0 22-.4 30.4-.2" strokeDasharray="2 5" />
      <path d="M99 81.2c6.4-6.6 12-7.4 17-2.8s10.8 4 16.6-1.8c4.6-4.6 8.8-4.4 12.8.4" />
      <path d="M99.2 100.2c10.4-.4 30-.6 45.6-.4M99.4 110c9.6-.2 19.4-.2 28-.2" strokeDasharray="2 5" />
      <path d="M166 120.4c6.6-5.4 15-4.8 20.6.6m-31-3.4c-2.4-6.4-.6-12.2 4.8-15.4" opacity=".6" />
    </svg>
  )
}
export const Mic = (p: SVGProps<SVGSVGElement>) => <S {...p}><rect x="9" y="3.6" width="6" height="10.6" rx="3" /><path d="M5.8 11.4a6.2 6.2 0 0 0 12.4 0M12 17.8v2.8M9 20.6h6" /></S>
export const Stop = (p: SVGProps<SVGSVGElement>) => <S {...p}><rect x="6.4" y="6.4" width="11.2" height="11.2" rx="2.2" fill="currentColor" stroke="none" /></S>
export const Copy = (p: SVGProps<SVGSVGElement>) => <S {...p} d="M9 8.6V5.8c0-.6.4-1 1-1h8.2c.6 0 1 .4 1 1V14c0 .6-.4 1-1 1h-2.8M5.8 9h8.2c.6 0 1 .4 1 1v8.2c0 .6-.4 1-1 1H5.8c-.6 0-1-.4-1-1V10c0-.6.4-1 1-1z" />
