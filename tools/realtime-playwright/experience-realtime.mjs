#!/usr/bin/env node
/**
 * 亲自体验协同编辑卡顿的辅助脚本。
 *
 * 启动 N 个无头浏览器用户（默认 3 个），它们登录到同一个 WYSIWYG 编辑页，然后在后台持续输入，
 * 模拟其他协作者。你自己用日常浏览器打开同一个编辑页输入，就能直接感受卡顿。
 *
 * 所有后台用户都不会保存页面；停止脚本（Ctrl+C）后它们的编辑会话就结束。
 *
 * 本地 OA SSO 登录需要签名密钥，脚本不会内置密钥。可以：
 *   1. export XWIKI_OA_KEY='...'，或
 *   2. 通过 --xwiki-cfg 指向本地 xwiki.cfg，让脚本自己读取其中的
 *      xwiki.authentication.oa.key
 *
 * 示例：
 *   node experience-realtime.mjs --users 4 --xwiki-cfg /path/to/xwiki.cfg
 *   node experience-realtime.mjs --users 6 --ime --min-pause 200 --max-pause 800
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline/promises';
import { chromium } from 'playwright';

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`需要 Node.js >= 20 才能运行 Playwright（当前 ${process.version}）。`);
  process.exit(1);
}

function getArg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}

function getNumberArg(name, fallback) {
  const value = Number(getArg(name, fallback));
  return Number.isFinite(value) ? value : fallback;
}

const config = {
  url: getArg('--url', 'http://localhost:8080/xwiki/bin/edit/Sandbox/RealtimePerf?editor=wysiwyg'),
  users: getNumberArg('--users', 3),
  userPrefix: getArg('--user-prefix', 'PerfUser'),
  startUser: getNumberArg('--start-user', 1),
  minPause: getNumberArg('--min-pause', 400),
  maxPause: getNumberArg('--max-pause', 1200),
  startDelay: getNumberArg('--start-delay', 5),
  duration: getNumberArg('--duration', 0),
  autoStart: process.argv.includes('--auto-start'),
  headless: !process.argv.includes('--headed'),
  ime: process.argv.includes('--ime'),
  xwikiCfg: getArg('--xwiki-cfg', process.env.XWIKI_CFG || ''),
  oaKey: process.env.XWIKI_OA_KEY || getArg('--oa-key', '')
};

if (!Number.isInteger(config.users) || config.users < 1) {
  console.error('--users 必须是大于 0 的整数。');
  process.exit(1);
}
if (config.minPause < 0 || config.maxPause < config.minPause) {
  console.error('--min-pause / --max-pause 不合法。');
  process.exit(1);
}

if (!config.oaKey && config.xwikiCfg) {
  try {
    const cfg = fs.readFileSync(config.xwikiCfg, 'utf8');
    const match = cfg.match(/^xwiki\.authentication\.oa\.key\s*=\s*(.+?)\s*$/m);
    config.oaKey = match?.[1] || '';
  } catch (error) {
    console.error(`读取 xwiki.cfg 失败：${error.message}`);
  }
}
if (!config.oaKey) {
  console.error('缺少 OA SSO 密钥。请设置 XWIKI_OA_KEY，或通过 --xwiki-cfg 指定 xwiki.cfg。');
  process.exit(1);
}

const pageURL = new URL(config.url);
const contextPath = pageURL.pathname.split('/bin/')[0] || '/xwiki';
const loginBaseURL = new URL(`${contextPath}/oa-login`, pageURL.origin).toString();
const users = Array.from({ length: config.users }, (_, index) => `${config.userPrefix}${config.startUser + index}`);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const randomBetween = (min, max) => Math.round(min + Math.random() * (max - min));
let stopping = false;
let browser;
let sessions = [];
let startedAt = 0;
let burstCount = 0;
let heartbeat;

function loginURL(user) {
  const pid = 'experience';
  const timestamp = String(Date.now());
  const sign = crypto.createHash('md5').update(pid + user + timestamp + config.oaKey).digest('hex');
  return `${loginBaseURL}?pid=${pid}&userLoginId=${encodeURIComponent(user)}&timestamp=${timestamp}&sign=${sign}`;
}

async function openBackgroundUser(browser, user, index) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !/favicon/.test(message.text())) {
      errors.push(message.text());
    }
  });

  await page.goto(loginURL(user), { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.goto(config.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.realtime-edit-toolbar', { timeout: 60000 });
  await page.waitForFunction(() => globalThis.CKEDITOR?.instances
    && Object.values(CKEDITOR.instances).some(instance => instance?.editable?.()?.$), { timeout: 60000 });
  const connected = await page.evaluate(() => !!document.querySelector('.realtime-edit-toolbar'));
  if (!connected) {
    throw new Error(`${user} 未能加入实时协作会话`);
  }
  await sleep(1500);
  console.log(`[背景 ${index + 1}/${config.users}] ${user} 已加入编辑会话`);
  return { context, page, user, index, errors };
}

async function focusEditor(page) {
  await page.evaluate(() => {
    const editor = Object.values(globalThis.CKEDITOR.instances).find(instance => instance?.editable?.()?.$);
    editor?.focus();
  });
}

async function insertText(page, text) {
  await page.evaluate(value => {
    const editor = Object.values(globalThis.CKEDITOR.instances).find(instance => instance?.editable?.()?.$);
    if (!editor) {
      throw new Error('找不到 CKEditor 实例');
    }
    editor.focus();
    editor.insertText(value);
    editor.fire('change');
  }, text);
}

async function dispatchComposition(page, type) {
  await page.evaluate(eventType => {
    const editor = Object.values(globalThis.CKEDITOR.instances).find(instance => instance?.editable?.()?.$);
    (editor?.document?.$ ?? globalThis.document)
      .dispatchEvent(new CompositionEvent(eventType, { bubbles: true, composed: true }));
  }, type);
}

async function backgroundLoop(session) {
  const marker = ` 背景${session.index + 1}-`;
  let count = 0;
  while (!stopping) {
    try {
      if (config.ime) {
        await dispatchComposition(session.page, 'compositionstart');
        await insertText(session.page, `${marker}中${(count++ % 10) + 1}`);
        await sleep(180);
        await dispatchComposition(session.page, 'compositionend');
      } else {
        await insertText(session.page, `${marker}${(count++ % 10) + 1}`);
      }
      burstCount++;
      await sleep(randomBetween(config.minPause, config.maxPause));
    } catch (error) {
      if (!stopping) {
        console.error(`[背景 ${session.index + 1}] 输入失败：${error.message}`);
        await sleep(1000);
      }
    }
  }
}

async function stopAll() {
  if (stopping) {
    return;
  }
  stopping = true;
  clearInterval(heartbeat);
  console.log('\n正在停止后台用户...');
  await Promise.allSettled(sessions.map(session => session.context.close()));
  if (browser) {
    await browser.close();
  }
  const seconds = startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0;
  console.log(`已停止。运行 ${seconds}s，后台共输入约 ${burstCount} 次。`);
  const allErrors = sessions.flatMap(session => session.errors);
  if (allErrors.length) {
    console.log(`后台页面错误 ${allErrors.length} 条，前 3 条：`);
    allErrors.slice(0, 3).forEach(error => console.log(`  - ${error}`));
  }
}

async function main() {
  console.log('==============================================');
  console.log(' XWiki 协同编辑卡顿体验');
  console.log('==============================================');
  console.log(`页面：${config.url}`);
  console.log(`后台用户：${users.join(', ')}（${config.users} 人）`);
  console.log(`输入模式：${config.ime ? '模拟中文组字' : '普通文本'}，间隔 ${config.minPause}~${config.maxPause}ms`);
  console.log('提示：请用另一个账号打开同一个编辑页，不要用上面这些后台账号。');
  console.log('提示：后台用户不会保存页面；停止脚本后它们就离开会话。');
  console.log('');

  browser = await chromium.launch({
    headless: config.headless,
    args: ['--no-proxy-server', '--no-sandbox']
  });

  try {
    for (let index = 0; index < users.length; index++) {
      sessions.push(await openBackgroundUser(browser, users[index], index));
    }
    await Promise.all(sessions.map(session => focusEditor(session.page)));
    console.log('\n后台用户已全部就绪。');
    console.log(`现在请在自己的浏览器打开：\n  ${config.url}\n并开始输入。`);

    if (config.autoStart) {
      console.log(`\n${config.startDelay}s 后自动开始后台输入...`);
      await sleep(config.startDelay * 1000);
    } else {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      await rl.question('\n准备好后按 Enter 开始后台协同输入（Ctrl+C 结束）...');
      rl.close();
    }

    startedAt = Date.now();
    console.log('后台协同输入已开始，Ctrl+C 结束。');
    heartbeat = setInterval(() => {
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      console.log(`[后台] 已运行 ${seconds}s，累计输入 ${burstCount} 次`);
    }, 5000);
    const loops = sessions.map(session => backgroundLoop(session));

    if (config.duration > 0) {
      setTimeout(() => {
        console.log(`\n已达到 --duration ${config.duration}s，准备停止。`);
        stopAll().catch(error => console.error(error));
      }, config.duration * 1000);
    }

    await Promise.all(loops);
  } finally {
    await stopAll();
  }
}

process.on('SIGINT', () => {
  stopAll().catch(() => process.exit(1));
});

main().catch(error => {
  console.error('FATAL:', error);
  process.exit(1);
});
