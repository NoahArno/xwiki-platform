#!/usr/bin/env node
// Long-running collaboration soak test.
//
// Runs N users (default 5) for a configurable duration (default 10 minutes).
// Every user edits its own paragraph, types unique words continuously and saves
// the page every few minutes (Ctrl+S), like real collaborators do.
//
// Everything typed is journaled to a JSON report:
//   { word, user, seq, typedAt, elapsedMs, saveRound, versionAtType }
// and, after every save, the script reads the page from REST and checks that all
// words typed before that moment (minus a small grace window) are still there.
// The final check verifies:
//   - every journaled word is present in the saved page (no loss / overwrite),
//   - no word appears twice (no duplicate insertion / replay),
//   - a fresh editor session sees the same content (no divergence),
//   - no merge errors were logged by the browser.
//
// Usage:
//   node verify/soak.mjs --url http://localhost:8080/xwiki \
//     --xwiki-cfg /path/to/xwiki.cfg [--users 5] [--minutes 10] [--headed]

import fs from 'node:fs';
import path from 'node:path';

import { chromium } from 'playwright';
import {
  parseArgs, resolveCookie, newUser, openEditorOn, reopenEditors, setPageContent,
  caretIntoParagraph, editorState, restContent, sessionAlive, refreshCookie, summarize
} from './lib/common.mjs';

const args = parseArgs();
const BASE = (args.url || 'http://localhost:8080/xwiki').replace(/\/$/, '');
const REF = args.ref || 'Sandbox/RT-Soak';
const USERS = Number(args.users || 5);
const MINUTES = Number(args.minutes || 10);
const SECONDS = args.seconds ? Number(args.seconds) : null;
const DURATION_MS = (SECONDS !== null ? SECONDS : MINUTES * 60) * 1000;
const SAVE_EVERY_MS = Number(args['save-every-seconds'] || 90) * 1000;
const GRACE_MS = Number(args.grace || 4000);
const PAUSE_MIN = Number(args['pause-min'] || 700);
const PAUSE_MAX = Number(args['pause-max'] || 1400);
const OUT_DIR = path.resolve(args.out || 'verify/results');

const PREFIX = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const RUN_ID = Date.now().toString(36).slice(-4);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randomPause = () => Math.round(PAUSE_MIN + Math.random() * Math.max(0, PAUSE_MAX - PAUSE_MIN));

let cookie = await resolveCookie({ ...args, url: BASE });
const allUsers = [];
const browser = await chromium.launch({
  headless: !args.headed,
  args: ['--disable-gpu', '--disable-dev-shm-usage', '--blink-settings=imagesEnabled=false']
});

const startedAt = Date.now();
const deadline = startedAt + DURATION_MS;
const journal = [];
const checkpoints = [];
const events = [];
const results = [];

const wordFor = (index, seq) => `${PREFIX[index % PREFIX.length]}${RUN_ID}${String(seq).padStart(4, '0')}`;

function log(message) {
  const elapsed = Math.round((Date.now() - startedAt) / 1000);
  console.log(`[${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}] ${message}`);
}

function writeSnapshot(outDir, extra = {}) {
  try {
    fs.mkdirSync(outDir, { recursive: true });
    const snapshot = {
      runId: RUN_ID,
      partial: true,
      startedAt: new Date(startedAt).toISOString(),
      savedAt: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      url: BASE,
      ref: REF,
      users: USERS,
      typed: journal.length,
      saves: checkpoints.length,
      conflicts: checkpoints.filter((checkpoint) => checkpoint.conflict).length,
      notSubmitted: checkpoints.filter((checkpoint) => checkpoint.submitted === false).length,
      ...extra,
      perUserTyped: Array.from({ length: USERS }, (_, i) =>
        journal.filter((entry) => entry.user === i + 1).length),
      journal,
      checkpoints,
      events
    };
    fs.writeFileSync(path.join(outDir, `soak-${RUN_ID}.partial.json`), JSON.stringify(snapshot, null, 2));
  } catch {
    // A snapshot is best-effort: never fail the run because of it.
  }
}

function record(type, payload) {
  events.push({ type, at: new Date().toISOString(), elapsedMs: Date.now() - startedAt, ...payload });
}

