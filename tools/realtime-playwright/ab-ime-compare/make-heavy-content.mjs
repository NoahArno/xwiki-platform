// Generate the HTML used by the heavy page test (~94 KB): 80 sections, each with a heading, a
// paragraph and a 4x4 table. Write it to a file and pass it to prepare.mjs with --content-file.
//
// Usage: node make-heavy-content.mjs /tmp/ab/heavy.html [sections]
import fs from 'node:fs';

const out = process.argv[2] || '/tmp/ab/heavy.html';
const sections = Number(process.argv[3] || 80);
const parts = [];
for (let i = 1; i <= sections; i++) {
  parts.push(`<h2>第${i}节 性能测试小节</h2>`);
  parts.push('<p>' + '这是用于测试大页面多人协同编辑的正文段落，包含中文、英文 mixed content 与标点。'.repeat(6) + '</p>');
  const rows = [];
  for (let r = 0; r < 4; r++) {
    const cells = Array.from({length: 4}, (_, c) => `<td>单元格 ${i}-${r}-${c}</td>`).join('');
    rows.push(`<tr>${cells}</tr>`);
  }
  parts.push('<table><tbody>' + rows.join('') + '</tbody></table>');
}
const html = parts.join('');
fs.writeFileSync(out, html);
console.log(`wrote ${out}: ${Buffer.byteLength(html)} bytes, ${sections} sections`);
