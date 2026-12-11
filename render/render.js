#!/usr/bin/env node
/*
 * Frame-accurate render of index.html?capture=1 into a VP8 WebM video.
 *
 * For each frame i: window.__seek(i / fps) -> JPEG screenshot -> piped into ffmpeg (image2pipe/mjpeg -> libvpx).
 * The only ffmpeg available here (Playwright's bundled build) encodes VP8 only, hence WebM output.
 *
 * Usage: node render/render.js [--fps 30] [--out output/frontend-backend-deploy.webm]
 *                              [--start <sec>] [--end <sec>] [--require-font]
 *   --require-font  exit with code 2 if no CJK font is available (Chinese text would not be legible)
 */
'use strict';
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const PW_CORE = '/inner_container/opt/toolchains/.nvm/versions/node/v22.23.4/lib/node_modules/@playwright/mcp/node_modules/playwright-core';
const CHROME = '/inner_container/opt/playwright/chromium_headless_shell-1232/chrome-headless-shell-linux64/chrome-headless-shell';
const FFMPEG = '/inner_container/opt/playwright/ffmpeg-1011/ffmpeg-linux';
const ROOT = path.resolve(__dirname, '..');
const PAGE_URL = 'file://' + path.join(ROOT, 'index.html') + '?capture=1';

function parseArgs(argv) {
  const opts = { fps: 30, out: path.join(ROOT, 'output', 'frontend-backend-deploy.webm'), start: null, end: null, requireFont: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error('missing value for ' + a);
      return argv[++i];
    };
    if (a === '--fps') opts.fps = Number(next());
    else if (a === '--out') opts.out = path.resolve(next());
    else if (a === '--start') opts.start = Number(next());
    else if (a === '--end') opts.end = Number(next());
    else if (a === '--require-font') opts.requireFont = true;
    else throw new Error('unknown argument: ' + a);
  }
  if (!(opts.fps > 0 && opts.fps <= 120)) throw new Error('--fps must be in (0, 120]');
  return opts;
}

/* Runs in the page: draws Chinese text with the page's font stack and counts inked pixels.
   Missing CJK glyphs render either blank (0 pixels) or as tofu identical to an unassigned codepoint. */
function cjkFontProbe() {
  const family = getComputedStyle(document.body).fontFamily;
  const ink = (text) => {
    const c = document.createElement('canvas');
    c.width = 400; c.height = 80;
    const ctx = c.getContext('2d');
    ctx.font = '48px ' + family;
    ctx.fillStyle = '#000';
    ctx.textBaseline = 'top';
    ctx.fillText(text, 4, 8);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    let sig = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) { n++; sig = (sig * 31 + i + d[i]) | 0; }
    return { n, sig, w: ctx.measureText(text).width };
  };
  const cjk = ink('前后端部署');
  const bogus = ink('\u0378\u0379\u0380\u0381\u0382');
  const ok = cjk.n > 0 && !(cjk.sig === bogus.sig && cjk.n === bogus.n);
  return { ok, family, cjkInk: cjk.n, bogusInk: bogus.n, cjkWidth: cjk.w, bogusWidth: bogus.w };
}

function writeChunk(stream, buf) {
  return new Promise((resolve, reject) => {
    const onErr = (e) => reject(e);
    stream.once('error', onErr);
    if (stream.write(buf)) {
      stream.removeListener('error', onErr);
      resolve();
    } else {
      stream.once('drain', () => { stream.removeListener('error', onErr); resolve(); });
    }
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { chromium } = require(PW_CORE);
  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  const t0 = Date.now();

  /* --disable-partial-raster keeps frames deterministic (see FEAT-001 findings). */
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--disable-partial-raster'] });
  let ff = null;
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    page.on('pageerror', (err) => console.error('[page error] ' + err.message));
    await page.goto(PAGE_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    await page.evaluate(() => document.fonts.ready.then(() => true));

    const probe = await page.evaluate(cjkFontProbe);
    if (!probe.ok) {
      console.warn('WARNING: no CJK font available (ink=' + probe.cjkInk + '). Chinese text will NOT be legible in the video');
      console.warn('         (blank or boxes). Place a CJK font at fonts/cjk.otf (or .ttf/.woff2) and re-render.');
      if (opts.requireFont) {
        console.error('--require-font given: aborting.');
        process.exitCode = 2;
        return;
      }
    } else {
      console.log('CJK font check: OK (ink=' + probe.cjkInk + ')');
    }

    const duration = await page.evaluate(() => window.__duration);
    if (!(duration > 0)) throw new Error('window.__duration is invalid: ' + duration);
    const start = Math.max(0, opts.start == null ? 0 : opts.start);
    const end = Math.min(duration, opts.end == null ? duration : opts.end);
    if (!(end > start)) throw new Error('empty time range ' + start + '..' + end);
    const firstFrame = Math.round(start * opts.fps);
    const totalFrames = Math.ceil(end * opts.fps) - firstFrame;
    console.log(`Rendering ${totalFrames} frames @ ${opts.fps} fps (${start}s..${end}s of ${duration}s) -> ${opts.out}`);

    const ffArgs = ['-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(opts.fps), '-i', 'pipe:0',
      '-c:v', 'libvpx', '-b:v', '5M', '-crf', '10', '-qmin', '0', '-qmax', '30',
      '-auto-alt-ref', '0', '-deadline', 'good', '-cpu-used', '4', '-threads', '4',
      '-pix_fmt', 'yuv420p', opts.out];
    ff = spawn(FFMPEG, ffArgs, { stdio: ['pipe', 'inherit', 'inherit'] });
    let ffExited = null;
    const ffDone = new Promise((resolve, reject) => {
      ff.on('error', reject);
      ff.on('close', (code) => { ffExited = code; resolve(code); });
    });
    /* If ffmpeg dies early, stdin never drains: abort instead of hanging. */
    const ffEarlyExit = ffDone.then((code) => { throw new Error('ffmpeg exited early with code ' + code); });
    ffEarlyExit.catch(() => {});
    ff.stdin.on('error', () => {});

    let lastPct = -1;
    for (let k = 0; k < totalFrames; k++) {
      if (ffExited !== null) throw new Error('ffmpeg exited early with code ' + ffExited);
      const t = (firstFrame + k) / opts.fps;
      await page.evaluate((tt) => window.__seek(tt), t);
      const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
      await Promise.race([writeChunk(ff.stdin, buf), ffEarlyExit]);
      const pct = Math.floor(((k + 1) / totalFrames) * 20) * 5;
      if (pct !== lastPct) {
        lastPct = pct;
        const el = (Date.now() - t0) / 1000;
        console.log(`  ${String(pct).padStart(3)}%  frame ${k + 1}/${totalFrames}  elapsed ${el.toFixed(0)}s`);
      }
    }
    ff.stdin.end();
    const code = await ffDone;
    ff = null;
    if (code !== 0) throw new Error('ffmpeg exited with code ' + code);
    const size = fs.statSync(opts.out).size;
    console.log(`Done: ${opts.out} (${(size / 1048576).toFixed(1)} MB) in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    if (!probe.ok) console.warn('WARNING: rendered WITHOUT a CJK font; Chinese text is not legible in this video.');
  } finally {
    if (ff) ff.kill('SIGKILL');
    await browser.close();
  }
}

main().catch((err) => {
  console.error('render failed: ' + (err && err.stack || err));
  process.exit(1);
});