async function handleConflict(page) {
  if (!(await page.locator('#previewDiffModal:visible').count())) {
    return { conflict: true, resolved: false };
  }
  const buttons = page.locator('#previewDiffModal:visible button, #previewDiffModal:visible input[type=submit]');
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    const label = ((await buttons.nth(i).getAttribute('value')) || (await buttons.nth(i).innerText()) || '').trim();
    if (/保存|Save|合并|Merge|继续/.test(label)) {
      await buttons.nth(i).click();
      await sleep(6000);
      return { conflict: true, resolved: true };
    }
  }
  if (count > 0) {
    await buttons.first().click();
    await sleep(6000);
    return { conflict: true, resolved: true };
  }
  return { conflict: true, resolved: false };
}

async function waitForInSync(user, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const inSync = await user.page.evaluate(() => {
      const editor = Object.values(globalThis.CKEDITOR?.instances || {}).find((x) => x?.editable?.()?.$);
      const realtime = editor?._realtime?.editor;
      try {
        return !!realtime?._isContentInSync?.();
      } catch {
        return false;
      }
    }).catch(() => false);
    if (inSync) {
      return true;
    }
    await sleep(250);
  }
  return false;
}

// A manual save can be postponed by the editor when the content is not yet
// synchronized (the fork deliberately refuses to submit stale content). A real
// user just presses Ctrl+S again, so we do the same a few times before giving up.
async function attemptSave(user) {
  const before = await restContent(user.page, REF);
  await user.page.keyboard.press('Control+s');

  let conflict = false;
  let leftEdit = false;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    await sleep(400);
    if (await user.page.locator('#previewDiffModal:visible').count()) {
      conflict = true;
      break;
    }
    if (!user.page.url().includes('/bin/edit/')) {
      leftEdit = true;
      break;
    }
    const current = await restContent(user.page, REF).catch(() => null);
    if (current && current.version && current.version !== before.version) {
      // Another collaborator saved meanwhile; keep waiting for our own navigation.
    }
  }
  let resolved = false;
  if (conflict) {
    ({ resolved } = await handleConflict(user.page));
  }
  const server = await restContent(user.page, REF);
  const submitted = leftEdit || resolved || server.version !== before.version;
  return { conflict, resolved, submitted, versionBefore: before.version, server };
}

async function saveAndCheck(user, index) {
  await waitForInSync(user, 10000);

  const saveStartedAt = Date.now();
  let attempt = await attemptSave(user);
  let attempts = 1;
  while (!attempt.submitted && !attempt.conflict && attempts < 3) {
    log(`user ${index + 1}: save not submitted (content still syncing), retrying (${attempts + 1}/3)`);
    await sleep(2500);
    await waitForInSync(user, 6000);
    attempt = await attemptSave(user);
    attempts++;
  }

  if (!attempt.submitted && !(await sessionAlive(user.page, BASE, REF))) {
    // A stale/expired session makes every save fail silently (HTTP 401) without
    // touching the version. That is an environment problem, not a product bug, so
    // renew the session and reopen the editors instead of reporting lost content.
    record('session-expired', { user: index + 1 });
    log(`user ${index + 1}: session expired (save got 401) -> renewing session and reopening editors`);
    cookie = await refreshCookie(allUsers, args, BASE);
    for (const other of allUsers) {
      try {
        await openEditorOn(other.page, BASE, REF);
      } catch (error) {
        record('reopen-after-relogin-error', { user: other.index + 1, message: error.message.slice(0, 200) });
      }
    }
    await waitForInSync(user, 8000);
    attempt = await attemptSave(user);
    attempts++;
  }

  if (!attempt.submitted) {
    const notes = await user.page.locator('.notification, .xnotification, .toast, .alert')
      .allInnerTexts().catch(() => []);
    record('save-not-submitted', {
      user: index + 1,
      url: user.page.url(),
      attempts,
      notifications: notes.map((note) => note.trim()).filter(Boolean).slice(0, 3)
    });
    log(`user ${index + 1}: save NOT submitted after ${attempts} attempts ` +
      `(notifications: ${JSON.stringify(notes.map((note) => note.trim()).filter(Boolean).slice(0, 2))})`);
  }

  const server = attempt.server;
  const expected = journal.filter((entry) => entry.typedAt < saveStartedAt - GRACE_MS);
  const missing = expected.filter((entry) => !server.content.includes(entry.word));
  const checkpoint = {
    saveRound: checkpoints.length + 1,
    user: index + 1,
    at: new Date().toISOString(),
    elapsedMs: Date.now() - startedAt,
    version: server.version,
    submitted: attempt.submitted,
    attempts,
    conflict: attempt.conflict,
    resolved: attempt.resolved,
    expected: expected.length,
    missing: missing.map((entry) => entry.word)
  };
  checkpoints.push(checkpoint);
  writeSnapshot(OUT_DIR);
  if (missing.length > 0) {
    log(`user ${index + 1} saved v${server.version}: ${missing.length} previously typed words are MISSING ` +
      `(e.g. ${missing.slice(0, 3).map((entry) => entry.word).join(', ')})`);
  } else {
    log(`user ${index + 1} saved v${server.version}${attempt.conflict ? ' (merge conflict resolved)' : ''}: ` +
      `${expected.length} words checked, all present`);
  }
  return checkpoint;
}

