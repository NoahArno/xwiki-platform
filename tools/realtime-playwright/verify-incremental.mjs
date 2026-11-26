import { chromium } from 'playwright';
import fs from 'node:fs';

// ---------------------------------------------------------------------------
// Verification of the incremental text channel (see
// docs/20261125update/实时协作增量文本通道-设计与灰度方案.md):
//   1. a remote text change is applied through the incremental path and both editors converge;
//   2. a remote structural change falls back to the regular path and still converges;
//   3. while a user is composing an IME word in one paragraph, a remote change in another paragraph is applied
//      immediately (the synchronization is not paused) and the composition is not broken.
//
// Usage:
//   node verify-incremental.mjs --cookie <JSESSIONID> [--ref Sandbox/Incremental] [--out /tmp/incremental.json]
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : fallback;
};

const COOKIE = arg('cookie');
const REF = arg('ref', 'Sandbox/Incremental');
const OUT = arg('out', '/tmp/incremental-result.json');
const BASE = 'http://localhost:8080/xwiki';
const EDIT_URL = `${BASE}/bin/edit/${REF}?editor=wysiwyg`;

const results = [];
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const check = (name, condition, details) => {
  results.push({name, passed: !!condition, details});
  log(`${condition ? 'PASS' : 'FAIL'} ${name}`, details === undefined ? '' : JSON.stringify(details));
};

const browser = await chromium.launch({headless: true});

async function newUser() {
  const context = await browser.newContext();
  await context.addCookies([{name: 'JSESSIONID', value: COOKIE, domain: 'localhost', path: '/xwiki'}]);
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message.slice(0, 200)));
  page.on('console', m => {
    const text = m.text();
    if (m.type() === 'error' && !/Failed to load resource/.test(text)) {
      errors.push('console: ' + text.slice(0, 200));
    }
    if (/Unexpected .*content|Failed to perform 3-way merge/.test(text)) {
      errors.push('unexpected: ' + text.slice(0, 200));
    }
  });
  const cdp = await context.newCDPSession(page);
  return {context, page, cdp, errors};
}

async function openEditor(user) {
  await user.page.goto(EDIT_URL, {waitUntil: 'domcontentloaded'});
  await user.page.waitForFunction(() => Object.values(globalThis.CKEDITOR?.instances || {})
    .some(i => i?.editable?.()?.$), null, {timeout: 120000});
  for (let i = 0; i < 60; i++) {
    const status = await user.page.evaluate(() => {
      const ed = Object.values(globalThis.CKEDITOR?.instances || {}).find(i => i?.editable?.()?.$);
      return ed?._realtime?.editor?._connection?.status;
    }).catch(() => undefined);
    if (status === 2) {
      break;
    }
    await user.page.waitForTimeout(500);
  }
  await user.page.waitForTimeout(1000);
}

