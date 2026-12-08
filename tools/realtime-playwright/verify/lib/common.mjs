// Shared helpers for the manual verification scripts (chars / ime / save).
// Kept dependency-free apart from Playwright, so it runs the same on macOS,
// Linux and Windows.

import crypto from 'node:crypto';
import fs from 'node:fs';

export function parseArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      continue;
    }
    const name = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      args[name] = true;
    } else {
      args[name] = next;
      i++;
    }
  }
  return args;
}

export function fail(message) {
  console.error(`[ERROR] ${message}`);
  process.exit(1);
}

export function readOaKey(xwikiCfg) {
  if (!xwikiCfg) {
    return '';
  }
  try {
    const content = fs.readFileSync(xwikiCfg, 'utf8');
    return content.match(/^xwiki\.authentication\.oa\.key\s*=\s*(.+?)\s*$/m)?.[1]?.trim() || '';
  } catch (error) {
    fail(`Cannot read xwiki.cfg "${xwikiCfg}": ${error.message}`);
  }
}

/**
 * Resolve a JSESSIONID cookie:
 *  - --cookie directly, or
 *  - sign in through /oa-login with --oa-key / --xwiki-cfg / XWIKI_OA_KEY and --login.
 */
export async function resolveCookie(args) {
  if (args.cookie) {
    return args.cookie;
  }
  const login = args.login || 'PerfUser1';
  const key = args['oa-key'] || process.env.XWIKI_OA_KEY || readOaKey(args['xwiki-cfg']);
  if (!key) {
    fail('No credentials. Pass --cookie <JSESSIONID>, or --oa-key <key>, or --xwiki-cfg <path to xwiki.cfg>.');
  }
  const pid = args['oa-pid'] || 'realtime-verify';
  const timestamp = String(Date.now());
  const sign = crypto.createHash('md5').update(pid + login + timestamp + key).digest('hex');
  const url = `${args.url}/oa-login?pid=${encodeURIComponent(pid)}` +
    `&userLoginId=${encodeURIComponent(login)}&timestamp=${timestamp}&sign=${sign}`;

  const response = await fetch(url, { redirect: 'manual' });
  const body = response.status === 200 ? await response.text() : '';
  if (/签名校验失败|缺少必填参数|密钥未设置|系统配置错误|不存在/.test(body)) {
    fail(`OA login failed for "${login}": ${body.replace(/<[^>]+>/g, ' ').trim().slice(0, 160)}`);
  }
  const setCookie = response.headers.get('set-cookie') || '';
  const cookie = setCookie.match(/JSESSIONID=([^;]+)/)?.[1];
  if (!cookie) {
    fail(`OA login returned HTTP ${response.status} without a JSESSIONID cookie. ` +
      'Check the --url (it must include the /xwiki context path).');
  }
  return cookie;
}

export async function restContent(page, ref) {
  const [space, pageName] = ref.split('/');
  return page.evaluate(async ([sp, pg]) => {
    const response = await fetch(`/xwiki/rest/wikis/xwiki/spaces/${sp}/pages/${pg}?media=json`,
      { headers: { Accept: 'application/json' }, credentials: 'include' });
    if (!response.ok) {
      return { status: response.status, content: '', version: null };
    }
    const json = await response.json();
    return { status: response.status, content: json.content ?? '', version: json.version ?? null };
  }, [space, pageName]);
}

const EDITOR_READY = () => Object.values(globalThis.CKEDITOR?.instances || {})
  .some(instance => instance?.editable?.()?.$);
const REALTIME_CONNECTED = () => Object.values(globalThis.CKEDITOR?.instances || {})
  .some(instance => instance?._realtime?.editor?._connection?.status === 2);

export async function openEditorOn(page, base, ref) {
  page.setDefaultTimeout(120000);
  await page.goto(`${base}/bin/edit/${ref}?editor=wysiwyg`, { waitUntil: 'domcontentloaded' });
  if (page.url().includes('/bin/login/')) {
    const error = new Error('SESSION_EXPIRED: the edit page redirected to the login page');
    error.code = 'SESSION_EXPIRED';
    throw error;
  }
  await page.waitForFunction(EDITOR_READY, null, { timeout: 120000 });
  await page.waitForFunction(REALTIME_CONNECTED, null, { timeout: 120000 });
  return page;
}

