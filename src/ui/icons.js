// 18 original 24x24 line icons. No third-party icon set is used.
const ICONS = {
  anchor:
    '<circle cx="12" cy="5" r="2.2"/><path d="M12 7.2V21"/><path d="M8 10h8"/><path d="M4 14c0 4 3.5 6.5 8 6.5s8-2.5 8-6.5"/><path d="M4 14l2 2M20 14l-2 2"/>',
  bell:
    '<path d="M6 17c1.5-1.5 1.8-3.4 1.8-6.2A4.2 4.2 0 0 1 12 6.6a4.2 4.2 0 0 1 4.2 4.2c0 2.8.3 4.7 1.8 6.2z"/><path d="M10 19.2a2 2 0 0 0 4 0"/><path d="M12 4v2.6"/>',
  bottle:
    '<path d="M10 3h4v3l1.6 2.2V20H8.4V8.2L10 6z"/><path d="M9 11h6"/><path d="M10 3h4"/>',
  buoy:
    '<circle cx="12" cy="11" r="6"/><path d="M12 5v12M6 11h12"/><path d="M5 19h14"/><circle cx="12" cy="11" r="2"/>',
  crab:
    '<path d="M7 12a5 5 0 0 1 10 0v3a5 5 0 0 1-10 0z"/><path d="M8 12l-3-2M16 12l3-2"/><path d="M6 10l-2-2M18 10l2-2"/><path d="M7 18l-2 2M17 18l2 2"/><path d="M9 15h6"/><circle cx="10" cy="11" r="0.8"/><circle cx="14" cy="11" r="0.8"/>',
  fish:
    '<path d="M4 12c2-4 6-5 9-4 2 .6 3.5 2 5 4-1.5 2-3 3.4-5 4-3 1-7 0-9-4z"/><path d="M18 12l3-3v6z"/><circle cx="8" cy="11" r="0.8"/>',
  shell:
    '<path d="M12 20C7 16 5 11 7 7c2-3 8-3 10 0 2 4 0 9-5 13z"/><path d="M12 20V7M8 17l2-9M16 17l-2-9"/><path d="M5 20h14"/>',
  star:
    '<path d="M12 3l2.6 5.4 6 .8-4.4 4.2 1.1 6L12 16.6 6.7 19.4l1.1-6L3.4 9.2l6-.8z"/>',
  wave:
    '<path d="M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M3 14c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M3 19c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>',
  whale:
    '<path d="M3 14c2-5 7-8 12-6 2 .8 3 2.2 3.5 4 1.5-.5 2.5-1.6 3-3 .5 3-.5 5.5-3 6.5-3 1.5-8 1.5-11 .5-2-.7-3.5-1.4-4.5-2z"/><path d="M11 8c0-2 1-3.4 2.5-4.2"/><circle cx="8" cy="12" r="0.8"/>',
  lighthouse:
    '<path d="M9 21h6l-1-11h-4z"/><path d="M8 10h8l-1-3h-6z"/><path d="M11 7V4h2v3"/><path d="M5 8l2 1M19 8l-2 1M3 12l3-.5M21 12l-3-.5"/><path d="M10.5 17h3"/>',
  compass:
    '<circle cx="12" cy="12" r="8"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/><circle cx="12" cy="12" r="1"/>',
  knot:
    '<path d="M6 8c0-2 2-3 4-3s4 1 4 3-2 3-4 3-4 1-4 3 2 3 4 3 4-1 4-3"/><path d="M5 8l-2-1M17 16l2 1"/>',
  sail:
    '<path d="M4 18h16l-2 2H6z"/><path d="M12 4v14"/><path d="M13 5l5 10h-5z"/><path d="M11 7L7 15h4z"/>',
  gull:
    '<path d="M3 12c3-4 6-4 9 0 3-4 6-4 9 0"/><path d="M4 17c2.5-3 5-3 7.5 0 2.5-3 5-3 7.5 0"/>',
  coral:
    '<path d="M12 21v-8"/><path d="M12 13c-3 0-5-2-5-5M12 15c3 0 5-2 5-5"/><path d="M7 8V5M17 10V7"/><path d="M12 13c0-3 2-5 4-6M12 13c0-2-2-4-4-5"/><path d="M7 21h10"/>',
  pearl:
    '<path d="M4 14c0 4 3.5 6 8 6s8-2 8-6"/><circle cx="12" cy="10" r="4"/><path d="M4 14c1.5-2 4-3 8-3s6.5 1 8 3"/>',
  lantern:
    '<path d="M12 2v3"/><path d="M8 6h8l1 4v6l-1 4H8l-1-4v-6z"/><path d="M8 10h8M8 16h8"/><path d="M10 20h4M12 20v2"/>',
};

export function iconMarkup(face, size = 24) {
  const inner = ICONS[face] || '<circle cx="12" cy="12" r="6"/>';
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
}

export function hasIcon(face) {
  return Object.prototype.hasOwnProperty.call(ICONS, face);
}
