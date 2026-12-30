#!/usr/bin/env node
// One-command verification for the EBBTIDE bid-stage slice.
// Usage: node tools/verify.mjs [--skip-browser] [--skip-clean]

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const EVIDENCE = join(ROOT, 'evidence');
mkdirSync(EVIDENCE, { recursive: true });

const args = process.argv.slice(2);
const skipBrowser = args.includes('--skip-browser');
const skipClean = args.includes('--skip-clean') || skipBrowser;

const results = [];
let failures = 0;
function check(name, ok, detail = '') {
  const pass = !!ok;
  results.push({ name, ok: pass, detail: String(detail) });
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return pass;
}

function walk(dir, filter) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, filter));
    else if (!filter || filter(full)) out.push(full);
  }
  return out;
}

/* ----------------------------------------------------------- required ---- */

const required = [
  'README.md',
  'SOURCES.md',
  'LICENSE',
  'LICENSE-CONTENT',
  'package.json',
  'index.html',
  'favicon.svg',
  'src/engine/rng.js',
  'src/engine/faces.js',
  'src/engine/pathfinder.js',
  'src/engine/board.js',
  'src/engine/game.js',
  'src/ui/app.js',
  'src/ui/audio.js',
  'src/ui/icons.js',
  'src/ui/storage.js',
  'src/styles.css',
  'tests/board.test.mjs',
  'tests/pathfinder.test.mjs',
  'tests/game.test.mjs',
  'tools/serve.mjs',
  'tools/browser-check.mjs',
  'tools/verify.mjs',
];
const missing = required.filter((rel) => !existsSync(join(ROOT, rel)));
check(
  '必需文件齐全',
  missing.length === 0,
  missing.length ? `missing: ${missing.join(', ')}` : `${required.length} files`,
);

/* ---------------------------------------------------------- package ---- */

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const depKeys = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const deps = depKeys.flatMap((key) => Object.keys(pkg[key] || {}));
check('零 npm 依赖', deps.length === 0, deps.join(', ') || 'none');
check(
  'npm scripts 完整',
  ['start', 'test', 'test:browser', 'verify'].every((name) => typeof pkg.scripts?.[name] === 'string'),
  Object.keys(pkg.scripts || {}).join(', '),
);

/* ----------------------------------------------------- runtime scan ---- */

