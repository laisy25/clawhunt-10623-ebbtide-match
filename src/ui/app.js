import { FACE_PAIRS, faceInk, faceName } from '../engine/faces.js';
import {
  LIMITS,
  PAIRS_TOTAL,
  boardSeedFor,
  createGame,
  makeDailySeed,
  pause,
  resume,
  selectTile,
  serializeSave,
  restoreSave,
  tick,
  useHint,
  useShuffle,
  validateSeed,
} from '../engine/game.js';
import { DEFAULT_HEIGHT, DEFAULT_WIDTH, generateSolvableBoard, listMoves } from '../engine/board.js';
import { iconMarkup } from './icons.js';
import { createSound } from './audio.js';
import { readJson, writeJson, removeKey } from './storage.js';

const SAVE_KEY = 'ebbtide.save.v1';
const ICON_ON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8 8 0 0 1 0 12"/></svg>';
const ICON_OFF =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l4 6M21 9l-4 6"/></svg>';

const dom = {
  board: document.getElementById('board'),
  stage: document.getElementById('stage'),
  overlay: document.getElementById('overlay'),
  dialog: document.getElementById('dialog'),
  toast: document.getElementById('toast'),
  score: document.getElementById('score'),
  timer: document.getElementById('timer'),
  combo: document.getElementById('combo'),
  pairs: document.getElementById('pairs'),
  timebar: document.getElementById('timebar'),
  hintBtn: document.getElementById('hintBtn'),
  hintCount: document.getElementById('hintCount'),
  shuffleBtn: document.getElementById('shuffleBtn'),
  shuffleCount: document.getElementById('shuffleCount'),
  pauseBtn: document.getElementById('pauseBtn'),
  menuBtn: document.getElementById('menuBtn'),
  muteBtn: document.getElementById('muteBtn'),
  modeLabel: document.getElementById('modeLabel'),
  seedLabel: document.getElementById('seedLabel'),
  statusLine: document.getElementById('statusLine'),
};

const sound = createSound();

let gameState = null;
let overlay = null;
let certificate = null;
let cellSize = 64;
let cursor = { col: 0, row: 0 };
let preview = false;
let toastTimer = null;

/* ------------------------------------------------------------------ helpers */

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => {
    if (ch === '&') return '&amp;';
    if (ch === '<') return '&lt;';
    if (ch === '>') return '&gt;';
    if (ch === '"') return '&quot;';
    return '&#39;';
  });
}

