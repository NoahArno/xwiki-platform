import { chromium } from 'playwright';
import fs from 'node:fs';

// ---------------------------------------------------------------------------
// A/B harness: 5 users editing the same XWiki WYSIWYG page in realtime, each
// with its own Chinese word range, typing through a simulated IME composition
// and pressing Ctrl+S periodically (which saves and leaves the edit mode, so
// the user re-enters the edit page and continues).
//
// Usage: node run.mjs --label baseline --url <edit url> --ref <Space/Page> \
//        --cookie <JSESSIONID> --tokens 16 --save-every 4 --out /tmp/ab/x.json
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : fallback;
};

const LABEL = arg('label', 'run');
const EDIT_URL = arg('url');
const PAGE_REF = arg('ref'); // e.g. Sandbox/AB-Baseline
const COOKIE = arg('cookie');
const TOKENS = Number(arg('tokens', 16));
const SAVE_EVERY = Number(arg('save-every', 4));
const USERS = Number(arg('users', 5));
const OUT = arg('out', `/tmp/ab/result-${LABEL}.json`);
const PROGRESS = arg('progress', '');
const PREFIXES = ['甲', '乙', '丙', '丁', '戊'];
const BASE = 'http://localhost:8080/xwiki';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const tokensOf = user => Array.from({length: TOKENS}, (_, i) =>
  `${PREFIXES[user]}${String(i + 1).padStart(3, '0')}词`);

const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
const startedAtMs = Date.now();
const results = {label: LABEL, url: EDIT_URL, ref: PAGE_REF, tokens: TOKENS, saveEvery: SAVE_EVERY,
  users: [], startedAt: new Date().toISOString(), finishedAt: null, final: null, fatal: null,
  lastServer: null};

function writeProgress() {
  if (!PROGRESS) {
    return;
  }
  const data = {
    label: LABEL,
    url: EDIT_URL,
    startedAt: results.startedAt,
    updatedAt: new Date().toISOString(),
    elapsedSec: Math.round((Date.now() - startedAtMs) / 1000),
    finished: !!results.finishedAt,
    users: results.users.map(u => ({
      user: u.user, prefix: u.prefix, typed: u.typed.length, saves: u.saves.length,
      lastToken: u.typed.at(-1) || null, finished: !!u.finished
    })),
    lastServer: results.lastServer
  };
  try {
    fs.writeFileSync(PROGRESS, JSON.stringify(data, null, 2));
  } catch (e) {
    // Ignore progress write errors.
  }
}

const browser = await chromium.launch({headless: true});

async function newUser(user) {
  const ctx = await browser.newContext();
  await ctx.addCookies([{name: 'JSESSIONID', value: COOKIE, domain: 'localhost', path: '/xwiki'}]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message.slice(0, 200)));
  page.on('console', m => {
    const t = m.text();
    if (m.type() === 'error' || /Failed to perform 3-way merge|Unexpected remote content|IndexSizeError/.test(t)) {
      errors.push(m.type() + ': ' + t.slice(0, 200));
    }
  });
  const cdp = await ctx.newCDPSession(page);
  return {user, ctx, page, cdp, errors};
}

async function waitEditor(page) {
  await page.waitForSelector('.realtime-edit-toolbar', {timeout: 120000});
  await page.waitForFunction(() => Object.values(globalThis.CKEDITOR?.instances || {}).some(i => i?.editable?.()?.$),
    null, {timeout: 120000});
  await page.waitForTimeout(1500);
}

