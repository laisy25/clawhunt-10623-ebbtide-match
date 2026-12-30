#!/usr/bin/env node
// Headless-Chrome end-to-end checks for EBBTIDE. No npm dependencies: Node >= 22
// supplies global WebSocket and fetch. Writes evidence/browser-check.json and
// screenshots under evidence/screens/.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const EVIDENCE = join(ROOT, 'evidence');
const SHOTS = join(EVIDENCE, 'screens');
mkdirSync(SHOTS, { recursive: true });

const checks = [];
let failures = 0;
function check(name, ok, detail = '') {
  const pass = !!ok;
  checks.push({ name, ok: pass, detail: String(detail) });
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function waitFor(fn, timeout = 15000, interval = 120) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeout) {
    try {
      if (await fn()) return true;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  if (lastError) console.log(`waitFor timeout, last error: ${lastError.message}`);
  return false;
}

function findBrowser(explicit) {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

async function getFreePort() {
  const net = await import('node:net');
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address.port;
      server.close(() => resolvePort(port));
    });
  });
}

class CDP {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.nextId = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.closed = false;
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }

  connect() {
    return new Promise((resolveConnect, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.onopen = () => resolveConnect();
      ws.onerror = (event) => reject(new Error(`WebSocket error: ${event.message || 'unknown'}`));
      ws.onclose = () => {
        this.closed = true;
        for (const { reject: rej } of this.pending.values()) rej(new Error('CDP connection closed'));
        this.pending.clear();
      };
      ws.onmessage = (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message.id && this.pending.has(message.id)) {
          const { resolve: res, reject: rej } = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (message.error) rej(new Error(`${message.error.message} ${message.error.data || ''}`));
          else res(message.result);
        } else if (message.method) {
          const list = this.handlers.get(message.method) || [];
          for (const handler of list) handler(message.params);
        }
      };
    });
  }

  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error('CDP is closed'));
    return new Promise((res, rej) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression, { awaitPromise = true } = {}) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const detail =
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        'unknown evaluation error';
      throw new Error(`Page evaluation failed: ${detail}`);
    }
    return result.result.value;
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  let browserPath = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--browser') browserPath = args[i + 1];
  }
  const browser = findBrowser(browserPath);
  if (!browser) {
    console.log('SKIPPED: no Chrome/Chromium/Edge executable found. Set CHROME_PATH or --browser <path>.');
    writeFileSync(
      join(EVIDENCE, 'browser-check.json'),
      JSON.stringify({ skipped: true, reason: 'no browser found', at: new Date().toISOString() }, null, 2),
    );
    process.exit(0);
  }

  const serverPort = await getFreePort();
  const cdpPort = await getFreePort();
  const profile = mkdtempSync(join(tmpdir(), 'ebbtide-chrome-'));
  const server = spawn(process.execPath, [join(ROOT, 'tools', 'serve.mjs'), '--port', String(serverPort)], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  const chrome = spawn(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--mute-audio',
      '--remote-allow-origins=*',
      '--window-size=1440,900',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { cwd: ROOT, stdio: 'ignore' },
  );

  let cdp = null;
  const result = {
    startedAt: new Date().toISOString(),
    browser,
    checks,
    failures: 0,
    screenshots: [],
    consoleErrors: [],
  };
  const consoleErrors = [];

  try {
    const serverUp = await waitFor(async () => {
      const response = await fetch(`http://127.0.0.1:${serverPort}/index.html`);
      return response.ok;
    }, 20000);
    check('本地静态服务器可访问', serverUp, `port ${serverPort}`);
    if (!serverUp) throw new Error('static server did not start');

    const targetsReady = await waitFor(async () => {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      if (!response.ok) return false;
      const list = await response.json();
      return list.some((target) => target.type === 'page');
    }, 20000);
    if (!targetsReady) throw new Error('browser DevTools endpoint did not become ready');
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const pageTarget = targets.find((target) => target.type === 'page');
    cdp = new CDP(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    cdp.on('Runtime.exceptionThrown', (params) => {
      consoleErrors.push(
        params.exceptionDetails?.exception?.description ||
          params.exceptionDetails?.text ||
          'runtime exception',
      );
    });
    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        consoleErrors.push(params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
      }
    });
    cdp.on('Log.entryAdded', (params) => {
      if (params.entry?.level === 'error' && !String(params.entry.url || '').includes('favicon')) {
        consoleErrors.push(params.entry.text);
      }
    });

    const base = `http://127.0.0.1:${serverPort}`;
    let navCounter = 0;
    const screenshot = async (name) => {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(SHOTS, name), Buffer.from(shot.data, 'base64'));
      result.screenshots.push(`evidence/screens/${name}`);
    };
    const state = () => cdp.eval('window.__EBBTIDE__.getState()');
    const navigate = async (path) => {
      const token = ++navCounter;
      const sep = path.includes('?') ? '&' : '?';
      const url = `${base}${path}${sep}_nav=${token}`;
      await cdp.send('Page.navigate', { url });
      const fresh = await waitFor(
        async () =>
          (await cdp.eval(
            `!!(window.__EBBTIDE_READY__ && window.__EBBTIDE__ && location.search.includes('_nav=${token}'))`,
          )) === true,
        20000,
      );
      if (!fresh) throw new Error(`navigation did not load a fresh document (token ${token})`);
    };
    const press = async (key, code, vk) => {
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key,
        code,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk,
      });
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key,
        code,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk,
      });
    };

    /* ----------------------------------------------------------- menu ---- */
    await navigate('/');
    await waitFor(async () => cdp.eval('!!window.__EBBTIDE_READY__'), 15000);
    await waitFor(async () => (await state()).overlay === 'menu', 10000);
    let s = await state();
    check(
      '初始进入显示菜单并生成预览牌局',
      s.overlay === 'menu' && s.status === 'paused' && s.preview === true && s.tileCount === 72,
      `overlay=${s.overlay}, status=${s.status}, preview=${s.preview}, tiles=${s.tileCount}`,
    );
    const menuShape = await cdp.eval(`(() => {
      const dialog = document.getElementById('dialog');
      return {
        title: document.querySelector('h1')?.textContent?.trim(),
        overlayTitle: dialog.querySelector('#overlay-title')?.textContent?.trim(),
        role: dialog.getAttribute('role'),
        ariaModal: dialog.getAttribute('aria-modal'),
        focusInside: dialog.contains(document.activeElement),
        seedForm: !!dialog.querySelector('[data-testid="seed-form"]'),
        random: !!dialog.querySelector('[data-testid="btn-start-random"]'),
        daily: !!dialog.querySelector('[data-testid="btn-start-daily"]'),
      };
    })()`);
    check(
      '菜单为模态对话框且含种子/随机/每日入口',
      menuShape.title === '落潮连线' &&
        menuShape.overlayTitle === '落潮连线' &&
        menuShape.role === 'dialog' &&
        menuShape.ariaModal === 'true' &&
        menuShape.focusInside &&
        menuShape.seedForm &&
        menuShape.random &&
        menuShape.daily,
      JSON.stringify(menuShape),
    );
    await screenshot('01-menu-1440.png');

    const invalid = await cdp.eval(`(() => {
      const form = document.querySelector('[data-testid="seed-form"]');
      const input = document.querySelector('[data-testid="seed-input"]');
      input.value = 'bad seed!';
      form.requestSubmit();
      return {
        msg: form.querySelector('.form-msg').textContent,
        overlay: window.__EBBTIDE__.getState().overlay,
      };
    })()`);
    check('非法种子被拒绝并给出提示', invalid.overlay === 'menu' && invalid.msg.length > 0, JSON.stringify(invalid));

    await cdp.eval(`(() => {
      const form = document.querySelector('[data-testid="seed-form"]');
      const input = document.querySelector('[data-testid="seed-input"]');
      input.value = 'e2e-001';
      form.requestSubmit();
    })()`);
    await waitFor(
      async () => {
        const current = await state();
        return current.status === 'playing' && current.overlay === null;
      },
      10000,
    );
    await sleep(150);
    s = await state();
    check(
      '自定义种子开局成功: 8x9 / 72 枚 / 36 对',
      s.seed === 'e2e-001' &&
        s.mode === 'hard' &&
        s.width === 8 &&
        s.height === 9 &&
        s.tileCount === 72 &&
        s.pairsTotal === 36,
      `seed=${s.seed}, width=${s.width}, height=${s.height}, tiles=${s.tileCount}`,
    );
    const faceCounts = Object.values(s.faceCounts);
    check(
      '18 种图案各 4 枚',
      Object.keys(s.faceCounts).length === 18 && faceCounts.every((count) => count === 4),
      JSON.stringify(s.faceCounts),
    );
    const domBoard = await cdp.eval(`(() => {
      const buttons = [...document.querySelectorAll('button.tile[data-testid="tile"]')];
      const rect = document.querySelector('.board').getBoundingClientRect();
      return {
        buttons: buttons.length,
        icons: buttons.filter((b) => b.querySelector('.tile-icon svg')).length,
        allLabels: buttons.every((b) => (b.getAttribute('aria-label') || '').includes('行')),
        boardW: Math.round(rect.width),
        boardH: Math.round(rect.height),
        inViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1,
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight,
        innerW: innerWidth,
        innerH: innerHeight,
      };
    })()`);
    check(
      'DOM 渲染 72 个可聚焦牌按钮、尺寸与视口正确',
      domBoard.buttons === 72 &&
        domBoard.icons === 72 &&
        domBoard.allLabels &&
        domBoard.boardW > 400 &&
        domBoard.boardH > 400 &&
        domBoard.inViewport &&
        domBoard.scrollW <= domBoard.innerW &&
        domBoard.scrollH <= domBoard.innerH,
      JSON.stringify(domBoard),
    );
    await screenshot('02-board-1440.png');

    const resources = await cdp.eval(
      `performance.getEntriesByType('resource').map((entry) => entry.name).filter((name) => !name.startsWith(location.origin))`,
    );
    check('运行时只请求同源资源（无外网/无 CDN）', resources.length === 0, JSON.stringify(resources));

    /* ---------------------------------------------------- selection ---- */
    const firstId = await cdp.eval('document.querySelector("button.tile").dataset.tileId');
    await cdp.eval(`document.querySelector('button.tile[data-tile-id="${firstId}"]').click()`);
    s = await state();
    check('点击选中一张牌', s.selectedId === Number(firstId), `selected=${s.selectedId}`);
    await cdp.eval(`document.querySelector('button.tile[data-tile-id="${firstId}"]').click()`);
    s = await state();
    check('再次点击取消选择', s.selectedId === null, `selected=${s.selectedId}`);
    await cdp.eval(`document.querySelector('button.tile[data-tile-id="${firstId}"]').click()`);

    /* ------------------------------------------------------- keyboard ---- */
    await cdp.eval(`document.querySelector('button.tile[data-tile-id="${firstId}"]').focus()`);
    await press('ArrowRight', 'ArrowRight', 39);
    const focusAfterArrow = await cdp.eval(`(() => {
      const el = document.activeElement;
      return { col: el?.dataset?.col, row: el?.dataset?.row, tag: el?.tagName };
    })()`);
    check(
      '方向键在牌间移动焦点',
      focusAfterArrow.tag === 'BUTTON' && focusAfterArrow.col === '1',
      JSON.stringify(focusAfterArrow),
    );
    await press('Escape', 'Escape', 27);
    s = await state();
    check('Esc 取消当前选择', s.selectedId === null, `selected=${s.selectedId}`);

    /* ----------------------------------------------------------- hint ---- */
    await cdp.eval('document.querySelector(\'[data-testid="btn-hint"]\').click()');
    s = await state();
    check('提示消耗 1 次并显示路径', s.hintsLeft === 2 && s.hint === true, `hintsLeft=${s.hintsLeft}`);
    const hintPath = await cdp.eval('!!document.querySelector(".path--hint")');
    check('提示路径绘制在棋盘上', hintPath === true);
    const firstMove = await cdp.eval('window.__EBBTIDE__.findMoves()[0]');
    await cdp.eval(`window.__EBBTIDE__.move(${firstMove.a.id})`);
    await cdp.eval(`window.__EBBTIDE__.move(${firstMove.b.id})`);
    s = await state();
    check(
      '提示的一对牌可删除并计分',
      s.tileCount === 70 && s.pairsMatched === 1 && s.score === 100 && s.hint === false,
      `tiles=${s.tileCount}, pairs=${s.pairsMatched}, score=${s.score}, hint=${s.hint}`,
    );

    /* -------------------------------------------------------- shuffle ---- */
    const beforeShuffleTiles = await cdp.eval('JSON.stringify(window.__EBBTIDE__.getState().tiles)');
    const beforeShuffleFaces = JSON.stringify(Object.entries(s.faceCounts).sort());
    await cdp.eval('document.querySelector(\'[data-testid="btn-shuffle"]\').click()');
    s = await state();
    const afterShuffleTiles = await cdp.eval('JSON.stringify(window.__EBBTIDE__.getState().tiles)');
    check(
      '重排消耗 1 次、扣 20 分、清空连击',
      s.shufflesLeft === 1 && s.tileCount === 70 && s.score === 80 && s.combo === 0,
      `shufflesLeft=${s.shufflesLeft}, score=${s.score}, combo=${s.combo}`,
    );
    check(
      '重排改变布局并保留图案计数',
      beforeShuffleTiles !== afterShuffleTiles &&
        JSON.stringify(Object.entries(s.faceCounts).sort()) === beforeShuffleFaces,
    );
    const movesAfterShuffle = await cdp.eval('window.__EBBTIDE__.findMoves().length');
    check('重排后仍有合法配对', movesAfterShuffle > 0, `moves=${movesAfterShuffle}`);

    /* ---------------------------------------------------------- pause ---- */
    await cdp.eval('document.querySelector(\'[data-testid="btn-pause"]\').click()');
    s = await state();
    check('暂停进入模态并冻结状态', s.status === 'paused' && s.overlay === 'pause', `status=${s.status}`);
    const frozenAt = s.timeLeftMs;
    await sleep(450);
    s = await state();
    check('暂停期间倒计时不流逝', s.timeLeftMs === frozenAt, `${frozenAt} -> ${s.timeLeftMs}`);
    await cdp.eval('document.querySelector(\'[data-testid="btn-resume"]\').click()');
    s = await state();
    check('恢复后回到可玩状态', s.status === 'playing' && s.overlay === null, `status=${s.status}`);

    /* ------------------------------------------------- reload / resume ---- */
    await sleep(250);
    await navigate('/');
    await waitFor(async () => (await state()).overlay === 'menu', 10000);
    s = await state();
    check(
      '刷新后从本地存档恢复为暂停并回到菜单',
      s.overlay === 'menu' && s.status === 'paused' && s.seed === 'e2e-001' && s.tileCount === 70 && s.score === 80,
      `overlay=${s.overlay}, status=${s.status}, seed=${s.seed}, tiles=${s.tileCount}, score=${s.score}`,
    );
    const continueVisible = await cdp.eval('!document.querySelector(\'[data-testid="btn-continue"]\').hidden');
    check('菜单提供“继续上局”', continueVisible === true);
    await cdp.eval('document.querySelector(\'[data-testid="btn-continue"]\').click()');
    await waitFor(async () => (await state()).status === 'playing', 10000);
    s = await state();
    check('继续后恢复对局', s.status === 'playing' && s.overlay === null && s.tileCount === 70, `tiles=${s.tileCount}`);

    /* ------------------------------------------------------- auto play ---- */
    await cdp.eval('window.__EBBTIDE__.start("e2e-auto")');
    const autoResult = await cdp.eval('window.__EBBTIDE__.autoPlay()');
    await waitFor(async () => (await state()).status === 'won', 12000);
    s = await state();
    const expectedScore = 20100 + Math.floor(s.timeLeftMs / 1000) * 8;
    check(
      '按解证书自动通关：36 对、连击、时间奖励',
      s.status === 'won' &&
        s.overlay === 'win' &&
        s.tileCount === 0 &&
        s.pairsMatched === 36 &&
        s.maxCombo === 6 &&
        s.score === expectedScore,
      `status=${s.status}, pairs=${s.pairsMatched}, combo=${s.maxCombo}, score=${s.score}, expected=${expectedScore}, auto=${JSON.stringify(autoResult)}`,
    );
    const winDialog = await cdp.eval(`({
      title: document.querySelector('#overlay-title')?.textContent?.trim(),
      save: window.__EBBTIDE__.getState().hasSave,
      again: !!document.querySelector('[data-testid="btn-again"]'),
    })`);
    check(
      '胜利结算浮层正确并清除未完成存档',
      winDialog.title === '潮平岸阔' && winDialog.again === true && winDialog.save === false,
      JSON.stringify(winDialog),
    );
    await screenshot('03-win-1440.png');

    /* ---------------------------------------------------------- daily ---- */
    await cdp.eval('window.__EBBTIDE__.startDaily()');
    s = await state();
    const dailySeed = s.seed;
    const dailyTiles = await cdp.eval('JSON.stringify(window.__EBBTIDE__.getState().tiles)');
    check(
      '每日挑战使用本地日期种子',
      s.mode === 'daily' && /^daily-\d{4}-\d{2}-\d{2}$/.test(dailySeed),
      dailySeed,
    );
    await cdp.eval('window.__EBBTIDE__.startDaily()');
    const dailyTilesAgain = await cdp.eval('JSON.stringify(window.__EBBTIDE__.getState().tiles)');
    check('同一每日种子牌局逐字节一致', dailyTiles === dailyTilesAgain);

    /* --------------------------------------------------------- mobile ---- */
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await navigate('/?seed=e2e-medium');
    await waitFor(async () => (await state()).status === 'playing', 10000);
    await sleep(150);
    const medium = await cdp.eval(`(() => {
      const rect = document.querySelector('.board').getBoundingClientRect();
      return {
        innerW: innerWidth,
        innerH: innerHeight,
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight,
        boardW: Math.round(rect.width),
        boardH: Math.round(rect.height),
        inViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1,
        buttons: document.querySelectorAll('button.tile').length,
      };
    })()`);
    check(
      '1280×720 无整页滚动且棋盘完整在视口内',
      medium.innerW === 1280 &&
        medium.innerH === 720 &&
        medium.scrollW <= 1280 &&
        medium.scrollH <= 720 &&
        medium.inViewport &&
        medium.buttons === 72,
      JSON.stringify(medium),
    );

    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await navigate('/?seed=e2e-mobile');
    await waitFor(async () => (await state()).status === 'playing', 10000);
    await sleep(200);
    s = await state();
    const mobile = await cdp.eval(`(() => {
      const rect = document.querySelector('.board').getBoundingClientRect();
      const tile = document.querySelector('button.tile').getBoundingClientRect();
      return {
        innerW: innerWidth,
        scrollW: document.documentElement.scrollWidth,
        boardW: Math.round(rect.width),
        boardLeft: Math.round(rect.left),
        boardRight: Math.round(rect.right),
        tileW: Math.round(tile.width),
        buttons: document.querySelectorAll('button.tile').length,
      };
    })()`);
    check(
      '390×844 无横向溢出、牌面可点',
      mobile.innerW === 390 &&
        mobile.scrollW <= 390 &&
        mobile.boardLeft >= 0 &&
        mobile.boardRight <= 390 &&
        mobile.tileW >= 22 &&
        mobile.buttons === 72 &&
        s.tileCount === 72,
      JSON.stringify(mobile),
    );
    await screenshot('04-board-390.png');

    await sleep(200);
    result.failures = failures;
    result.consoleErrors = consoleErrors.slice();
    check('页面无未捕获异常/console.error', consoleErrors.length === 0, JSON.stringify(consoleErrors.slice(0, 5)));
    result.failures = failures;
    writeFileSync(join(EVIDENCE, 'browser-check.json'), JSON.stringify(result, null, 2));
    console.log(`\n${checks.length - failures}/${checks.length} checks passed.`);
  } catch (error) {
    result.failures = failures + 1;
    result.error = error.message;
    result.consoleErrors = consoleErrors.slice();
    writeFileSync(join(EVIDENCE, 'browser-check.json'), JSON.stringify(result, null, 2));
    console.error(`\nFATAL: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    chrome.kill();
    server.kill();
    await sleep(300);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  if (failures > 0) process.exitCode = 1;
}

main();