const runtimeFiles = [
  join(ROOT, 'index.html'),
  join(ROOT, 'src', 'styles.css'),
  ...walk(join(ROOT, 'src'), (f) => /\.(?:js|css)$/.test(f)),
];
const externalRefs = [];
for (const file of runtimeFiles) {
  const text = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);
  const urls = text.match(/https?:\/\/[^\s"'<>)]+/g) || [];
  for (const url of urls) {
    if (!url.startsWith('http://www.w3.org/')) externalRefs.push(`${rel}: ${url}`);
  }
  if (/<script[^>]+src=["']https?:/i.test(text)) externalRefs.push(`${rel}: remote script`);
  if (/@import\s+url\(\s*["']?https?:/i.test(text)) externalRefs.push(`${rel}: remote @import`);
  if (/url\(\s*["']?https?:/i.test(text)) externalRefs.push(`${rel}: remote url()`);
  if (/@font-face/i.test(text)) externalRefs.push(`${rel}: @font-face`);
}
check(
  '运行时无外部资源引用 / 无 @font-face',
  externalRefs.length === 0,
  externalRefs.join('; ') || `${runtimeFiles.length} files scanned`,
);

/* --------------------------------------------------------- contrast ---- */

const css = readFileSync(join(ROOT, 'src/styles.css'), 'utf8');
function cssVar(name) {
  const match = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  return match ? match[1].toLowerCase() : null;
}
function luminance(hex) {
  const n = hex.replace('#', '');
  const rgb = [0, 2, 4]
    .map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
const palette = {
  text: cssVar('text'),
  muted: cssVar('muted'),
  teal: cssVar('teal'),
  gold: cssVar('gold'),
  danger: cssVar('danger'),
};
const backgrounds = { page: '#06161d', panel: '#0a2530' };
const contrastResults = {};
const contrastFailures = [];
for (const [name, color] of Object.entries(palette)) {
  if (!color) {
    contrastFailures.push(`${name}=missing`);
    continue;
  }
  for (const [bgName, bg] of Object.entries(backgrounds)) {
    const ratio = contrast(color, bg);
    contrastResults[`${name}/${bgName}`] = Number(ratio.toFixed(2));
    if (ratio < 4.5) contrastFailures.push(`${name}/${bgName}=${ratio.toFixed(2)}<4.5`);
  }
}
check(
  '文本/控件配色对比度 ≥ 4.5:1',
  contrastFailures.length === 0,
  contrastFailures.join('; ') || JSON.stringify(contrastResults),
);

const facesSource = readFileSync(join(ROOT, 'src/engine/faces.js'), 'utf8');
const inks = [...facesSource.matchAll(/ink:\s*'(#[0-9a-fA-F]{6})'/g)].map((match) => match[1]);
const inkMinLight = inks.length ? Math.min(...inks.map((ink) => contrast(ink, '#fbf7ec'))) : 0;
const inkMinDeep = inks.length ? Math.min(...inks.map((ink) => contrast(ink, '#e8dcc6'))) : 0;
check(
  '18 个牌面墨色对牌面渐变两端 ≥ 4.0:1',
  inks.length === 18 && inkMinDeep >= 4.0 && inkMinLight >= 4.0,
  `inks=${inks.length}, minDeep=${inkMinDeep.toFixed(2)}, minLight=${inkMinLight.toFixed(2)}`,
);

/* ------------------------------------------------------------- tests ---- */

const testFiles = readdirSync(join(ROOT, 'tests'))
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join('tests', name));
const testRun = spawnSync(process.execPath, ['--test', ...testFiles], {
  cwd: ROOT,
  encoding: 'utf8',
  timeout: 180000,
});
const testOutput = `${testRun.stdout || ''}${testRun.stderr || ''}`;
writeFileSync(join(EVIDENCE, 'test-output.txt'), testOutput, 'utf8');
const passMatch = testOutput.match(/ℹ pass (\d+)/);
const failMatch = testOutput.match(/ℹ fail (\d+)/);
const testPass = passMatch ? Number(passMatch[1]) : 0;
const testFail = failMatch ? Number(failMatch[1]) : -1;
check(
  'Node 测试全部通过',
  testRun.status === 0 && testFail === 0 && testPass > 0,
  `pass=${testPass}, fail=${testFail}, status=${testRun.status}`,
);

/* ----------------------------------------------------------- browser ---- */

let browserInfo = { status: 'not-run' };
if (!skipBrowser) {
  const browserRun = spawnSync(process.execPath, [join(ROOT, 'tools', 'browser-check.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 420000,
  });
  const browserOutput = `${browserRun.stdout || ''}${browserRun.stderr || ''}`;
  writeFileSync(join(EVIDENCE, 'browser-run-output.txt'), browserOutput, 'utf8');
  let report = null;
  try {
    report = JSON.parse(readFileSync(join(EVIDENCE, 'browser-check.json'), 'utf8'));
  } catch {
    report = null;
  }
  if (report && report.skipped) {
    browserInfo = { status: 'skipped', reason: report.reason };
    check('浏览器检查（无浏览器，明确跳过）', true, report.reason);
  } else {
    browserInfo = {
      status: report && report.failures === 0 && browserRun.status === 0 ? 'passed' : 'failed',
      checks: report ? report.checks.length : 0,
      failures: report ? report.failures : -1,
      screenshots: report ? report.screenshots.length : 0,
      browser: report ? report.browser : null,
      exit: browserRun.status,
    };
    check(
      '浏览器端到端检查全部通过',
      browserRun.status === 0 && !!report && report.failures === 0,
      `checks=${browserInfo.checks}, failures=${browserInfo.failures}, screenshots=${browserInfo.screenshots}`,
    );
  }
} else {
  browserInfo = { status: 'skipped', reason: '--skip-browser' };
  console.log('SKIP  browser checks (--skip-browser)');
}

/* --------------------------------------------------------- clean copy ---- */

let cleanInfo = { status: 'not-run' };
if (!skipClean) {
  const base = resolve(join(ROOT, '..'));
  const tempRoot = mkdtempSync(join(base, 'clean-check-'));
  const copyTo = join(tempRoot, 'project');
  let cleanLog = '';
  let cleanOk = false;
  try {
    cpSync(ROOT, copyTo, {
      recursive: true,
      filter: (source) => {
        const rel = relative(ROOT, source);
        if (!rel) return true;
        const first = rel.split(/[\\/]/)[0];
        if (first === 'evidence' || first === '.git' || first === 'node_modules') return false;
        return true;
      },
    });
    cleanLog += `clean copy: fresh copy of the repository (outside evidence)\n`;
    const cleanTests = spawnSync(process.execPath, ['--test', ...testFiles], {
      cwd: copyTo,
      encoding: 'utf8',
      timeout: 180000,
    });
    const cleanTestOut = `${cleanTests.stdout || ''}${cleanTests.stderr || ''}`;
    cleanLog += `\n--- clean copy Node tests (exit ${cleanTests.status}) ---\n${cleanTestOut}`;
    cleanOk = cleanTests.status === 0;
    if (cleanOk && browserInfo.status === 'passed') {
      const cleanBrowser = spawnSync(process.execPath, [join(copyTo, 'tools/browser-check.mjs')], {
        cwd: copyTo,
        encoding: 'utf8',
        timeout: 420000,
      });
      const cleanBrowserOut = `${cleanBrowser.stdout || ''}${cleanBrowser.stderr || ''}`;
      cleanLog += `\n--- clean copy browser checks (exit ${cleanBrowser.status}) ---\n${cleanBrowserOut}`;
      let cleanReport = null;
      try {
        cleanReport = JSON.parse(readFileSync(join(copyTo, 'evidence', 'browser-check.json'), 'utf8'));
      } catch {
        cleanReport = null;
      }
      cleanOk = cleanBrowser.status === 0 && !!cleanReport && cleanReport.failures === 0;
      if (cleanReport && cleanReport.skipped) cleanOk = false;
    } else if (cleanOk) {
      cleanLog += `\n--- clean copy browser checks: skipped (root browser status: ${browserInfo.status}) ---\n`;
    }
    cleanInfo = { status: cleanOk ? 'passed' : 'failed', tempRoot };
    check(
      '干净副本复验（Node 测试 + 浏览器检查）',
      cleanOk,
      cleanOk ? `${testPass} Node tests + browser pass` : 'see evidence/clean-copy-check.txt',
    );
  } catch (error) {
    cleanInfo = { status: 'failed', error: error.message };
    cleanLog += `\nERROR: ${error.stack || error.message}\n`;
    check('干净副本复验（Node 测试 + 浏览器检查）', false, error.message);
  } finally {
    writeFileSync(join(EVIDENCE, 'clean-copy-check.txt'), cleanLog, 'utf8');
    const resolvedTemp = resolve(tempRoot);
    if (resolvedTemp.startsWith(base + '\\') || resolvedTemp.startsWith(base + '/')) {
      if (tempRoot.includes('clean-check-')) {
        try {
          rmSync(tempRoot, { recursive: true, force: true });
        } catch {
          /* best effort */
        }
      }
    }
  }
} else {
  cleanInfo = { status: 'skipped', reason: '--skip-clean' };
  console.log('SKIP  clean-copy check (--skip-clean)');
}

/* ---------------------------------------------------------- summary ---- */

const summary = {
  at: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    browser: browserInfo.browser || null,
  },
  checks: results,
  failures,
  tests: { pass: testPass, fail: testFail },
  browser: browserInfo,
  cleanCopy: { status: cleanInfo.status },
  contrast: contrastResults,
  tileInk: { minDeep: Number(inkMinDeep.toFixed(2)), minLight: Number(inkMinLight.toFixed(2)) },
  command: 'node tools/verify.mjs',
  flags: { skipBrowser, skipClean },
};
writeFileSync(join(EVIDENCE, 'verify-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

console.log(
  `\n${failures === 0 ? 'VERIFY PASSED' : `${failures} CHECK(S) FAILED`} · ${results.length} checks · tests ${testPass}/${testPass + Math.max(0, testFail)} · browser ${browserInfo.status}`,
);
console.log(`evidence: ${join(EVIDENCE, 'verify-summary.json')}`);
process.exit(failures === 0 ? 0 : 1);
