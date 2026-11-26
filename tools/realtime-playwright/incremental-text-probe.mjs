import { chromium } from 'playwright';

// ---------------------------------------------------------------------------
// Feasibility probe for the incremental text channel (see
// docs/20261125update/实时协作增量文本通道-设计与灰度方案.md).
//
// It measures, on a real edit page:
//   1. the cost of the current full serialization (getHyperJSON({force:true}));
//   2. the cost of the "model update" alternative (JSON.parse + mutate + sortify);
//   3. the cost of a full remote apply (setHyperJSON) for a text-only change and for a structural change;
//   4. whether every text leaf of the HyperJSON tree maps 1:1 to a DOM text node (child index path).
//
// Usage:
//   node incremental-text-probe.mjs --cookie <JSESSIONID> [--ref Sandbox/Page] [--samples 5]
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : fallback;
};

const COOKIE = arg('cookie');
const REF = arg('ref', 'Sandbox/AB-Heavy');
const SAMPLES = Number(arg('samples', 5));
const URL = `http://localhost:8080/xwiki/bin/edit/${REF}?editor=wysiwyg`;

if (!COOKIE) {
  console.error('Missing --cookie <JSESSIONID>');
  process.exit(1);
}

const browser = await chromium.launch({headless: true});
const context = await browser.newContext();
await context.addCookies([{name: 'JSESSIONID', value: COOKIE, domain: 'localhost', path: '/xwiki'}]);
const page = await context.newPage();
page.setDefaultTimeout(120000);
await page.goto(URL, {waitUntil: 'domcontentloaded'});
await page.waitForFunction(() => Object.values(globalThis.CKEDITOR?.instances || {}).some(i => i?.editable?.()?.$));
await page.waitForTimeout(5000);

const result = await page.evaluate(async ({samples}) => {
  const ed = Object.values(CKEDITOR.instances).find(i => i?.editable?.()?.$);
  const pe = ed._realtime.editor._patchedEditor;
  const sortify = globalThis.JSONSortify || await new Promise(resolve => require(['json.sortify'], resolve));
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return +sorted[Math.floor(sorted.length / 2)].toFixed(2);
  };
  const time = (fn, n) => {
    const values = [];
    for (let i = 0; i < n; i++) {
      const start = performance.now();
      fn();
      values.push(performance.now() - start);
    }
    return median(values);
  };

  const content = pe.getHyperJSON({force: true});
  const model = JSON.parse(content);
  const root = ed.editable().$;

  // Resolve a HyperJSON child index path to the corresponding DOM node. The HyperJSON tree is an array based tree:
  // [TAG, attributes, children], where a text node is a plain string in the children array.
  const resolve = path => path.reduce((node, index) => node?.childNodes?.[index], root);

  // Collect the text leaves (path + value).
  const leaves = [];
  const walk = (node, path) => {
    if (!Array.isArray(node)) {
      return;
    }
    const children = node[2];
    if (!Array.isArray(children)) {
      return;
    }
    children.forEach((child, index) => {
      if (typeof child === 'string') {
        leaves.push({path: [...path, index], value: child});
      } else {
        walk(child, [...path, index]);
      }
    });
  };
  walk(model, []);

  // Verify the 1:1 mapping between the text leaves and the DOM text nodes.
  let identical = 0, different = 0, notText = 0;
  const mismatches = [];
  leaves.forEach(leaf => {
    const node = resolve(leaf.path);
    if (!node || node.nodeType !== Node.TEXT_NODE) {
      notText++;
      return;
    }
    if (node.nodeValue === leaf.value) {
      identical++;
    } else {
      different++;
      if (mismatches.length < 5) {
        mismatches.push({path: leaf.path, dom: node.nodeValue.slice(0, 40), hyperjson: leaf.value.slice(0, 40)});
      }
    }
  });

  const setLeaf = (tree, path, value) => {
    let node = tree;
    for (let i = 0; i < path.length - 1; i++) {
      node = node[2][path[i]];
    }
    node[2][path.at(-1)] = value;
  };

  const target = leaves.find(leaf => leaf.value.length > 30) || leaves[0];
  const textModel = JSON.parse(content);
  setLeaf(textModel, target.path, target.value + '远端输入的字符。');
  const textContent = sortify(textModel);

  const structuralModel = JSON.parse(content);
  structuralModel[2].push(['P', {}, ['新增段落']]);
  const structuralContent = sortify(structuralModel);

  // Direct DOM update of one text node (what the fast path would do).
  const domTarget = resolve(target.path);
  const directUpdate = time(() => {
    const old = domTarget.nodeValue;
    domTarget.nodeValue = target.value + 'x';
    domTarget.nodeValue = old;
  }, samples * 20);

  // Model update without serializing the DOM.
  const modelUpdate = time(() => {
    const copy = JSON.parse(content);
    setLeaf(copy, target.path, target.value + 'x');
    sortify(copy);
  }, samples * 4);

  // Measure the incremental path itself (what the editor uses when it receives a remote text change).
  const fastPathTimes = [];
  for (let i = 0; i < samples; i++) {
    let start = performance.now();
    const applied = pe.tryApplyTextOnlyChange(content, textContent);
    fastPathTimes.push(+(performance.now() - start).toFixed(2));
    if (!applied) {
      fastPathTimes.push(-1);
      break;
    }
    // Restore the DOM to the original content for the next sample.
    pe.invalidateCache();
    await pe.setHyperJSON(content);
  }

  const applyTimes = {text: [], structural: []};
  for (let i = 0; i < samples; i++) {
    let start = performance.now();
    await pe.setHyperJSON(textContent);
    applyTimes.text.push(+(performance.now() - start).toFixed(1));
    start = performance.now();
    await pe.setHyperJSON(content);
    applyTimes.text.push(+(performance.now() - start).toFixed(1));
  }
  for (let i = 0; i < Math.max(2, Math.ceil(samples / 2)); i++) {
    let start = performance.now();
    await pe.setHyperJSON(structuralContent);
    applyTimes.structural.push(+(performance.now() - start).toFixed(1));
    start = performance.now();
    await pe.setHyperJSON(content);
    applyTimes.structural.push(+(performance.now() - start).toFixed(1));
  }

  return {
    hyperJSONLength: content.length,
    textLeaves: leaves.length,
    mapping: {identical, different, notText, mismatches},
    costs: {
      fullSerialize: time(() => pe.getHyperJSON({force: true}), samples),
      modelUpdate,
      directDomUpdate: directUpdate,
      incrementalText: fastPathTimes,
      remoteApplyText: applyTimes.text,
      remoteApplyStructural: applyTimes.structural
    },
    textDiffOps: ChainPad.Diff.diff(content, textContent).length
  };
}, {samples: SAMPLES});

console.log(JSON.stringify(result, null, 2));
await browser.close();
