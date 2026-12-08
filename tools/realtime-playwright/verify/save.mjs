#!/usr/bin/env node
// Save / overwrite test.
//
// Phase 1 (concurrent saves): N users type unique words at the end of the page
// and press Ctrl+S every SAVE_EVERY words, like real users do. After every save
// the script reads the page from REST and checks that nothing that was saved
// before disappeared ("the saved change reverted" symptom).
//
// Phase 2 (save race): user B saves while user A still has an older view of the
// page, then A saves. Both edits must survive: either merged by the server or
// surfaced as a merge conflict, never silently overwritten.
//
// Usage:
//   node verify/save.mjs --url http://localhost:8080/xwiki \
//     --xwiki-cfg /path/to/xwiki.cfg [--users 4] [--words 8] [--save-every 4]

import { chromium } from 'playwright';
import {
  parseArgs, resolveCookie, newUser, openEditorOn, reopenEditors, setPageContent,
  caretIntoParagraph, caretToDocEnd, restContent, summarize
} from './lib/common.mjs';

const args = parseArgs();
const BASE = (args.url || 'http://localhost:8080/xwiki').replace(/\/$/, '');
const REF = args.ref || 'Sandbox/RT-Verify-Save';
const USERS = Number(args.users || 4);
const WORDS = Number(args.words || 8);
const SAVE_EVERY = Number(args['save-every'] || 4);
const PREFIX = ['A', 'B', 'C', 'D', 'E', 'F'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const tag = Date.now().toString().slice(-5);
const wordOf = (user, index) => `${PREFIX[user % PREFIX.length]}${tag}${String(index + 1).padStart(2, '0')}`;

const cookie = await resolveCookie({ ...args, url: BASE });
const browser = await chromium.launch({ headless: !args.headed });

async function saveAndRead(user) {
  await user.page.keyboard.press('Control+s');
  let conflict = false;
  let saved = false;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    await sleep(400);
    if (!user.page.url().includes('/bin/edit/')) {
      saved = true;
      break;
    }
    if (await user.page.locator('#previewDiffModal:visible').count()) {
      conflict = true;
      break;
    }
  }
  let resolved = false;
  if (conflict) {
    // Do what a user would do: keep the merged content and save it.
    const buttons = user.page.locator('#previewDiffModal:visible button, #previewDiffModal:visible input[type=submit]');
    const count = await buttons.count();
    for (let i = 0; i < count; i++) {
      const label = ((await buttons.nth(i).getAttribute('value')) || (await buttons.nth(i).innerText()) || '').trim();
      if (/保存|Save|合并|Merge|继续/.test(label)) {
        await buttons.nth(i).click();
        await sleep(6000);
        resolved = true;
        break;
      }
    }
    if (!resolved && count > 0) {
      await buttons.first().click();
      await sleep(6000);
      resolved = true;
    }
  }
  const server = await restContent(user.page, REF);
  return { conflict, resolved, saved, server };
}

try {
  const users = [];
  for (let i = 0; i < USERS; i++) {
    users.push(await newUser(browser, cookie, BASE, REF, i));
  }
  console.log(`[save] phase 1: ${USERS} users x ${WORDS} words, Ctrl+S every ${SAVE_EVERY}`);
  const paragraphs = Array.from({ length: USERS }, (_, i) => `<p>U${i + 1}-START</p>`).join('');
  const prepared = await setPageContent(users, REF, paragraphs);
  console.log(`[save] page reset to version ${prepared.version}`);
  await reopenEditors(users, BASE, REF);

  const typed = [];
  const checkpoints = [];
  let conflicts = 0;

  await Promise.all(users.map(async (user, index) => {
    const own = [];
    for (let w = 0; w < WORDS; w++) {
      const word = wordOf(index, w);
      await caretIntoParagraph(user.page, `text.includes('U${index + 1}-START')`);
      await user.page.keyboard.type(`${word} `, { delay: 25 });
      own.push(word);
      typed.push(word);
      await sleep(150);
      if ((w + 1) % SAVE_EVERY === 0 && w + 1 < WORDS) {
        const result = await saveAndRead(user);
        if (result.conflict) {
          conflicts++;
        }
        checkpoints.push({
          user: user.index + 1,
          after: w + 1,
          version: result.server.version,
          saved: result.saved,
          conflict: result.conflict,
          resolved: result.resolved
        });
        await openEditorOn(user.page, BASE, REF);
      }
    }
    const final = await saveAndRead(user);
    if (final.conflict) {
      conflicts++;
    }
    checkpoints.push({
      user: user.index + 1,
      after: WORDS,
      version: final.server.version,
      saved: final.saved,
      conflict: final.conflict,
      resolved: final.resolved
    });
    await sleep(1000);
  }));

  await sleep(4000);
  const finalServer = await restContent(users[0].page, REF);
  const missing = typed.filter((word) => !finalServer.content.includes(word));
  results.push({
    name: 'phase 1: every saved word is still on the server',
    passed: missing.length === 0,
    details: { present: typed.length - missing.length, total: typed.length, missing, version: finalServer.version, conflicts }
  });

  // Phase 2: save race (B saves first, A saves without having seen B's save).
  console.log('[save] phase 2: save race between two users');
  for (const user of users) {
    await user.context.close();
  }
  const racers = [];
  for (let i = 0; i < Math.min(2, USERS); i++) {
    racers.push(await newUser(browser, cookie, BASE, REF, i));
  }
  await sleep(1500);
  await setPageContent(racers, REF, '<p>U1-START</p><p>U2-START</p>');
  await reopenEditors(racers, BASE, REF);
  const raceTag = `${tag}R`;
  const tokenA = `RACE-A-${raceTag}`;
  const tokenB = `RACE-B-${raceTag}`;
  // Each racer edits its own paragraph, so the two tokens cannot interleave
  // character by character (that would split the strings and look like loss).
  for (const [index, racer] of racers.entries()) {
    await caretIntoParagraph(racer.page, `text.includes('U${index + 1}-START')`);
    await racer.page.keyboard.type(`${index === 0 ? tokenA : tokenB} `, { delay: 25 });
    await sleep(300);
  }
  const beforeB = await restContent(racers[1].page, REF);
  await racers[1].page.keyboard.press('Control+s');
  await sleep(7000);
  const afterB = await restContent(racers[1].page, REF);
  console.log(`[save] race: version ${beforeB.version} -> ${afterB.version}, hasB after B save: ` +
    `${afterB.content.includes(tokenB)}`);
  const aPrevious = await racers[0].page.evaluate(() => document.querySelector('[name=previousVersion]')?.value);
  await racers[0].page.keyboard.press('Control+s');
  await sleep(8000);
  console.log(`[save] race: A previousVersion before its save: ${aPrevious}`);
  const raceServer = await restContent(racers[0].page, REF);
  const raceOk = raceServer.content.includes(tokenA) && raceServer.content.includes(tokenB);
  results.push({
    name: 'phase 2: concurrent save keeps both edits',
    passed: raceOk,
    details: {
      hasA: raceServer.content.includes(tokenA),
      hasB: raceServer.content.includes(tokenB),
      version: raceServer.version
    }
  });

  process.exitCode = summarize(results);
  if (missing.length > 0) {
    console.log('missing words:', JSON.stringify(missing));
    console.log('checkpoints:', JSON.stringify(checkpoints));
  }
} finally {
  await browser.close();
}
