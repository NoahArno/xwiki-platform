// Verify the "取消编辑" (Cancel Editing) button of the realtime edit toolbar:
// it must be displayed next to the Done button (not inside its dropdown) and
// clicking it must leave the collaboration session and return to view mode.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const baseURL = 'http://localhost:8080/xwiki';
const editURL = `${baseURL}/bin/edit/Sandbox/RealtimePerf?editor=wysiwyg`;
const oaKey = fs.readFileSync('/Users/noaharno/programer/software/xwiki/apache-tomcat-11.0.22/webapps/xwiki/WEB-INF/xwiki.cfg', 'utf8')
  .split('\n').map(line => line.trim())
  .filter(line => line.startsWith('xwiki.authentication.oa.key='))
  .map(line => line.substring('xwiki.authentication.oa.key='.length))[0];
const pid = 'realtime-perf';
const username = process.env.RT_USER || 'PerfUser1';
const artifactsDir = path.resolve('artifacts');
fs.mkdirSync(artifactsDir, { recursive: true });

const report = { steps: [], ok: false };
const step = (name, data = {}) => {
  report.steps.push({ name, ...data });
  console.log(`[step] ${name}`, data && Object.keys(data).length ? JSON.stringify(data) : '');
};

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.on('pageerror', error => console.log('[pageerror]', error.message));
page.on('console', message => console.log('[console]', message.type(), message.text().slice(0, 500)));
const loadedScripts = [];
page.on('response', response => {
  const url = response.url();
  if (/realtime|webjars/i.test(url) && /\.js(\?|$)/.test(url)) {
    loadedScripts.push({ url, status: response.status() });
  }
});

try {
  // OA SSO login.
  const timestamp = String(Date.now());
  const sign = crypto.createHash('md5').update(pid + username + timestamp + oaKey).digest('hex');
  const loginURL = `${baseURL}/oa-login?pid=${encodeURIComponent(pid)}&userLoginId=${encodeURIComponent(username)}` +
    `&timestamp=${timestamp}&sign=${sign}`;
  await page.goto(loginURL, { waitUntil: 'domcontentloaded' });
  step('login', { url: page.url() });

  // Open the WYSIWYG editor and wait for the realtime toolbar.
  await page.goto(editURL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.realtime-edit-toolbar', { state: 'visible', timeout: 90000 });
  await page.waitForSelector('.realtime-action-cancel', { state: 'visible', timeout: 45000 });
  step('realtime-toolbar-visible', { url: page.url(), loadedScripts });

  const done = page.locator('.realtime-action-done');
  const cancel = page.locator('.realtime-action-cancel');
  const doneBox = await done.boundingBox();
  const cancelBox = await cancel.boundingBox();
  const cancelText = (await cancel.innerText()).trim();
  const cancelTitle = await cancel.getAttribute('title');
  const insideDropdown = await cancel.evaluate(el => Boolean(el.closest('.dropdown-menu')));
  const doneGroupBox = await page.locator('.realtime-action-done').evaluate(el => {
    const box = el.parentElement.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  });

  const sameRow = Math.abs((doneBox.y + doneBox.height / 2) - (cancelBox.y + cancelBox.height / 2)) < 10;
  const rightOfDone = cancelBox.x >= (doneGroupBox.x + doneGroupBox.width - 2);
  step('button-inspection', {
    cancelText, cancelTitle, insideDropdown, sameRow, rightOfDone,
    doneBox, doneGroupBox, cancelBox
  });

  await page.screenshot({ path: path.join(artifactsDir, 'cancel-edit-toolbar.png'), fullPage: false });

  // Click the button: it should leave the collaboration session and go back to view mode.
  await Promise.all([
    // The Cancel action redirects to the view mode; the instance rewrites some view URLs to short links
    // (/p/<code>), so we can't match /bin/view/ only.
    page.waitForURL(url => !/\/bin\/edit\//.test(url.toString()), { timeout: 90000 }),
    cancel.click()
  ]);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1500);
  // We are back in view mode when the page content is rendered and the edit toolbar is gone. Note that the view page
  // can still contain a hidden edit form, so we don't rely on the presence of the save input.
  const backToView = !/\/bin\/edit\//.test(page.url()) &&
    (await page.locator('#xwikicontent').count()) > 0;
  const toolbarGone = (await page.locator('.realtime-edit-toolbar').count()) === 0;
  step('after-cancel', { url: page.url(), backToView, toolbarGone });
  await page.screenshot({ path: path.join(artifactsDir, 'cancel-edit-view.png'), fullPage: false });

  report.ok = Boolean(
    cancelText === '取消编辑' &&
    cancelTitle === '退出编辑并返回查看模式' &&
    !insideDropdown && sameRow && rightOfDone &&
    backToView && toolbarGone
  );
} catch (error) {
  report.error = String(error && error.stack || error);
  console.error('[error]', report.error);
  await page.screenshot({ path: path.join(artifactsDir, 'cancel-edit-error.png') }).catch(() => {});
} finally {
  await browser.close();
}

console.log('\n=== RESULT ===');
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.ok ? 0 : 1;
