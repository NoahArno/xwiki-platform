#!/usr/bin/env node
// Same-paragraph character counting test.
//
// Every user types the SAME character N times at the end of the same paragraph.
// Counting characters (instead of looking for whole words) makes the result
// independent of how the concurrent insertions interleave, so a missing count
// means real loss and not just "the words got interleaved".
//
// Usage:
//   node verify/chars.mjs --url http://localhost:8080/xwiki \
//     --xwiki-cfg /path/to/xwiki.cfg [--users 4] [--chars 20] [--headed]

import { chromium } from 'playwright';
import {
  parseArgs, resolveCookie, newUser, reopenEditors, setPageContent, caretToDocEnd, editorState, summarize
} from './lib/common.mjs';

const args = parseArgs();
const BASE = (args.url || 'http://localhost:8080/xwiki').replace(/\/$/, '');
const REF = args.ref || 'Sandbox/RT-Verify-Chars';
const USERS = Number(args.users || 4);
const CHARS = Number(args.chars || 20);
const PAUSE = Number(args.pause || 80);
const ALPHABET = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cookie = await resolveCookie({ ...args, url: BASE });
const browser = await chromium.launch({ headless: !args.headed });
const results = [];

try {
  const users = [];
  for (let i = 0; i < USERS; i++) {
    users.push(await newUser(browser, cookie, BASE, REF, i));
  }
  console.log(`[chars] ${USERS} users, ${CHARS} characters each, page ${REF}`);

  const prepared = await setPageContent(users, REF, '<p>VERIFY-CHARS</p>');
  console.log(`[chars] page reset to version ${prepared.version}`);
  await reopenEditors(users, BASE, REF);

  const cdp = [];
  for (const user of users) {
    cdp.push(await user.context.newCDPSession(user.page));
  }

  const started = Date.now();
  await Promise.all(users.map(async (user, index) => {
    const char = ALPHABET[index % ALPHABET.length];
    for (let k = 0; k < CHARS; k++) {
      await caretToDocEnd(user.page);
      await cdp[index].send('Input.imeSetComposition', { text: 'ce', selectionStart: 2, selectionEnd: 2 });
      await sleep(40 + Math.random() * 40);
      await cdp[index].send('Input.insertText', { text: char });
      await sleep(PAUSE);
    }
  }));
  const typingMs = Date.now() - started;
  await sleep(4000);

  const first = await editorState(users[0].page);
  console.log(`[chars] typing finished in ${typingMs}ms`);

  for (const user of users) {
    const state = await editorState(user.page);
    const counts = {};
    for (let i = 0; i < USERS; i++) {
      const char = ALPHABET[i % ALPHABET.length];
      counts[char] = {
        dom: [...state.text].filter((c) => c === char).length,
        chainpad: [...state.chainpad].filter((c) => c === char).length,
        expected: CHARS
      };
    }
    const ok = Object.values(counts).every((c) => c.dom === c.expected && c.chainpad === c.expected);
    results.push({
      name: `U${user.index + 1} keeps all typed characters`,
      passed: ok && user.errors.length === 0,
      details: { counts, status: state.status, errors: user.errors }
    });
  }

  const status = summarize(results);
  process.exitCode = status;
} finally {
  await browser.close();
}