function formatTime(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function randomSeed() {
  return `hard-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function tileSort(a, b) {
  return a.row - b.row || a.col - b.col;
}

function showToast(message) {
  dom.toast.textContent = message;
  dom.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 1800);
}

function updateMuteButton() {
  dom.muteBtn.innerHTML = sound.muted ? ICON_OFF : ICON_ON;
  dom.muteBtn.setAttribute('aria-pressed', sound.muted ? 'true' : 'false');
  dom.muteBtn.setAttribute('aria-label', sound.muted ? '声音：关' : '声音：开');
  dom.muteBtn.title = sound.muted ? '声音：关（M）' : '声音：开（M）';
}

/* ------------------------------------------------------------------- layout */

function layoutBoard() {
  if (!gameState) {
    dom.board.style.width = '328px';
    dom.board.style.height = '360px';
    return 32;
  }
  const { width, height } = gameState;
  const narrow = window.matchMedia('(max-width: 980px)').matches;
  const stageRect = dom.stage.getBoundingClientRect();
  const availW = narrow
    ? Math.max(240, Math.min(window.innerWidth - 32, stageRect.width || window.innerWidth - 32))
    : Math.max(320, Math.min(stageRect.width || window.innerWidth - 360, window.innerWidth - 360));
  const availH = Math.max(240, window.innerHeight - Math.max(0, stageRect.top) - (narrow ? 70 : 78));
  let cell = Math.floor(Math.min((availW - 8) / (width + 2), (availH - 8) / (height + 2), 64));
  cell = Math.max(22, cell);
  cellSize = cell;
  dom.board.style.width = `${(width + 2) * cell}px`;
  dom.board.style.height = `${(height + 2) * cell}px`;
  dom.board.style.setProperty('--cell', `${cell}px`);
  dom.board.classList.toggle('compact', cell < 48);
  return cell;
}

function drawPath(points, kind) {
  if (!Array.isArray(points) || points.length < 2) return;
  const svg = dom.board.querySelector('.path-layer');
  if (!svg) return;
  const ns = 'http://www.w3.org/2000/svg';
  const line = document.createElementNS(ns, 'polyline');
  line.setAttribute(
    'points',
    points.map((p) => `${(p.col + 1.5) * cellSize},${(p.row + 1.5) * cellSize}`).join(' '),
  );
  line.setAttribute('class', `path path--${kind}`);
  line.setAttribute('fill', 'none');
  line.setAttribute('pathLength', '1');
  svg.appendChild(line);
}

function renderBoard() {
  const el = dom.board;
  const active = document.activeElement;
  const focusedId =
    active && el.contains(active) && active.dataset && active.dataset.tileId
      ? Number(active.dataset.tileId)
      : null;
  const hadFocus = focusedId !== null;

  if (!gameState) {
    el.innerHTML = '<div class="well" aria-hidden="true"></div>';
    return;
  }

  const cell = layoutBoard();
  const { width, height } = gameState;
  const tiles = gameState.tiles.slice().sort(tileSort);
  if (tiles.length > 0 && !tiles.some((t) => t.col === cursor.col && t.row === cursor.row)) {
    cursor = { col: tiles[0].col, row: tiles[0].row };
  }
  const gap = cell >= 44 ? 4 : 2;
  const size = Math.max(16, cell - gap);
  const iconSize = Math.max(14, Math.round(cell * 0.56));
  const parts = [];
  parts.push('<div class="well" aria-hidden="true"></div>');
  parts.push(
    `<svg class="path-layer" viewBox="0 0 ${(width + 2) * cell} ${(height + 2) * cell}" width="${(width + 2) * cell}" height="${(height + 2) * cell}" aria-hidden="true" focusable="false"></svg>`,
  );

  for (const t of tiles) {
    const selected = gameState.selectedId === t.id;
    const hinted = !!(gameState.hint && (gameState.hint.a === t.id || gameState.hint.b === t.id));
    const cls = ['tile'];
    if (selected) cls.push('is-selected');
    if (hinted) cls.push('is-hint');
    const left = (t.col + 1) * cell + gap / 2;
    const top = (t.row + 1) * cell + gap / 2;
    const style = `left:${left}px;top:${top}px;width:${size}px;height:${size}px;--face:${faceInk(t.face)}`;
    const label = `第 ${t.row + 1} 行第 ${t.col + 1} 列，${faceName(t.face)}${selected ? '，已选中' : ''}`;
    const tabIndex = cursor.col === t.col && cursor.row === t.row ? 0 : -1;
    parts.push(
      `<button type="button" class="${cls.join(' ')}" data-testid="tile" data-tile-id="${t.id}" data-face="${t.face}" data-col="${t.col}" data-row="${t.row}" style="${style}" aria-label="${escapeHtml(label)}" aria-pressed="${selected ? 'true' : 'false'}" tabindex="${tabIndex}">` +
        `<span class="tile-icon">${iconMarkup(t.face, iconSize)}</span>` +
        (cell >= 48
          ? `<span class="tile-name" aria-hidden="true">${faceName(t.face)}</span>`
          : '') +
        '</button>',
    );
  }
  el.innerHTML = parts.join('');
  if (gameState.hint) drawPath(gameState.hint.path, 'hint');

  if (hadFocus && overlay === null) {
    const target =
      el.querySelector(`button.tile[data-tile-id="${focusedId}"]`) || el.querySelector('button.tile');
    if (target) target.focus({ preventScroll: true });
  }
}

function focusCursor() {
  if (!gameState || overlay !== null) return;
  const target = dom.board.querySelector(
    `button.tile[data-col="${cursor.col}"][data-row="${cursor.row}"]`,
  );
  if (target) target.focus({ preventScroll: true });
}

/* ---------------------------------------------------------------------- HUD */

function updateHud() {
  const s = gameState;
  dom.score.textContent = s ? String(s.score) : '0';
  dom.timer.textContent = formatTime(s ? s.timeLeftMs : LIMITS.timeLimitMs);
  dom.combo.textContent = `×${s ? s.combo : 0}`;
  dom.combo.classList.toggle('is-hot', !!s && s.combo >= 2);
  dom.pairs.textContent = `${s ? s.pairsMatched : 0}/${PAIRS_TOTAL}`;
  dom.timebar.style.width = `${s ? Math.max(0, Math.min(100, (s.timeLeftMs / s.timeLimitMs) * 100)) : 100}%`;
  dom.timer.classList.toggle(
    'is-urgent',
    !!s && s.status === 'playing' && s.timeLeftMs <= 30000,
  );
  dom.hintCount.textContent = String(s ? s.hintsLeft : LIMITS.hints);
  dom.shuffleCount.textContent = String(s ? s.shufflesLeft : LIMITS.shuffles);
  const playing = !!s && s.status === 'playing' && overlay === null;
  dom.hintBtn.disabled = !playing || s.hintsLeft <= 0;
  dom.shuffleBtn.disabled = !playing || s.shufflesLeft <= 0;
  dom.pauseBtn.disabled = !playing;
  dom.modeLabel.textContent = s ? (s.mode === 'daily' ? '每日挑战' : '困难模式') : '困难模式';
  dom.seedLabel.textContent = s ? s.seed : '—';
  dom.seedLabel.title = s ? s.seed : '';
  let status = '选择种子，开始一局。';
  if (s) {
    if (overlay === 'menu') status = '潮汐等你开始。';
    else if (s.status === 'playing') status = '同图相连，路径最多转两次弯。';
    else if (s.status === 'paused') status = '潮水暂停。';
    else if (s.status === 'won') status = '潮平岸阔，牌局已清。';
    else if (s.status === 'lost') status = '时间耗尽，潮水退去。';
  }
  dom.statusLine.textContent = status;
}

/* ------------------------------------------------------------------ overlay */

function getFocusable() {
  if (!dom.dialog) return [];
  return Array.from(
    dom.dialog.querySelectorAll(
      'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => !el.disabled && el.offsetParent !== null);
}

function openOverlay(mode) {
  overlay = mode;
  dom.overlay.hidden = false;
  dom.overlay.removeAttribute('aria-hidden');
  renderOverlay();
  updateHud();
}

function closeOverlay() {
  overlay = null;
  dom.overlay.hidden = true;
  dom.overlay.setAttribute('aria-hidden', 'true');
  dom.dialog.innerHTML = '';
}

function renderOverlay() {
  if (!overlay) return;
  let html = '';
  let prefill = '';
  if (overlay === 'menu') {
    const canContinue = !!(gameState && gameState.status === 'paused' && !preview);
    prefill = gameState && !preview ? gameState.seed : 'ebbtide-001';
    html = `
      <p class="dialog-kicker">EBBTIDE MATCH</p>
      <h2 id="overlay-title">落潮连线</h2>
      <p class="dialog-lead">8 × 9 单层棋盘，72 枚 18 种海物图案。同图两张牌以最多两次转弯（可绕外圈）相连；每次消除后同列下落。初始与重排均保证有解。</p>
      <form class="seed-form" data-testid="seed-form" novalidate>
        <label for="seed-input">自定义种子</label>
        <div class="seed-row">
          <input id="seed-input" data-testid="seed-input" name="seed" type="text" maxlength="64" autocomplete="off" spellcheck="false" placeholder="例如 ebbtide-001" />
          <button type="submit" class="btn btn-primary" data-testid="btn-start-custom">开始</button>
        </div>
        <p class="form-msg" role="alert"></p>
      </form>
      <div class="dialog-actions">
        <button type="button" class="btn" data-testid="btn-start-random">随机开局</button>
        <button type="button" class="btn" data-testid="btn-start-daily">每日挑战</button>
        <button type="button" class="btn" data-testid="btn-continue" ${canContinue ? '' : 'hidden'}>继续上局</button>
      </div>
      <details class="rules-details">
        <summary>规则与操作</summary>
        <ul>
          <li>棋盘 8 列 × 9 行，72 枚牌，18 种图案各 4 枚（2 对）。</li>
          <li>同图两张牌之间用最多两次转弯的折线相连；折线不能穿过其他牌，可绕棋盘外圈。</li>
          <li>消除后该列剩余牌向下落到底部。初始牌局与每次重排都带有可复核的解证书。</li>
          <li>300 秒；基础分 100 × 连击（上限 ×6，5 秒内续上）；清空时每秒剩余时间 +8。</li>
          <li>提示 3 次（每次 −15）；重排 2 次（每次 −20 并清空连击）；扣分不低于 0。</li>
          <li>键盘：方向键移动、Enter 选牌、Esc 取消、H 提示、S 重排、P 暂停、M 静音。</li>
        </ul>
      </details>`;
  } else if (overlay === 'pause') {
    const s = gameState;
    html = `
      <p class="dialog-kicker">PAUSED</p>
      <h2 id="overlay-title">潮汐暂停</h2>
      <p class="dialog-lead">计时与连击窗口已冻结。</p>
      <div class="stat-grid">
        <div><span>得分</span><strong>${s.score}</strong></div>
        <div><span>已配对</span><strong>${s.pairsMatched}/${PAIRS_TOTAL}</strong></div>
        <div><span>剩余时间</span><strong>${formatTime(s.timeLeftMs)}</strong></div>
        <div><span>最高连击</span><strong>×${s.maxCombo}</strong></div>
      </div>
      <div class="dialog-actions">
        <button type="button" class="btn btn-primary" data-testid="btn-resume">继续</button>
        <button type="button" class="btn" data-testid="btn-restart">重开本局</button>
        <button type="button" class="btn" data-testid="btn-menu">返回菜单</button>
      </div>`;
  } else {
    const s = gameState;
    const won = overlay === 'win';
    html = `
      <p class="dialog-kicker">${won ? 'TIDE CLEARED' : 'TIME UP'}</p>
      <h2 id="overlay-title">${won ? '潮平岸阔' : '潮水退去'}</h2>
      <p class="dialog-lead">${won ? '36 对全部消除，潮底已清。' : '300 秒用尽，牌局结束。'}</p>
      <div class="stat-grid">
        <div><span>总分</span><strong>${s.score}</strong></div>
        <div><span>时间奖励</span><strong>+${won ? s.bonus || 0 : 0}</strong></div>
        <div><span>最高连击</span><strong>×${s.maxCombo}</strong></div>
        <div><span>配对</span><strong>${s.pairsMatched}/${PAIRS_TOTAL}</strong></div>
      </div>
      <div class="dialog-actions">
        <button type="button" class="btn btn-primary" data-testid="btn-again">再来一局</button>
        <button type="button" class="btn" data-testid="btn-menu">返回菜单</button>
      </div>`;
  }
  dom.dialog.innerHTML = html;
  if (overlay === 'menu') {
    const input = dom.dialog.querySelector('#seed-input');
    if (input) input.value = prefill;
    bindMenu();
    (input || dom.dialog.querySelector('button'))?.focus();
  } else if (overlay === 'pause') {
    bindPause();
    dom.dialog.querySelector('[data-testid="btn-resume"]')?.focus();
  } else {
    bindEnd();
    dom.dialog.querySelector('[data-testid="btn-again"]')?.focus();
  }
}

function bindMenu() {
  const form = dom.dialog.querySelector('[data-testid="seed-form"]');
  const input = dom.dialog.querySelector('#seed-input');
  const message = dom.dialog.querySelector('.form-msg');
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const result = validateSeed(input.value);
    if (!result.ok) {
      message.textContent = result.reason;
      input.focus();
      return;
    }
    message.textContent = '';
    const started = startGame(result.value, 'hard');
    if (!started.ok) message.textContent = started.reason || '开局失败';
  });
  dom.dialog.querySelector('[data-testid="btn-start-random"]')?.addEventListener('click', () => {
    const started = startGame(randomSeed(), 'hard');
    if (!started.ok) message.textContent = started.reason || '开局失败';
  });
  dom.dialog.querySelector('[data-testid="btn-start-daily"]')?.addEventListener('click', () => {
    const started = startGame(makeDailySeed(), 'daily');
    if (!started.ok) message.textContent = started.reason || '开局失败';
  });
  dom.dialog.querySelector('[data-testid="btn-continue"]')?.addEventListener('click', resumeGame);
}

function bindPause() {
  dom.dialog.querySelector('[data-testid="btn-resume"]')?.addEventListener('click', resumeGame);
  dom.dialog.querySelector('[data-testid="btn-restart"]')?.addEventListener('click', () => {
    if (gameState) startGame(gameState.seed, gameState.mode);
  });
  dom.dialog.querySelector('[data-testid="btn-menu"]')?.addEventListener('click', showMenu);
}

function bindEnd() {
  dom.dialog.querySelector('[data-testid="btn-again"]')?.addEventListener('click', () => {
    if (!gameState) return;
    if (gameState.mode === 'daily') startGame(gameState.seed, 'daily');
    else startGame(randomSeed(), 'hard');
  });
  dom.dialog.querySelector('[data-testid="btn-menu"]')?.addEventListener('click', showMenu);
}

/* ------------------------------------------------------------ game lifecycle */

function createPreview() {
  const now = Date.now();
  let game = createGame({ seed: 'menu-preview', mode: 'hard', now });
  ({ state: game } = pause(game, now));
  gameState = game;
  preview = true;
  certificate = null;
  cursor = { col: 0, row: 0 };
  updateHud();
  renderBoard();
}

function startGame(rawSeed, mode = 'hard') {
  const result = validateSeed(rawSeed);
  if (!result.ok) return { ok: false, reason: result.reason };
  const now = Date.now();
  let game;
  try {
    game = createGame({ seed: result.value, mode, now });
  } catch (error) {
    return { ok: false, reason: `生成牌局失败：${error.message}` };
  }
  let cert = null;
  try {
    const board = generateSolvableBoard({
      seed: boardSeedFor(mode, result.value),
      facePairs: FACE_PAIRS,
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      heights: Array.from({ length: DEFAULT_WIDTH }, () => DEFAULT_HEIGHT),
    });
    if (JSON.stringify(board.tiles) === JSON.stringify(game.tiles)) cert = board.certificate;
  } catch {
    cert = null;
  }
  gameState = game;
  certificate = cert;
  preview = false;
  closeOverlay();
  removeKey(SAVE_KEY);
  cursor = { col: 0, row: 0 };
  updateHud();
  renderBoard();
  saveNow();
  focusCursor();
  sound.unlock();
  sound.start();
  return { ok: true };
}

function pauseCurrent() {
  if (!gameState || gameState.status !== 'playing') return;
  ({ state: gameState } = pause(gameState, Date.now()));
  saveNow();
  updateHud();
}

function resumeGame() {
  if (!gameState || gameState.status !== 'paused') return;
  ({ state: gameState } = resume(gameState, Date.now()));
  closeOverlay();
  updateHud();
  renderBoard();
  focusCursor();
  sound.unlock();
}

function openPause() {
  if (!gameState || gameState.status !== 'playing' || overlay !== null) return;
  pauseCurrent();
  openOverlay('pause');
}

function showMenu() {
  if (gameState && gameState.status === 'playing') pauseCurrent();
  if (!gameState || gameState.status === 'won' || gameState.status === 'lost') createPreview();
  openOverlay('menu');
  renderBoard();
  saveNow();
}

function endGame(won) {
  if (!gameState) return;
  removeKey(SAVE_KEY);
  preview = false;
  certificate = null;
  openOverlay(won ? 'win' : 'lose');
  renderBoard();
  if (won) sound.win();
  else sound.lose();
}

function makeMove(tileId) {
  if (!gameState || gameState.status !== 'playing' || overlay !== null) return;
  const tile = gameState.tiles.find((t) => t.id === tileId);
  if (tile) cursor = { col: tile.col, row: tile.row };
  const { state, event } = selectTile(gameState, tileId, Date.now());
  if (event.type === 'invalid') {
    sound.invalid();
    showToast('这张牌已不存在。');
    return;
  }
  if (event.type === 'ignored') return;
  gameState = state;
  if (event.type === 'match' || event.type === 'win') {
    sound.match(event.combo);
    if (event.relayout) showToast('没有可连的牌，已自动重排。');
  } else {
    sound.select();
  }
  if (event.type === 'win') {
    endGame(true);
    return;
  }
  updateHud();
  renderBoard();
  saveNow();
}

function useHintAction() {
  if (!gameState || gameState.status !== 'playing' || overlay !== null) return;
  const { state, event } = useHint(gameState, Date.now());
  if (event.type === 'ignored' || event.type === 'no-hints' || event.type === 'invalid') {
    sound.invalid();
    if (event.type === 'no-hints') showToast('提示次数已用尽。');
    return;
  }
  gameState = state;
  sound.hint();
  if (event.relayout) showToast('已自动重排后给出提示。');
  updateHud();
  renderBoard();
  saveNow();
}

function useShuffleAction() {
  if (!gameState || gameState.status !== 'playing' || overlay !== null) return;
  const { state, event } = useShuffle(gameState, Date.now());
  if (event.type === 'ignored' || event.type === 'no-shuffles' || event.type === 'invalid') {
    sound.invalid();
    if (event.type === 'no-shuffles') showToast('重排次数已用尽。');
    return;
  }
  gameState = state;
  sound.shuffle();
  showToast('重排完成：−20 分，连击清零。');
  updateHud();
  renderBoard();
  saveNow();
}

function toggleMute() {
  const muted = sound.toggleMuted();
  updateMuteButton();
  if (!muted) sound.unlock();
  showToast(muted ? '声音已关闭。' : '声音已开启。');
}

function saveNow() {
  if (!gameState || preview) return;
  if (gameState.status === 'playing' || gameState.status === 'paused') {
    writeJson(SAVE_KEY, serializeSave(gameState, Date.now()));
  }
}

/* ------------------------------------------------------------------ keyboard */

function moveCursor(dc, dr) {
  if (!gameState || !gameState.tiles.length) return;
  const occupied = new Set(gameState.tiles.map((t) => `${t.col},${t.row}`));
  if (!occupied.has(`${cursor.col},${cursor.row}`)) {
    const first = gameState.tiles.slice().sort(tileSort)[0];
    cursor = { col: first.col, row: first.row };
  }
  let c = cursor.col + dc;
  let r = cursor.row + dr;
  while (c >= 0 && c < gameState.width && r >= 0 && r < gameState.height) {
    if (occupied.has(`${c},${r}`)) {
      cursor = { col: c, row: r };
      renderBoard();
      focusCursor();
      return;
    }
    c += dc;
    r += dr;
  }
  focusCursor();
}

function trapFocus(event) {
  const list = getFocusable();
  if (!list.length) {
    event.preventDefault();
    return;
  }
  const first = list[0];
  const last = list[list.length - 1];
  const inside = dom.dialog.contains(document.activeElement);
  if (event.shiftKey && (!inside || document.activeElement === first)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
    event.preventDefault();
    first.focus();
  }
}

function onKeyDown(event) {
  if (event.defaultPrevented) return;
  if (event.key === 'Tab' && overlay) {
    trapFocus(event);
    return;
  }
  if (event.key === 'Escape') {
    if (overlay === 'pause') {
      event.preventDefault();
      resumeGame();
      return;
    }
    if (overlay === 'menu') {
      if (gameState && gameState.status === 'paused' && !preview) {
        event.preventDefault();
        resumeGame();
      }
      return;
    }
    if (overlay === 'win' || overlay === 'lose') {
      event.preventDefault();
      showMenu();
      return;
    }
    if (overlay) return;
    if (gameState && gameState.status === 'playing') {
      event.preventDefault();
      if (gameState.selectedId !== null) {
        ({ state: gameState } = selectTile(gameState, gameState.selectedId, Date.now()));
        sound.select();
        updateHud();
        renderBoard();
        saveNow();
      } else {
        openPause();
      }
    }
    return;
  }
  if (overlay) return;
  const target = event.target;
  const typing =
    target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
  if (typing) return;
  if (!gameState || gameState.status !== 'playing') return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key;
  if (key === 'ArrowUp') {
    event.preventDefault();
    moveCursor(0, -1);
  } else if (key === 'ArrowDown') {
    event.preventDefault();
    moveCursor(0, 1);
  } else if (key === 'ArrowLeft') {
    event.preventDefault();
    moveCursor(-1, 0);
  } else if (key === 'ArrowRight') {
    event.preventDefault();
    moveCursor(1, 0);
  } else if (key === 'h' || key === 'H') {
    event.preventDefault();
    useHintAction();
  } else if (key === 's' || key === 'S') {
    event.preventDefault();
    useShuffleAction();
  } else if (key === 'p' || key === 'P') {
    event.preventDefault();
    openPause();
  } else if (key === 'm' || key === 'M') {
    event.preventDefault();
    toggleMute();
  }
}

/* ---------------------------------------------------------------------- tick */

function loopTick() {
  if (!gameState || gameState.status !== 'playing' || overlay !== null) return;
  const { state, event } = tick(gameState, Date.now());
  if (state !== gameState) {
    gameState = state;
    updateHud();
  }
  if (event && event.type === 'lose') endGame(false);
}

/* ----------------------------------------------------------------------- API */

function snapshot() {
  const s = gameState;
  const rect = dom.board.getBoundingClientRect();
  return {
    version: '0.1.0',
    status: s ? s.status : null,
    overlay,
    preview,
    seed: s ? s.seed : null,
    mode: s ? s.mode : null,
    width: s ? s.width : null,
    height: s ? s.height : null,
    tileCount: s ? s.tiles.length : 0,
    initialCount: s ? s.initialCount : 0,
    score: s ? s.score : 0,
    combo: s ? s.combo : 0,
    maxCombo: s ? s.maxCombo : 0,
    timeLeftMs: s ? s.timeLeftMs : 0,
    timeLimitMs: s ? s.timeLimitMs : 0,
    hintsLeft: s ? s.hintsLeft : 0,
    shufflesLeft: s ? s.shufflesLeft : 0,
    pairsMatched: s ? s.pairsMatched : 0,
    pairsTotal: PAIRS_TOTAL,
    relayouts: s ? s.relayouts : 0,
    autoRelayouts: s ? s.autoRelayouts : 0,
    selectedId: s ? s.selectedId : null,
    hint: !!(s && s.hint),
    tiles: s ? s.tiles.map((t) => ({ ...t })) : [],
    faceCounts: s
      ? s.tiles.reduce((acc, t) => {
          acc[t.face] = (acc[t.face] || 0) + 1;
          return acc;
        }, {})
      : {},
    certificate: certificate ? certificate.map((pair) => pair.slice()) : null,
    hasSave: !!readJson(SAVE_KEY),
    boardRect: { width: Math.round(rect.width), height: Math.round(rect.height) },
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
    },
  };
}

function autoPlay() {
  if (!gameState || gameState.status !== 'playing' || !certificate) {
    return { ok: false, reason: 'no-game' };
  }
  let state = gameState;
  let lastEvent = null;
  for (const [a, b] of certificate) {
    const now = Date.now();
    let result = selectTile(state, a, now);
    if (result.event.type === 'invalid' || result.event.type === 'ignored') {
      return { ok: false, step: 'first', reason: result.event.type };
    }
    state = result.state;
    result = selectTile(state, b, now);
    if (result.event.type === 'invalid' || result.event.type === 'ignored') {
      return { ok: false, step: 'second', reason: result.event.type };
    }
    state = result.state;
    lastEvent = result.event;
    if (state.status !== 'playing') break;
  }
  gameState = state;
  updateHud();
  renderBoard();
  if (gameState.status === 'won') endGame(true);
  return { ok: true, status: gameState.status, event: lastEvent ? lastEvent.type : null, score: gameState.score };
}

window.__EBBTIDE__ = {
  getState: snapshot,
  start: (seed, mode = 'hard') => startGame(seed, mode),
  startDaily: () => startGame(makeDailySeed(), 'daily'),
  move: (tileId) => makeMove(Number(tileId)),
  hint: () => useHintAction(),
  shuffle: () => useShuffleAction(),
  pause: () => openPause(),
  resume: () => resumeGame(),
  autoPlay,
  findMoves: () =>
    gameState ? listMoves(gameState.tiles, gameState.width, gameState.height) : [],
};

/* ---------------------------------------------------------------------- init */

function init() {
  dom.menuBtn.addEventListener('click', showMenu);
  dom.pauseBtn.addEventListener('click', openPause);
  dom.muteBtn.addEventListener('click', toggleMute);
  dom.hintBtn.addEventListener('click', useHintAction);
  dom.shuffleBtn.addEventListener('click', useShuffleAction);
  dom.board.addEventListener('click', (event) => {
    const button = event.target.closest && event.target.closest('button.tile');
    if (!button) return;
    const id = Number(button.dataset.tileId);
    if (Number.isFinite(id)) makeMove(id);
  });
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('beforeunload', () => saveNow());
  window.addEventListener('resize', () => {
    if (overlay === null) renderBoard();
  });

  const params = new URLSearchParams(window.location.search);
  const saved = readJson(SAVE_KEY);
  const restored = saved ? restoreSave(saved, Date.now()) : null;
  if (saved && !restored) removeKey(SAVE_KEY);

  if (params.get('seed')) {
    const mode = params.get('daily') === '1' ? 'daily' : 'hard';
    const started = startGame(params.get('seed'), mode);
    if (!started.ok) {
      createPreview();
      openOverlay('menu');
    }
  } else if (params.get('daily') === '1') {
    const started = startGame(makeDailySeed(), 'daily');
    if (!started.ok) {
      createPreview();
      openOverlay('menu');
    }
  } else if (restored) {
    gameState = restored;
    preview = false;
    cursor = { col: 0, row: 0 };
    openOverlay('menu');
    renderBoard();
  } else {
    createPreview();
    openOverlay('menu');
  }

  updateMuteButton();
  updateHud();
  setInterval(loopTick, 100);
  setInterval(() => saveNow(), 2000);
  window.__EBBTIDE_READY__ = true;
}

init();
