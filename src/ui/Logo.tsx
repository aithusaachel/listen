/* The Listen wordmark: "listen" in the condensed display face, with the dot of the i replaced by a round dot that
   sends out two sound waves. The same markup is written by hand into the loader in index.html, so the loader's
   logo can fly onto this one: keep the two in step. */
export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={'wm ' + className} aria-hidden="true">
      l<span className="wm-i">ı<Dot /></span>sten
    </span>
  )
}

export function Dot() {
  return (
    <svg className="wm-dot" viewBox="0 0 40 24">
      <circle cx="6" cy="12" r="4.9" />
      <path className="w1" d="M12.4 5.6A9 9 0 0 1 12.4 18.4" />
      <path className="w2" d="M16.6 1.4A15 15 0 0 1 16.6 22.6" />
    </svg>
  )
}