async function openEdit(u) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await u.page.goto(EDIT_URL, {waitUntil: 'domcontentloaded'});
      await waitEditor(u.page);
      // Wait for the realtime session to be connected.
      for (let i = 0; i < 60; i++) {
        let status;
        try {
          status = await u.page.evaluate(() => {
            const ed = Object.values(globalThis.CKEDITOR?.instances || {}).find(i => i?.editable?.()?.$);
            return ed?._realtime?.editor?._connection?.status;
          });
        } catch (e) { break; }
        if (status === 2) break;
        await u.page.waitForTimeout(500);
      }
      await u.page.waitForTimeout(1000);
      return;
    } catch (e) {
      lastError = e;
      log(`  user ${u.user + 1}: failed to open editor (attempt ${attempt + 1}): ${e.message.slice(0, 120)}`);
      await u.page.waitForTimeout(2000);
    }
  }
  throw lastError || new Error('failed to open editor');
}

async function caretToEnd(page) {
  await page.evaluate(() => {
    const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
    ed.focus();
    const doc = ed.document.$;
    const range = doc.createRange();
    range.selectNodeContents(ed.editable().$);
    range.collapse(false);
    const sel = doc.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
}

async function typeToken(u, token) {
  await caretToEnd(u.page);
  // Simulate the pinyin part of an IME composition, then commit the Chinese word.
  await u.cdp.send('Input.imeSetComposition', {text: 'ce', selectionStart: 2, selectionEnd: 2});
  await u.page.waitForTimeout(80 + Math.floor(Math.random() * 120));
  await u.cdp.send('Input.insertText', {text: token});
  await u.page.waitForTimeout(250 + Math.floor(Math.random() * 200));
}

async function editorHas(page, text) {
  return page.evaluate(t => {
    const ed = Object.values(globalThis.CKEDITOR?.instances || {}).find(i => i?.editable?.()?.$);
    return !!ed && ed.getData().includes(t);
  }, text);
}

async function serverContent(page) {
  return page.evaluate(async ref => {
    const [space, pageName] = ref.split('/');
    const r = await fetch(`/xwiki/rest/wikis/xwiki/spaces/${space}/pages/${pageName}?media=json`,
      {headers: {Accept: 'application/json'}, credentials: 'include'});
    if (!r.ok) return {status: r.status, content: '', version: null};
    const j = await r.json();
    return {status: r.status, content: j.content ?? '', version: j.version ?? null};
  }, PAGE_REF);
}

async function handleConflictModal(page) {
  const modal = page.locator('#previewDiffModal:visible');
  if (!(await modal.count())) return false;
  // Resolve the merge conflict by saving (the modal prefills the merged content).
  const buttons = modal.locator('input[type=submit], button');
  const labels = await buttons.evaluateAll(els => els.map(e => (e.value || e.textContent || '').trim()));
  log('  conflict modal buttons:', JSON.stringify(labels));
  const saveButton = buttons.filter({hasText: /保存|Save|合并|Merge|继续/}).first();
  if (await saveButton.count()) {
    await saveButton.click();
  } else {
    await buttons.first().click();
  }
  await page.waitForTimeout(5000);
  return true;
}

async function safeServerContent(u) {
  for (let i = 0; i < 3; i++) {
    try {
      return await serverContent(u.page);
    } catch (e) {
      await u.page.waitForTimeout(1000);
    }
  }
  return {status: 0, content: '', version: null};
}

async function ctrlS(u, maxAttempts = 2) {
  let lastUrl = u.page.url();
  let saved = false;
  let conflict = false;
  let attempts = 0;
  for (let a = 0; a < maxAttempts && !saved && !conflict; a++) {
    attempts++;
    lastUrl = u.page.url();
    await u.page.keyboard.press('Control+s');
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      await u.page.waitForTimeout(400);
      const url = u.page.url();
      if (url !== lastUrl && !url.includes('/bin/edit/')) { saved = true; break; }
      let editors;
      try {
        editors = await u.page.evaluate(() => Object.keys(globalThis.CKEDITOR?.instances || {}).length);
      } catch (e) {
        saved = true;
        break;
      }
      if (editors === 0) { saved = true; break; }
      try {
        if (await u.page.locator('#previewDiffModal:visible').count()) { conflict = true; break; }
      } catch (e) {
        saved = true;
        break;
      }
    }
    if (!saved && !conflict) {
      log(`  user ${u.user + 1}: Ctrl+S attempt ${a + 1} did not leave the edit mode, retrying...`);
      await u.page.waitForTimeout(1000);
    }
  }
  try {
    conflict = conflict || await handleConflictModal(u.page);
  } catch (e) {
    log(`  user ${u.user + 1}: unable to handle the conflict modal: ${e.message.slice(0, 120)}`);
  }
  await openEdit(u);
  return {saved, conflict, attempts, urlBefore: lastUrl};
}

async function runUser(u, rec) {
  const tokens = rec.tokens;
  await openEdit(u);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    await typeToken(u, token);
    if (!(await editorHas(u.page, token))) {
      // One retry with a longer settle time.
      await u.page.waitForTimeout(800);
      await typeToken(u, token);
      rec.retries.push(token);
    }
    if (await editorHas(u.page, token)) {
      rec.typed.push(token);
    } else {
      rec.errors.push('token not in editor after typing: ' + token);
    }
    if (i % 5 === 0) {
      writeProgress();
    }
    if ((i + 1) % SAVE_EVERY === 0 && i < tokens.length - 1) {
      const save = await ctrlS(u);
      const server = await safeServerContent(u);
      rec.saves.push({afterToken: token, ...save, version: server.version,
        missingSoFar: tokens.slice(0, i + 1).filter(t => !server.content.includes(t))});
      results.lastServer = {version: server.version, contentLength: server.content.length};
      writeProgress();
      log(`user ${u.user + 1}: Ctrl+S after ${i + 1} tokens -> saved=${save.saved} conflict=${save.conflict} ` +
        `version=${server.version} missingSoFar=${rec.saves.at(-1).missingSoFar.length}`);
    }
  }
  // Final manual save (Ctrl+S) so the last words are persisted as well.
  const save = await ctrlS(u);
  const server = await safeServerContent(u);
  rec.saves.push({afterToken: tokens.at(-1), ...save, version: server.version,
    missingSoFar: tokens.filter(t => !server.content.includes(t))});
  rec.finished = true;
  results.lastServer = {version: server.version, contentLength: server.content.length};
  writeProgress();
  return rec;
}

