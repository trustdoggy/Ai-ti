// Inline SVG icons (decorative: aria-hidden, paired with visible text or aria-labels).

const svg = (body, viewBox = '0 0 24 24') =>
  `<svg class="icon" viewBox="${viewBox}" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const icons = {
  hand: svg('<path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11"/><path d="M11 11V4.5a1.5 1.5 0 0 1 3 0V11"/><path d="M14 11V6a1.5 1.5 0 0 1 3 0v6"/><path d="M17 12V8.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1.5a7 7 0 0 1-5.6-2.8L3.4 14.7a1.6 1.6 0 0 1 2.4-2.1L8 14.5"/>'),
  video: svg('<rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="M15.5 10.5 21.5 7v10l-6-3.5"/>'),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/><path d="M8.5 21h7"/>'),
  play: svg('<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>'),
  stop: svg('<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none"/>'),
  pause: svg('<rect x="7" y="5.5" width="3.5" height="13" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="5.5" width="3.5" height="13" rx="1" fill="currentColor" stroke="none"/>'),
  volume: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6"/><path d="M18 6.5a8 8 0 0 1 0 11"/>'),
  download: svg('<path d="M12 4v11"/><path d="m7.5 11 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/>'),
  copy: svg('<rect x="8.5" y="8.5" width="11" height="12" rx="2"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v9.5a2 2 0 0 0 2 2h2"/>'),
  check: svg('<path d="m5 12.5 4.5 4.5L19 7"/>'),
  x: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  spark: svg('<path d="M12 3.5 13.8 9a2 2 0 0 0 1.2 1.2L20.5 12l-5.5 1.8a2 2 0 0 0-1.2 1.2L12 20.5l-1.8-5.5a2 2 0 0 0-1.2-1.2L3.5 12 9 10.2a2 2 0 0 0 1.2-1.2z"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.5v.01"/>'),
  key: svg('<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9"/><path d="m17 6 2.5 2.5"/><path d="M14 9l2 2"/>'),
  refresh: svg('<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16"/><path d="M20 20v-4h-4"/>'),
  thumbUp: svg('<path d="M7.5 11 11 4.5a2 2 0 0 1 3.6 1.2V10h4.1a2 2 0 0 1 1.9 2.6l-1.8 6a2 2 0 0 1-1.9 1.4H7.5z"/><path d="M7.5 11v9H4.5v-9z"/>'),
  thumbDown: svg('<path d="M16.5 13 13 19.5a2 2 0 0 1-3.6-1.2V14H5.3a2 2 0 0 1-1.9-2.6l1.8-6A2 2 0 0 1 7.1 4h9.4z"/><path d="M16.5 13V4h3v9z"/>'),
  chevron: svg('<path d="m6 9 6 6 6-6"/>'),
  a11y: svg('<circle cx="12" cy="5" r="2"/><path d="M4.5 8.5h15"/><path d="M12 8.5v5"/><path d="m12 13.5-3.5 7"/><path d="m12 13.5 3.5 7"/>'),
};

/** Hand illustration for the demo stage (decorative). */
export function handArt(size = 84) {
  return `<svg class="hand-art" width="${size}" height="${size}" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
    <g fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M36 52V30a6 6 0 0 1 12 0v18"/>
      <path d="M48 48V24a6 6 0 0 1 12 0v24"/>
      <path d="M60 48V30a6 6 0 0 1 12 0v22"/>
      <path d="M72 52V42a6 6 0 0 1 12 0v16c0 16-10 26-26 26h-6c-8 0-13-3-18-9l-10-13a5.5 5.5 0 0 1 8.5-7l7.5 8"/>
    </g>
  </svg>`;
}

/** Signer bust for the demo avatar preview (decorative). */
export function signerArt() {
  return `<svg class="signer-art" width="96" height="96" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
    <circle cx="48" cy="30" r="15" fill="currentColor" opacity="0.9"/>
    <path d="M18 88c2-19 13-29 30-29s28 10 30 29z" fill="currentColor" opacity="0.9"/>
    <g fill="none" stroke="var(--stage-ink)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M35 70V58a4.5 4.5 0 0 1 9 0v8"/>
      <path d="M44 66V55a4.5 4.5 0 0 1 9 0v11"/>
      <path d="M53 66V58a4.5 4.5 0 0 1 9 0v10"/>
    </g>
  </svg>`;
}
