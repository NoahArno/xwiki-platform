import { chromium } from 'playwright';

// Reset a page to a known content, using the edit UI (so the realtime editor is
// exercised as well). Usage: node prepare.mjs --ref Sandbox/AB-Baseline --cookie <id>

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const REF = arg('ref');
const COOKIE = arg('cookie');
import fs from 'node:fs';
const CONTENT_FILE = arg('content-file', '');
const CONTENT = CONTENT_FILE ? fs.readFileSync(CONTENT_FILE, 'utf8') : arg('content', '<p>AB-BASE</p>');

const browser = await chromium.launch({headless: true});
const ctx = await browser.newContext();
await ctx.addCookies([{name: 'JSESSIONID', value: COOKIE, domain: 'localhost', path: '/xwiki'}]);
const page = await ctx.newPage();
page.setDefaultTimeout(120000);
const url = `http://localhost:8080/xwiki/bin/edit/${REF}?editor=wysiwyg`;
for (let attempt = 0; attempt < 3; attempt++) {
  await page.goto(url, {waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => Object.values(globalThis.CKEDITOR?.instances || {}).some(i => i?.editable?.()?.$));
  await page.waitForTimeout(1500);
  await page.evaluate(html => {
    const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
    ed.setData(html);
    ed.fire('change');
  }, CONTENT);
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.querySelector('input[name="action_save"]').click());
  await page.waitForTimeout(6000);
  const check = await page.evaluate(async ref => {
    const [space, pageName] = ref.split('/');
    const r = await fetch(`/xwiki/rest/wikis/xwiki/spaces/${space}/pages/${pageName}?media=json`,
      {headers: {Accept: 'application/json'}, credentials: 'include'});
    const text = await r.text();
    if (!r.ok) return {status: r.status, content: '', version: null, raw: text.slice(0, 120)};
    try { const j = JSON.parse(text); return {status: r.status, content: j.content, version: j.version}; }
    catch (e) { return {status: r.status, content: '', version: null, raw: text.slice(0, 120)}; }
  }, REF);
  console.log(REF, 'status', check.status, 'version', check.version, 'content', JSON.stringify(check.content), check.raw ? 'raw=' + check.raw : '');
  if (check.content && check.content.length > 100) break;
}
await browser.close();
