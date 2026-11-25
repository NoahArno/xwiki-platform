import { chromium } from 'playwright';
import fs from 'node:fs';

// ---------------------------------------------------------------------------
// Verification of the second round of realtime collaboration hardening:
//   1. Ctrl+S while the user is composing an IME word must NOT be dropped and
//      must NOT commit the raw pinyin (it is postponed and retried).
//   2. `previousVersion` may only advance once the content of the saved version
//      has actually been received on the content channel (causal gating).
//   3. Saving while the realtime sync is paused (IME composition) must not
//      overwrite the changes saved by the other collaborators.
//   4. A failed 3-way merge must not advance `previousVersion` and must enter
//      the protected mode.
//
// Usage:
//   node verify-round2.mjs --cookie <JSESSIONID> [--ref Sandbox/Round2] [--out /tmp/round2.json]
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : fallback;
};

const COOKIE = arg('cookie');
const REF = arg('ref', 'Sandbox/Round2');
const OUT = arg('out', '/tmp/round2-result.json');
const BASE = 'http://localhost:8080/xwiki';
const EDIT_URL = `${BASE}/bin/edit/${REF}?editor=wysiwyg`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const results = [];
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);

function check(name, condition, details) {
  results.push({name, passed: !!condition, details});
  log(`${condition ? 'PASS' : 'FAIL'} ${name}`, details === undefined ? '' : JSON.stringify(details));
}

const browser = await chromium.launch({headless: true});

async function newPage() {
  const context = await browser.newContext();
  await context.addCookies([{name: 'JSESSIONID', value: COOKIE, domain: 'localhost', path: '/xwiki'}]);
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message.slice(0, 200)));
  page.on('console', m => {
    const text = m.text();
    // The "failed to reconcile" error is expected in the test that injects a failing 3-way merge. The webjar CSS
    // bundling endpoint ("...?evaluate=true") returns 500 on this local instance, which is unrelated to the realtime
    // collaboration (it happens on page load, with or without these changes).
    const expected = /Failed to reconcile the local content with the remote content|Failed to load resource.*500/;
    if (!expected.test(text) && (m.type() === 'error' || /Failed to perform 3-way merge|Unexpected .* content/.test(text))) {
      errors.push(m.type() + ': ' + text.slice(0, 200));
    }
  });
  const cdp = await context.newCDPSession(page);
  return {context, page, cdp, errors};
}

async function openEditor(u) {
  await u.page.goto(EDIT_URL, {waitUntil: 'domcontentloaded'});
  await u.page.waitForSelector('.realtime-edit-toolbar', {timeout: 120000});
  await u.page.waitForFunction(() => Object.values(globalThis.CKEDITOR?.instances || {})
    .some(i => i?.editable?.()?.$), null, {timeout: 120000});
  await waitConnected(u.page);
  await u.page.waitForTimeout(1000);
}

async function waitConnected(page) {
  for (let i = 0; i < 60; i++) {
    const status = await page.evaluate(() => {
      const ed = Object.values(globalThis.CKEDITOR?.instances || {}).find(i => i?.editable?.()?.$);
      return ed?._realtime?.editor?._connection?.status;
    }).catch(() => undefined);
    if (status === 2) {
      return true;
    }
    await page.waitForTimeout(500);
  }
  return false;
}