async function runUser(user, index) {
  const journalStart = journal.length;
  let seq = 0;
  let nextSaveAt = Date.now() + 25000 + index * 15000 + Math.random() * 5000;

  while (Date.now() < deadline) {
    const word = wordFor(index, ++seq);
    try {
      const positioned = await caretIntoParagraph(user.page, `text.includes('U${index + 1}-START')`);
      if (!positioned) {
        throw new Error(`paragraph U${index + 1}-START not found`);
      }
      await user.page.keyboard.type(`${word} `, { delay: 20 });
    } catch (error) {
      record('typing-error', { user: index + 1, word, message: error.message });
      await sleep(2000);
      try {
        await openEditorOn(user.page, BASE, REF);
      } catch {
        // Keep going; the save loop will notice if the page never recovers.
      }
      continue;
    }
    journal.push({
      word,
      user: index + 1,
      seq,
      typedAt: Date.now(),
      elapsedMs: Date.now() - startedAt,
      saveRound: checkpoints.length
    });

    if (Date.now() >= nextSaveAt && Date.now() < deadline - 12000) {
      await saveAndCheck(user, index);
      try {
        await openEditorOn(user.page, BASE, REF);
      } catch (error) {
        record('reopen-error', { user: index + 1, message: error.message });
      }
      nextSaveAt = Date.now() + SAVE_EVERY_MS * (0.85 + Math.random() * 0.3);
    }
    await sleep(randomPause());
  }

  // Final save so this user's last words are persisted too.
  await saveAndCheck(user, index);
  log(`user ${index + 1} finished: ${journal.length - journalStart} words typed, ` +
    `${checkpoints.filter((checkpoint) => checkpoint.user === index + 1).length} saves`);
}