export async function openEditor(context, base, ref) {
  return openEditorOn(await context.newPage(), base, ref);
}

/** Saving leaves the edit mode, so re-enter it for every user before the next phase. */
export async function reopenEditors(users, base, ref) {
  for (const user of users) {
    await openEditorOn(user.page, base, ref);
  }
}

export async function newUser(browser, cookie, base, ref, index) {
  const context = await browser.newContext();
  await context.addCookies([{ name: 'JSESSIONID', value: cookie, domain: new URL(base).hostname, path: '/xwiki' }]);
  const page = await openEditor(context, base, ref);
  const errors = [];
  page.on('console', message => {
    const text = message.text();
    if (/Failed to perform 3-way merge|Unexpected .*content|IndexSizeError/i.test(text)) {
      errors.push(text.slice(0, 200));
    }
  });
  return { index, context, page, errors };
}

export async function setPageContent(users, ref, html) {
  const page = users[0].page;
  await page.evaluate(content => {
    const editor = Object.values(globalThis.CKEDITOR.instances).find(x => x?.editable?.()?.$);
    editor.setData(content);
    editor.fire('change');
  }, html);
  await page.waitForTimeout(1500);
  // The "save & view" input is hidden behind the toolbar widget, so trigger the
  // same click the UI does instead of relying on visibility.
  await page.evaluate(() => {
    const button = document.querySelector('input[name="action_save"], button[name="action_save"]');
    button?.click();
  });
  await page.waitForTimeout(8000);
  return restContent(page, ref);
}

export function caretIntoParagraph(page, matcher) {
  return page.evaluate(predicate => {
    const editor = Object.values(globalThis.CKEDITOR.instances).find(x => x?.editable?.()?.$);
    const doc = editor.document.$;
    // eslint-disable-next-line no-new-func
    const matches = new Function('text', `return ${predicate}`);
    const target = [...doc.querySelectorAll('p')].find(paragraph => matches(paragraph.textContent));
    if (!target) {
      return false;
    }
    editor.focus();
    const range = doc.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    const selection = doc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }, matcher);
}

export function caretToDocEnd(page) {
  return page.evaluate(() => {
    const editor = Object.values(CKEDITOR.instances).find(x => x?.editable?.()?.$);
    const doc = editor.document.$;
    const paragraphs = [...doc.querySelectorAll('p')];
    const target = paragraphs[paragraphs.length - 1] || editor.editable().$;
    editor.focus();
    const range = doc.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    const selection = doc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
}

export async function editorState(page) {
  return page.evaluate(() => {
    const editor = Object.values(CKEDITOR.instances).find(x => x?.editable?.()?.$);
    const realtime = editor?._realtime?.editor;
    return {
      text: editor.getData().replace(/<[^>]+>/g, ' '),
      chainpad: realtime?._connection?.chainpad?.getUserDoc?.() || '',
      status: realtime?._connection?.status,
      previousVersion: document.querySelector('[name=previousVersion]')?.value
    };
  });
}

export function summarize(results) {
  const failed = results.filter(result => !result.passed);
  console.log('');
  console.log('==================== SUMMARY ====================');
  for (const result of results) {
    console.log(`${result.passed ? 'PASS' : 'FAIL'}  ${result.name}  ${JSON.stringify(result.details)}`);
  }
  console.log(`${results.length - failed.length}/${results.length} passed`);
  console.log('=================================================');
  return failed.length === 0 ? 0 : 1;
}

/** True when the page can still reach an authenticated edit page. */
export async function sessionAlive(page, base, ref) {
  const status = await page.evaluate(async url => {
    const response = await fetch(url, { credentials: 'include', redirect: 'manual' });
    return response.status;
  }, `${base}/bin/edit/${ref}?editor=wysiwyg`).catch(() => 0);
  return status === 200;
}

/** Refresh the session cookie and apply it to every context. */
export async function refreshCookie(users, args, base) {
  const cookie = await resolveCookie({ ...args, url: base });
  for (const user of users) {
    await user.context.addCookies([{
      name: 'JSESSIONID', value: cookie, domain: new URL(base).hostname, path: '/xwiki'
    }]);
  }
  return cookie;
}
