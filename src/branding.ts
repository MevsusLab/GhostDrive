// Original 8-pixel-grid glyph: stepped shoulder, extruded shadow and moving
// horizontal fragments. No font is used for the red startup letter.
export function pixelGlitchR() {
  const glyph = 'M4 12h8v4h4v-4h12v4h4v8h-8v-4h-8v8h-4v20H4Z';
  return `<span class="glitch-letter" aria-hidden="true" data-letter="r">
    <svg class="pixel-r" viewBox="0 0 40 56" shape-rendering="crispEdges" focusable="false">
      <defs><clipPath id="r-upper"><path d="M0 12h40v12H0z"/></clipPath><clipPath id="r-lower"><path d="M0 32h40v8H0z"/></clipPath></defs>
      <path class="pixel-r-shadow" d="${glyph}" transform="translate(4 4)"/>
      <g class="pixel-r-body"><path class="pixel-r-face" d="${glyph}"/><path fill="#ff9a72" d="M4 12h8v4H4zm12 0h12v4H16z"/><path fill="#b42136" d="M4 44h8v4H4zm20-24h8v4h-8z"/><path fill="#ff6e60" d="M4 16h4v28H4z"/></g>
      <g class="pixel-r-fragment upper" clip-path="url(#r-upper)"><path d="${glyph}" fill="#ff7465"/></g>
      <g class="pixel-r-fragment lower" clip-path="url(#r-lower)"><path d="${glyph}" fill="#e63c44"/></g>
      <path class="pixel-r-spark spark-a" fill="#ff5d55" d="M32 8h4v4h-4zM0 28h4v4H0z"/>
      <path class="pixel-r-spark spark-b" fill="#bd293b" d="M20 36h8v4h-8zM32 28h4v4h-4z"/>
    </svg></span>`;
}