async function caretToEnd(page) {
  await page.evaluate(() => {
    const ed = Object.values(globalThis.CKEDITOR.instances).find(i => i?.editable?.()?.$);
    ed.focus();
    const doc = ed.document.$;
    const range = doc.createRange();
    range.selectNodeContents(ed.editable().$);
    range.collapse(false);
    const selection = doc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
}

async function typeText(page, cdp, text, composingMs = 120) {
  await caretToEnd(page);
  await cdp.send('Input.imeSetComposition', {text: 'ce', selectionStart: 2, selectionEnd: 2});
  await page.waitForTimeout(composingMs);
  await cdp.send('Input.insertText', {text});
  await page.waitForTimeout(300);
}

async function editorState(page) {
  return page.evaluate(() => {
    const ed = Object.values(globalThis.CKEDITOR?.instances || {}).find(i => i?.editable?.()?.$);
    const rt = ed?._realtime?.editor;
    const chainpad = rt?._connection?.chainpad;
    return {
      status: rt?._connection?.status,
      composing: !!rt?._isComposing,
      mergeFailed: !!rt?._connection?.mergeFailed,
      contentInSync: rt?._isContentInSync?.(),
      previousVersion: document.querySelector('[name=previousVersion]')?.value,
      version: globalThis.XWiki?.docMeta?.version,
      data: ed?.getData?.() || '',
      docLength: chainpad?.getUserDoc?.()?.length,
      lastAppliedLength: rt?._connection?.lastAppliedContent?.length,
      pendingSync: !!rt?._connection?.pendingSync
    };
  });
}

async function serverContent(page) {
  return page.evaluate(async ref => {
    const [space, pageName] = ref.split('/');
    const response = await fetch(`/xwiki/rest/wikis/xwiki/spaces/${space}/pages/${pageName}?media=json`,
      {headers: {Accept: 'application/json'}, credentials: 'include'});
    if (!response.ok) {
      return {status: response.status, content: '', version: null};
    }
    const json = await response.json();
    return {status: response.status, content: json.content ?? '', version: json.version ?? null};
  }, REF);
}

async function saveAndReturn(page, cdp) {
  // Ctrl+S saves and leaves the edit mode; wait for the page to leave the editor.
  const before = page.url();
  await page.keyboard.press('Control+s');
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(500);
    const editors = await page.evaluate(() => Object.keys(globalThis.CKEDITOR?.instances || {}).length)
      .catch(() => 0);
    if (editors === 0 || (page.url() !== before && !page.url().includes('/bin/edit/'))) {
      return true;
    }
  }
  return false;
}

try {
  // -------------------------------------------------------------------------
  // Test 1: Ctrl+S during an IME composition is postponed, not dropped, and
  // doesn't commit the raw pinyin.
  // -------------------------------------------------------------------------
  {
    const u = await newPage();
    await openEditor(u);
    const marker = '甲组但' + Date.now().toString().slice(-4);
    await caretToEnd(u.page);
    await u.cdp.send('Input.imeSetComposition', {text: 'danshi', selectionStart: 6, selectionEnd: 6});
    await u.page.waitForTimeout(400);
    const composingBeforeSave = (await editorState(u.page)).composing;

    // Press Ctrl+S while the composition is still in progress and keep it in progress for longer than the previous
    // 3s "force end composition" timeout.
    await u.page.keyboard.press('Control+s');
    await u.page.waitForTimeout(6000);
    const duringSave = await editorState(u.page);
    const stillEditing = await u.page.evaluate(() => Object.keys(globalThis.CKEDITOR?.instances || {}).length > 0);
    check('Ctrl+S during composition is postponed (editor not left)', stillEditing && duringSave.composing, {
      stillEditing, composing: duringSave.composing, status: duringSave.status
    });

    // Now commit the Chinese word: this is what a real user does after choosing the candidate.
    await u.cdp.send('Input.insertText', {text: marker});
    await u.page.waitForTimeout(800);

    const saved = await (async () => {
      for (let i = 0; i < 60; i++) {
        const editors = await u.page.evaluate(() => Object.keys(globalThis.CKEDITOR?.instances || {}).length)
          .catch(() => 0);
        if (editors === 0 || !u.page.url().includes('/bin/edit/')) {
          return true;
        }
        await u.page.waitForTimeout(500);
      }
      return false;
    })();
    const server = await serverContent(u.page).catch(() => ({content: '', version: null}));
    check('The postponed save completes after the composition ends', saved, {saved});
    check('The committed Chinese word is saved', server.content.includes(marker), {marker, version: server.version});
    check('The raw pinyin was not committed', !server.content.includes('danshi') &&
      !server.content.includes('dans'), {content: server.content.slice(0, 120)});
    check('Composition was detected before saving', composingBeforeSave, {composingBeforeSave});
    check('No page errors during the composition save', u.errors.length === 0, u.errors.slice(0, 3));
    await u.context.close();
  }

  // -------------------------------------------------------------------------
  // Test 2: causal version gating. `previousVersion` must only advance once the
  // content of the saved version has been applied to the editor, and the
  // content of the other user must be visible when it advances.
  // -------------------------------------------------------------------------
  {
    const a = await newPage();
    const b = await newPage();
    await openEditor(a);
    await openEditor(b);

    // Record every transition of `previousVersion` on B, together with the state of the content channel.
    await b.page.evaluate(() => {
      const rt = Object.values(globalThis.CKEDITOR?.instances || {})[0]?._realtime?.editor;
      const input = document.querySelector('[name=previousVersion]');
      globalThis.__versionLog = [];
      globalThis.__versionWatcher = setInterval(() => {
        const current = input?.value;
        const last = globalThis.__versionLog.at(-1);
        if (!last || last.previousVersion !== current) {
          const chainpad = rt?._connection?.chainpad;
          globalThis.__versionLog.push({
            previousVersion: current,
            at: Date.now(),
            composing: !!rt?._isComposing,
            mergeFailed: !!rt?._connection?.mergeFailed,
            contentInSync: rt?._isContentInSync?.(),
            userDocLength: chainpad?.getUserDoc?.()?.length,
            lastAppliedLength: rt?._connection?.lastAppliedContent?.length,
            editorData: Object.values(globalThis.CKEDITOR.instances)[0]?.getData?.() || ''
          });
        }
      }, 50);
    });

    const marker = '乙组标' + Date.now().toString().slice(-4);
    await typeText(a.page, a.cdp, marker);
    const saved = await saveAndReturn(a.page, a.cdp);
    check('A saved its marker', saved, {saved});

    // Wait for B to see A's version.
    let advanced = null;
    for (let i = 0; i < 60; i++) {
      await b.page.waitForTimeout(500);
      const state = await editorState(b.page);
      if (state.previousVersion && state.previousVersion !== '1.1' && state.data.includes(marker)) {
        advanced = state;
        break;
      }
    }
    const versionLog = await b.page.evaluate(() => globalThis.__versionLog);
    const transitions = versionLog.filter(entry => entry.previousVersion && entry.previousVersion !== '1.1');
    const badTransitions = transitions.filter(entry => entry.composing || entry.mergeFailed ||
      entry.lastAppliedLength !== entry.userDocLength);
    check('B advanced previousVersion after receiving the saved content', !!advanced, {
      previousVersion: advanced?.previousVersion, hasMarker: advanced?.data?.includes(marker)
    });
    check('Every previousVersion transition happened with the content applied', badTransitions.length === 0, {
      transitions: transitions.map(t => ({
        version: t.previousVersion, composing: t.composing, inSync: t.contentInSync,
        doc: t.userDocLength, applied: t.lastAppliedLength
      })).slice(-5)
    });
    check('No page errors during the version gating test', a.errors.length === 0 && b.errors.length === 0,
      [...a.errors, ...b.errors].slice(0, 3));
    await a.context.close();
    await b.context.close();
  }

  // -------------------------------------------------------------------------
  // Test 3: saving while paused (IME composition) must not overwrite the
  // changes saved by the other collaborator.
  // -------------------------------------------------------------------------
  {
    const a = await newPage();
    const b = await newPage();
    await openEditor(a);
    await openEditor(b);

    // A starts composing and stays paused (this is the state that used to make A's editor stale while its saver was
    // still advancing the version).
    await caretToEnd(a.page);
    await a.cdp.send('Input.imeSetComposition', {text: 'jia', selectionStart: 3, selectionEnd: 3});
    await a.page.waitForTimeout(500);
    const paused = await editorState(a.page);
    check('A is paused while composing', paused.status === 3 || paused.composing, {
      status: paused.status, composing: paused.composing
    });

    const markerB = '乙组保存' + Date.now().toString().slice(-4);
    await typeText(b.page, b.cdp, markerB);
    const savedB = await saveAndReturn(b.page, b.cdp);
    check('B saved its marker', savedB, {savedB});

    // A commits its word and saves right after B saved.
    const markerA = '甲组保存' + Date.now().toString().slice(-4);
    await a.cdp.send('Input.insertText', {text: markerA});
    await a.page.waitForTimeout(500);
    const savedA = await saveAndReturn(a.page, a.cdp);
    const server = await serverContent(a.page).catch(() => ({content: '', version: null}));
    check('A saved after B', savedA, {savedA});
    check('B\'s marker was not overwritten by A', server.content.includes(markerB), {version: server.version});
    check('A\'s marker is on the server', server.content.includes(markerA), {version: server.version});
    check('No page errors during the overwrite test', a.errors.length === 0 && b.errors.length === 0,
      [...a.errors, ...b.errors].slice(0, 3));
    await a.context.close();
    await b.context.close();
  }

  // -------------------------------------------------------------------------
  // Test 4: a failed 3-way merge keeps the local content, doesn't advance the
  // version and enters the protected mode.
  // -------------------------------------------------------------------------
  {
    const a = await newPage();
    const b = await newPage();
    await openEditor(a);
    await openEditor(b);

    await a.page.evaluate(() => {
      const rt = Object.values(globalThis.CKEDITOR.instances)[0]._realtime.editor;
      rt._merge = () => null;
    });

    const versionBefore = (await editorState(a.page)).previousVersion;
    // Pause A and let B change and save the content, then force A to reconcile.
    await caretToEnd(a.page);
    await a.cdp.send('Input.imeSetComposition', {text: 'jia', selectionStart: 3, selectionEnd: 3});
    await a.page.waitForTimeout(300);
    const markerB = '乙组合并' + Date.now().toString().slice(-4);
    await typeText(b.page, b.cdp, markerB);
    await saveAndReturn(b.page, b.cdp);
    // A commits and reconciles with the remote content; the injected merge returns null.
    await a.cdp.send('Input.insertText', {text: '甲组合并' + Date.now().toString().slice(-4)});
    await a.page.waitForTimeout(3000);
    const state = await editorState(a.page);
    check('The failed merge enters the protected mode', state.mergeFailed === true, {
      mergeFailed: state.mergeFailed
    });
    check('The version is not advanced after the failed merge', state.previousVersion === versionBefore, {
      versionBefore, previousVersion: state.previousVersion
    });
    check('The editor content is kept after the failed merge', state.data.includes('甲组合并'), {
      data: state.data.slice(-80)
    });
    check('No unexpected errors during the merge failure test', a.errors.length === 0, a.errors.slice(0, 3));
    await a.context.close();
    await b.context.close();
  }
  // -------------------------------------------------------------------------
  // Test 5: the previous version is never advanced when the content of the saved version can't be confirmed.
  // -------------------------------------------------------------------------
  {
    const u = await newPage();
    await openEditor(u);
    const injected = await u.page.evaluate(() => {
      const rt = Object.values(globalThis.CKEDITOR.instances)[0]._realtime.editor;
      const saver = rt._saver;
      // Pretend that the content of the saved version can never be confirmed.
      saver._hasContentRevision = () => false;
      saver._pendingVersion = {number: '999.1', author: 'bogus', contentRevision: 'bogus', since: Date.now()};
      saver._applyPendingVersion();
      return {
        previousVersion: document.querySelector('[name=previousVersion]').value,
        pending: !!saver._pendingVersion
      };
    });
    await u.page.waitForTimeout(2000);
    const waiting = await u.page.evaluate(() => {
      const rt = Object.values(globalThis.CKEDITOR.instances)[0]._realtime.editor;
      return {
        previousVersion: document.querySelector('[name=previousVersion]').value,
        pending: !!rt._saver._pendingVersion
      };
    });
    check('The previous version is not advanced while the content is not confirmed',
      waiting.previousVersion === injected.previousVersion && waiting.pending, {injected, waiting});

    const dropped = await u.page.evaluate(() => {
      const rt = Object.values(globalThis.CKEDITOR.instances)[0]._realtime.editor;
      rt._saver._pendingVersion.since = Date.now() - 70000;
      rt._saver._applyPendingVersion();
      return {
        previousVersion: document.querySelector('[name=previousVersion]').value,
        pending: !!rt._saver._pendingVersion
      };
    });
    check('An unconfirmed version is dropped after the timeout (never applied)',
      dropped.previousVersion === injected.previousVersion && !dropped.pending, {dropped});
    await u.context.close();
  }

  // -------------------------------------------------------------------------
  // Test 6: a burst of IME words is coalesced into a single reconciliation and the text still reaches the realtime
  // document.
  // -------------------------------------------------------------------------
  {
    const u = await newPage();
    await openEditor(u);
    const words = [];
    for (let i = 0; i < 6; i++) {
      const word = `连打${i}${Date.now().toString().slice(-3)}`;
      words.push(word);
      await typeText(u.page, u.cdp, word, 120);
      await u.page.waitForTimeout(150);
    }
    await u.page.waitForTimeout(4000);
    const state = await u.page.evaluate(() => {
      const rt = Object.values(globalThis.CKEDITOR.instances)[0]._realtime.editor;
      return {
        starts: rt._connection.composition.starts,
        ends: rt._connection.composition.ends,
        resumes: rt._connection.resumes || 0,
        composing: rt._isComposing,
        doc: rt._connection.chainpad.getUserDoc()
      };
    });
    const lastWord = words.at(-1);
    check('The typed burst reaches the realtime document', state.doc.includes(lastWord), {
      lastWord, composing: state.composing
    });
    check('The burst is coalesced into few reconciliations', state.resumes < state.starts, {
      starts: state.starts, ends: state.ends, resumes: state.resumes
    });
    await u.context.close();
  }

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