try {
  const users = [];
  for (let i = 0; i < USERS; i++) users.push(await newUser(i));
  log(`opening ${users.length} editors for ${LABEL}...`);
  await Promise.all(users.map(u => openEdit(u)));
  log('all editors ready, starting concurrent typing');
  const started = Date.now();
  const recs = users.map((u, i) => ({
    user: i + 1, prefix: PREFIXES[i], tokens: tokensOf(i), typed: [], retries: [], saves: [],
    errors: users[i].errors, finished: false
  }));
  results.users = recs;
  writeProgress();
  await Promise.all(users.map((u, i) => runUser(u, recs[i])));
  results.durationMs = Date.now() - started;
  // Wait for the realtime/autosave to settle, then read the server content.
  const page = users[0].page;
  await page.waitForTimeout(8000);
  const server = await serverContent(page);
  const allTokens = recs.flatMap(r => r.tokens);
  results.final = {
    version: server.version,
    contentLength: server.content.length,
    missing: allTokens.filter(t => !server.content.includes(t)),
    present: allTokens.length - allTokens.filter(t => !server.content.includes(t)).length,
    total: allTokens.length
  };
  log(`FINAL ${LABEL}: present=${results.final.present}/${results.final.total} ` +
    `missing=${results.final.missing.length} version=${server.version}`);
  if (results.final.missing.length) log('missing tokens:', JSON.stringify(results.final.missing));
} catch (e) {
  results.fatal = String(e && e.stack || e);
  console.error('FATAL', results.fatal);
} finally {
  results.finishedAt = new Date().toISOString();
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  writeProgress();
  log('results written to', OUT);
  await browser.close();
}
