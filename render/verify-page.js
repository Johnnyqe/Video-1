#!/usr/bin/env node
/*
 * Headless check of index.html:
 *  - page loads via file:// with no console errors / page errors
 *  - window.__duration is sane, window.__seek works
 *  - one screenshot per scene (midpoint) into output/frames-check/scene-NN.png
 *  - determinism: seeking away and back to the same t yields identical pixels
 *
 * Usage: node render/verify-page.js [--extra]   (--extra also saves shots at 25% / 85% of each scene)
 */
'use strict';
const path = require('path');
const fs = require('fs');

const PW_CORE = '/inner_container/opt/toolchains/.nvm/versions/node/v22.23.4/lib/node_modules/@playwright/mcp/node_modules/playwright-core';
const CHROME = '/inner_container/opt/playwright/chromium_headless_shell-1232/chrome-headless-shell-linux64/chrome-headless-shell';
const ROOT = path.resolve(__dirname, '..');
const PAGE_URL = 'file://' + path.join(ROOT, 'index.html') + '?capture=1';
const OUT_DIR = path.join(ROOT, 'output', 'frames-check');
const EXTRA = process.argv.includes('--extra');

/* The optional local CJK font (fonts/cjk.*) may be absent; a failed load of it is expected, not an error. */
function isOptionalFontMiss(msg) {
  const loc = (msg.location && msg.location().url) || '';
  return /\/fonts\/cjk\.(otf|ttf|woff2)$/.test(loc) || /fonts\/cjk\.(otf|ttf|woff2)/.test(msg.text());
}

async function main() {
  const { chromium } = require(PW_CORE);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const failures = [];
  /* --disable-partial-raster: without it Chromium re-rasters only damaged rects, which leaves
     1-2 level anti-aliasing differences at their edges and breaks byte-exact frame determinism. */
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--disable-partial-raster'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !isOptionalFontMiss(msg)) failures.push('console error: ' + msg.text());
    });
    page.on('pageerror', (err) => failures.push('page error: ' + err.message));

    await page.goto(PAGE_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });

    const info = await page.evaluate(() => ({
      duration: window.__duration,
      hasSeek: typeof window.__seek === 'function',
      scenes: window.__scenes,
      ctrlHidden: getComputedStyle(document.getElementById('ctrl')).display === 'none',
      audio: document.querySelectorAll('audio, video').length,
      cssAnim: Array.from(document.styleSheets).some((s) => Array.from(s.cssRules).some((r) => r.type === CSSRule.KEYFRAMES_RULE))
    }));

    if (typeof info.duration !== 'number' || !(info.duration >= 60 && info.duration <= 200)) failures.push('bad __duration: ' + info.duration);
    if (!info.hasSeek) failures.push('window.__seek missing');
    if (!Array.isArray(info.scenes) || info.scenes.length < 1) failures.push('window.__scenes missing');
    if (!info.ctrlHidden) failures.push('controls are visible in capture mode');
    if (info.audio) failures.push('page contains audio/video elements');
    if (info.cssAnim) failures.push('page uses CSS @keyframes');

    const scenes = info.scenes || [];
    let determinismChecked = 0;
    for (let i = 0; i < scenes.length; i++) {
      const s = scenes[i];
      const mid = s.start + s.dur / 2;
      const nn = String(i + 1).padStart(2, '0');
      await page.evaluate((t) => window.__seek(t), mid);
      const a = await page.screenshot({ type: 'png' });
      fs.writeFileSync(path.join(OUT_DIR, `scene-${nn}.png`), a);

      /* panel must show this scene's title and bullets */
      const panel = await page.evaluate(() => ({
        title: document.getElementById('ptitle').textContent,
        bullets: document.querySelectorAll('#plist li').length
      }));
      if (panel.title !== s.title) failures.push(`scene ${nn}: panel title "${panel.title}" != "${s.title}"`);
      if (panel.bullets < 1) failures.push(`scene ${nn}: no explanation bullets`);

      /* determinism: go far away (end, then start), come back */
      await page.evaluate((d) => window.__seek(d), info.duration);
      await page.evaluate(() => window.__seek(0));
      await page.evaluate((t) => window.__seek(t), mid);
      const b = await page.screenshot({ type: 'png' });
      if (!a.equals(b)) failures.push(`scene ${nn}: screenshot differs after seeking away and back (t=${mid})`);
      determinismChecked++;

      if (EXTRA) {
        for (const [tag, f] of [['a', 0.25], ['c', 0.85]]) {
          await page.evaluate((t) => window.__seek(t), s.start + s.dur * f);
          fs.writeFileSync(path.join(OUT_DIR, `scene-${nn}${tag}.png`), await page.screenshot({ type: 'png' }));
        }
      }
      console.log(`  scene ${nn} captured  t=${mid.toFixed(2)}s  "${s.title}"`);
    }

    console.log('\nSummary');
    console.log('  duration      :', info.duration, 's');
    console.log('  scenes        :', scenes.length);
    console.log('  determinism   :', determinismChecked, 'scene midpoints re-seeked');
    console.log('  screenshots   :', OUT_DIR);
  } finally {
    await browser.close();
  }
  if (failures.length) {
    console.error('\nFAILED:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
  console.log('\nPASS');
}

main().catch((e) => { console.error(e); process.exit(1); });
