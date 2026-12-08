#!/usr/bin/env node
// Chinese IME test: every user edits its own paragraph (U1-START, U2-START, ...)
// and types whole words character by character through a simulated IME
// composition (compositionstart/update -> compositionend). Because each user
// works in a different paragraph, a missing word means real loss rather than
// interleaved characters.
//
// Usage:
//   node verify/ime.mjs --url http://localhost:8080/xwiki \
//     --xwiki-cfg /path/to/xwiki.cfg [--users 4] [--words 8] [--headed]

import { chromium } from 'playwright';
import {
  parseArgs, resolveCookie, newUser, reopenEditors, setPageContent,
  caretIntoParagraph, editorState, summarize
} from './lib/common.mjs';

const args = parseArgs();
const BASE = (args.url || 'http://localhost:8080/xwiki').replace(/\/$/, '');
const REF = args.ref || 'Sandbox/RT-Verify-Ime';
const USERS = Number(args.users || 4);
const WORDS = Number(args.words || 8);
const PAUSE = Number(args.pause || 120);
const PREFIX = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'];
const COMPOSE = 'xyz';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const wordOf = (user, index) => `${PREFIX[user % PREFIX.length]}${String(index + 1).padStart(2, '0')}词`;

const cookie = await resolveCookie({ ...args, url: BASE });
const browser = await chromium.launch({ headless: !args.headed });
const results = [];

try {
  const users = [];
  for (let i = 0; i < USERS; i++) {
    users.push(await newUser(browser, cookie, BASE, REF, i));
  }
  console.log(`[ime] ${USERS} users x ${WORDS} words, page ${REF}`);

  const paragraphs = Array.from({ length: USERS }, (_, i) => `<p>U${i + 1}-START</p>`).join('');
  const prepared = await setPageContent(users, REF, paragraphs);
  console.log(`[ime] page reset to version ${prepared.version}`);
  await reopenEditors(users, BASE, REF);

  const cdps = [];
  for (const user of users) {
    cdps.push(await user.context.newCDPSession(user.page));
  }

  const durations = [];
  const started = Date.now();
  await Promise.all(users.map(async (user, index) => {
    for (let w = 0; w < WORDS; w++) {
      const word = wordOf(index, w);
      const ok = await caretIntoParagraph(user.page, `text.includes('U${index + 1}-START')`);
      if (!ok) {
        throw new Error(`paragraph U${index + 1}-START not found`);
      }
      const wordStart = Date.now();
      for (const char of word) {
        await cdps[index].send('Input.imeSetComposition', {
          text: COMPOSE, selectionStart: COMPOSE.length, selectionEnd: COMPOSE.length
        });
        await sleep(50 + Math.random() * 60);
        await cdps[index].send('Input.insertText', { text: char });
        await sleep(PAUSE);
      }
      await user.page.keyboard.type(' ');
      durations.push(Date.now() - wordStart);
      await sleep(150);
    }
  }));
  const typingMs = Date.now() - started;
  await sleep(4000);
  console.log(`[ime] typing finished in ${typingMs}ms ` +
    `(per word: avg ${Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)}ms, ` +
    `max ${Math.max(...durations)}ms)`);

  const allWords = [];
  for (let u = 0; u < USERS; u++) {
    for (let w = 0; w < WORDS; w++) {
      allWords.push(wordOf(u, w));
    }
  }

  for (const user of users) {
    const state = await editorState(user.page);
    const missing = allWords.filter((word) => !state.text.includes(word));
    const pinyinLeak = state.text.includes(COMPOSE);
    results.push({
      name: `U${user.index + 1} sees all words`,
      passed: missing.length === 0 && !pinyinLeak && user.errors.length === 0,
      details: { present: allWords.length - missing.length, total: allWords.length, missing, pinyinLeak, errors: user.errors }
    });
  }

  process.exitCode = summarize(results);
} finally {
  await browser.close();
}