try {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const users = allUsers;
  for (let i = 0; i < USERS; i++) {
    const user = await newUser(browser, cookie, BASE, REF, i);
    users.push(user);
  }
  const paragraphs = Array.from({ length: USERS }, (_, i) => `<p>U${i + 1}-START</p>`).join('');
  const prepared = await setPageContent(users, REF, paragraphs);
  // Saving the reset content leaves the first user on the view page and leaves the
  // others with a stale editor session, so everyone must re-enter the edit page.
  await reopenEditors(users, BASE, REF);
  log(`ready: ${USERS} users, page ${REF} (v${prepared.version}), duration ${Math.round(DURATION_MS / 1000)}s`);

  await Promise.all(users.map((user, index) => runUser(user, index)));

  // Final server state + a fresh editor session (proves a newcomer sees the same content).
  let finalServer = { version: null, content: '' };
  let freshState = { text: '' };
  for (let attempt = 0; attempt < 3 && finalServer.version === null; attempt++) {
    try {
      finalServer = await restContent(users[0].page, REF);
    } catch (error) {
      record('final-read-error', { message: error.message });
      await sleep(2000);
    }
  }
  try {
    const freshContext = await browser.newContext();
    await freshContext.addCookies([{
      name: 'JSESSIONID', value: cookie, domain: new URL(BASE).hostname, path: '/xwiki'
    }]);
    const freshPage = await openEditorOn(await freshContext.newPage(), BASE, REF);
    await sleep(3000);
    freshState = await editorState(freshPage);
    await freshContext.close();
  } catch (error) {
    record('fresh-editor-error', { message: error.message });
    log(`fresh editor check skipped: ${error.message.split('\n')[0]}`);
  }

  const missing = journal.filter((entry) => !finalServer.content.includes(entry.word));
  const duplicated = journal
    .map((entry) => ({ ...entry, occurrences: finalServer.content.split(entry.word).length - 1 }))
    .filter((entry) => entry.occurrences > 1);
  const missingInFresh = journal.filter((entry) => !freshState.text.includes(entry.word));
  const consoleErrors = users.flatMap((user) => user.errors);

  // Enrich every journal entry with its final status so the report doubles as a
  // checklist: search for a word, see who typed it, when, and whether it survived.
  const missingSet = new Set(missing.map((entry) => entry.word));
  const occurrences = new Map();
  for (const entry of journal) {
    occurrences.set(entry.word, finalServer.content.split(entry.word).length - 1);
  }
  for (const entry of journal) {
    entry.presentOnServer = !missingSet.has(entry.word);
    entry.occurrences = occurrences.get(entry.word) || 0;
  }

  const perUser = [];
  for (let i = 0; i < USERS; i++) {
    const own = journal.filter((entry) => entry.user === i + 1);
    perUser.push({
      user: i + 1,
      typed: own.length,
      missing: missing.filter((entry) => entry.user === i + 1).length,
      duplicated: duplicated.filter((entry) => entry.user === i + 1).length
    });
  }

  const report = {
    runId: RUN_ID,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    url: BASE,
    ref: REF,
    users: USERS,
    durationMs: Date.now() - startedAt,
    saveEveryMs: SAVE_EVERY_MS,
    finalVersion: finalServer.version,
    typed: journal.length,
    saves: checkpoints.length,
    conflicts: checkpoints.filter((checkpoint) => checkpoint.conflict).length,
    missing: missing.map(({ word, user, seq, elapsedMs }) => ({ word, user, seq, elapsedMs })),
    duplicated: duplicated.map(({ word, user, seq, occurrences }) => ({ word, user, seq, occurrences })),
    missingInFreshEditor: missingInFresh.map(({ word, user }) => ({ word, user })),
    consoleErrors,
    perUser,
    journal,
    checkpoints,
    events
  };
  writeSnapshot(OUT_DIR, {
    finished: true,
    finalVersion: finalServer.version,
    missing: missing.map(({ word, user, seq }) => ({ word, user, seq })),
    duplicated: duplicated.map(({ word, user, seq, occurrences }) => ({ word, user, seq, occurrences }))
  });
  const outFile = path.join(OUT_DIR, `soak-${RUN_ID}.json`);
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));

  const csvFile = path.join(OUT_DIR, `soak-${RUN_ID}.csv`);
  const csv = ['user,seq,word,elapsed_ms,present_on_server,occurrences']
    .concat(journal.map((entry) => [
      entry.user, entry.seq, entry.word, entry.elapsedMs, entry.presentOnServer, entry.occurrences
    ].join(',')))
    .join('\n');
  fs.writeFileSync(csvFile, csv);

  results.push({
    name: 'every typed word is persisted on the server',
    passed: missing.length === 0,
    details: { typed: journal.length, missing: missing.length }
  });
  results.push({
    name: 'no duplicated content',
    passed: duplicated.length === 0,
    details: { duplicated: duplicated.length }
  });
  results.push({
    name: 'a fresh editor sees the saved content',
    passed: missingInFresh.length === 0,
    details: { missing: missingInFresh.length }
  });
  results.push({
    name: 'no merge errors in the browser console',
    passed: consoleErrors.length === 0,
    details: { errors: consoleErrors.slice(0, 5), count: consoleErrors.length }
  });

  console.log('');
  console.log(`[soak] ${Math.round((Date.now() - startedAt) / 1000)}s, ${journal.length} words, ` +
    `${checkpoints.length} saves, ${checkpoints.filter((c) => c.conflict).length} conflicts, ` +
    `final v${finalServer.version}`);
  console.log(`[soak] per user: ${JSON.stringify(perUser)}`);
  console.log(`[soak] report: ${outFile}`);
  console.log(`[soak] checklist: ${csvFile}`);
  process.exitCode = summarize(results);
} finally {
  await browser.close();
}
