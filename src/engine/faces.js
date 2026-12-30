// The 18 original EBBTIDE faces. Each face is a sea/coast object drawn as a
// 24x24 line icon in src/ui/icons.js. Colours are secondary cues only; shape and
// name carry the identity.

export const FACES = Object.freeze([
  { id: 'anchor', name: '锚', ink: '#1f4e5a' },
  { id: 'bell', name: '钟', ink: '#7a5a1e' },
  { id: 'bottle', name: '瓶', ink: '#2f6b4f' },
  { id: 'buoy', name: '浮标', ink: '#a0452f' },
  { id: 'crab', name: '蟹', ink: '#96412f' },
  { id: 'fish', name: '鱼', ink: '#1d5a7a' },
  { id: 'shell', name: '贝', ink: '#7b4a6b' },
  { id: 'star', name: '星', ink: '#6f5212' },
  { id: 'wave', name: '浪', ink: '#1d6d78' },
  { id: 'whale', name: '鲸', ink: '#224a70' },
  { id: 'lighthouse', name: '灯塔', ink: '#8a4b1f' },
  { id: 'compass', name: '罗盘', ink: '#3a4d7a' },
  { id: 'knot', name: '绳结', ink: '#6b4a2b' },
  { id: 'sail', name: '帆', ink: '#2f596b' },
  { id: 'gull', name: '鸥', ink: '#4a5568' },
  { id: 'coral', name: '珊瑚', ink: '#a03c4a' },
  { id: 'pearl', name: '珠', ink: '#6b5a7a' },
  { id: 'lantern', name: '灯', ink: '#6e5416' },
]);

export const FACE_IDS = Object.freeze(FACES.map((f) => f.id));
export const FACE_BY_ID = Object.freeze(Object.fromEntries(FACES.map((f) => [f.id, f])));

// 36 pairs: two pairs of each of the 18 faces (four tiles per face).
export const FACE_PAIRS = Object.freeze(FACES.flatMap((f) => [f.id, f.id]));

export function faceName(id) {
  return FACE_BY_ID[id]?.name ?? String(id);
}

export function faceInk(id) {
  return FACE_BY_ID[id]?.ink ?? '#2a2418';
}