async function caretAtParagraphEnd(page, index) {
  await page.evaluate(({index}) => {
    const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
    ed.focus();
    const doc = ed.document.$;
    const paragraphs = ed.editable().$.querySelectorAll('p');
    const target = paragraphs[index] || paragraphs[paragraphs.length - 1];
    const range = doc.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    const selection = doc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, {index});
}

async function typeText(page, cdp, text, composingMs = 120) {
  await cdp.send('Input.imeSetComposition', {text: 'ce', selectionStart: 2, selectionEnd: 2});
  await page.waitForTimeout(composingMs);
  await cdp.send('Input.insertText', {text});
  await page.waitForTimeout(400);
}

async function state(page) {
  return page.evaluate(() => {
    const ed = Object.values(globalThis.CKEDITOR?.instances || {}).find(i => i?.editable?.()?.$);
    const rt = ed?._realtime?.editor;
    return {
      status: rt?._connection?.status,
      composing: !!rt?._isComposing,
      applied: rt?._connection?.incremental?.applied || 0,
      fallback: rt?._connection?.incremental?.fallback || 0,
      failure: ed?._realtime?.editor?._patchedEditor?._incrementalTextFailure || null,
      failureDetail: ed?._realtime?.editor?._patchedEditor?._incrementalTextFailureDetail || null,
      data: ed?.getData?.() || '',
      doc: rt?._connection?.chainpad?.getUserDoc?.() || '',
      baseChildren: (() => {
        try { return JSON.parse(rt?._connection?.lastAppliedContent || '[]')[2]?.length; } catch (e) { return -1; }
      })(),
      docChildren: (() => {
        try { return JSON.parse(rt?._connection?.chainpad?.getUserDoc?.() || '[]')[2]?.length; } catch (e) { return -1; }
      })()
    };
  });
}

try {
  const a = await newUser();
  const b = await newUser();
  await openEditor(a);
  await openEditor(b);

  // -------------------------------------------------------------------------
  // Test 1: remote text change -> incremental path, both editors converge.
  // -------------------------------------------------------------------------
  {
    const marker = '增量甲' + Date.now().toString().slice(-4);
    await caretAtParagraphEnd(b.page, 1);
    await typeText(b.page, b.cdp, marker);
    await a.page.waitForTimeout(1500);
    const stateA = await state(a.page);
    check('The remote text change is applied through the incremental path', stateA.applied > 0, {
      applied: stateA.applied, fallback: stateA.fallback
    });
    check('The remote text is visible in the other editor', stateA.data.includes(marker), {marker});
    const sameContent = await a.page.evaluate(doc => {
      const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
      return ed._realtime.editor._patchedEditor.getHyperJSON({force: true}) === doc;
    }, stateA.doc);
    check('The editor content matches the realtime document after the incremental update', sameContent, {});
    check('No error during the incremental update', a.errors.length === 0 && b.errors.length === 0,
      [...a.errors, ...b.errors].slice(0, 3));
  }

  // -------------------------------------------------------------------------
  // Test 2: remote structural change -> fallback to the regular path, still converges.
  // -------------------------------------------------------------------------
  {
    const before = await state(a.page);
    const marker = '结构乙' + Date.now().toString().slice(-4);
    // Create a new paragraph (a structural change, not just a text node) like a user would: put the caret at the end of
    // the last paragraph and press Enter, then type.
    await b.page.evaluate(() => {
      const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
      ed.focus();
      const doc = ed.document.$;
      const paragraphs = ed.editable().$.querySelectorAll('p');
      const range = doc.createRange();
      range.selectNodeContents(paragraphs[paragraphs.length - 1]);
      range.collapse(false);
      const selection = doc.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await b.page.keyboard.press('Enter');
    await typeText(b.page, b.cdp, marker);
    await a.page.waitForTimeout(3500);
    const after = await state(a.page);
    check('A structural remote change falls back to the regular path', after.fallback > before.fallback, {
      before: before.fallback, after: after.fallback
    });
    check('The structural change is applied', after.data.includes(marker), {marker});
    const sameContent = await a.page.evaluate(doc => {
      const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
      return ed._realtime.editor._patchedEditor.getHyperJSON({force: true}) === doc;
    }, after.doc);
    check('The editor content matches the realtime document after the structural update', sameContent, {});
    check('No error during the structural fallback', a.errors.length === 0 && b.errors.length === 0,
      [...a.errors, ...b.errors].slice(0, 3));
  }

  // -------------------------------------------------------------------------
  // Test 3: remote change in another paragraph while composing -> applied without pausing.
  // -------------------------------------------------------------------------
  {
    // A starts composing in the first paragraph.
    await caretAtParagraphEnd(a.page, 0);
    await a.cdp.send('Input.imeSetComposition', {text: 'danshi', selectionStart: 6, selectionEnd: 6});
    await a.page.waitForTimeout(400);
    const before = await state(a.page);
    log('state at composition start', JSON.stringify({base: before.baseChildren, doc: before.docChildren}));

    // B types in the last paragraph while A is still composing.
    const marker = '并发丙' + Date.now().toString().slice(-4);
    await caretAtParagraphEnd(b.page, 2);
    await typeText(b.page, b.cdp, marker);
    await a.page.waitForTimeout(3000);
    const during = await state(a.page);

    check('The synchronization stays connected while composing', during.status === 2 && during.composing, {
      status: during.status, composing: during.composing
    });
    check('The remote change is applied while composing', during.applied > before.applied &&
      during.data.includes(marker), {
      before: before.applied, during: during.applied, fallback: during.fallback,
      failure: during.failure, failureDetail: during.failureDetail, marker,
      hasMarker: during.data.includes(marker)
    });
    check('The composition is not cancelled', during.composing, {composing: during.composing});

    // Commit the composition: the Chinese word must be the committed one, not the raw pinyin.
    const ownMarker = '组字丁' + Date.now().toString().slice(-4);
    await a.cdp.send('Input.insertText', {text: ownMarker});
    await a.page.waitForTimeout(1500);
    const after = await state(a.page);
    check('The committed word is correct', after.data.includes(ownMarker), {ownMarker});
    check('The raw pinyin was not committed', !after.data.includes('danshi'), {
      data: after.data.slice(-120)
    });
    const sameContent = await a.page.evaluate(doc => {
      const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
      return ed._realtime.editor._patchedEditor.getHyperJSON({force: true}) === doc;
    }, after.doc);
    check('Both editors converge after the composition', sameContent, {});
    check('No error during the composition test', a.errors.length === 0 && b.errors.length === 0,
      [...a.errors, ...b.errors].slice(0, 3));
  }

  // -------------------------------------------------------------------------
  // Test 4: the realtime document contains the changes of both users and no raw pinyin.
  // -------------------------------------------------------------------------
  {
    await a.page.waitForTimeout(1000);
    const content = await a.page.evaluate(() => {
      const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
      return ed._realtime.editor._connection.chainpad.getUserDoc();
    });
    const data = await a.page.evaluate(() => {
      const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
      return ed.getData();
    });
    check('The realtime document contains the changes of both users',
      ['增量甲', '结构乙', '并发丙', '组字丁'].every(m => content.includes(m)), {length: content.length});
    check('The editor content contains the changes of both users and no raw pinyin',
      ['增量甲', '结构乙', '并发丙', '组字丁'].every(m => data.includes(m)) && !data.includes('danshi'),
      {length: data.length});
  }

  await a.context.close();
  await b.context.close();
} catch (e) {
  results.push({name: 'fatal', passed: false, details: String(e && e.stack || e)});
  console.error('FATAL', e);
} finally {
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.passed);
  log(`\n${results.length - failed.length}/${results.length} checks passed. Results written to ${OUT}`);
  if (failed.length) {
    log('Failed checks:', JSON.stringify(failed, null, 2));
  }
  await browser.close();
  process.exit(failed.length ? 1 : 0);
}
