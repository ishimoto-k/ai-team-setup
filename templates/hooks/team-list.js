#!/usr/bin/env node
// 助手一覧：チームの役と、助手の定義・今の作業を 1 枚の表で出す。Claude を使わない。
//
// 使い方（作業のフォルダで）：
//   node .claude/hooks/team-list.js            表で出す
//   node .claude/hooks/team-list.js --wide     役ごとに 今・次・待ち を全文で
//   node .claude/hooks/team-list.js --json     JSON で出す
// Claude Code の中では：
//   ! node .claude/hooks/team-list.js          モデルは動かない（出力は会話に残る）
//   「助手一覧」と打つ                          UserPromptSubmit の hook（--hook）が受けて表を見せ、
//                                              モデルには渡さない（会話にも残らない）
//
// 読む物（書かない）：<置き場>/README.md の役の表、.claude/agents/<役>.md の頭、
// tasks/board.md（中・大）か tasks.md（小）。置き場は docs/team か team。
// ai-team-setup の雛形。書き換えずにそのまま置く（直すならスキルの側で）。

'use strict';
const fs = require('fs');
const path = require('path');

const TRIGGER = /^\s*(助手|役)(の)?一覧(\s*(くわしく|詳しく|全部))?\s*$/;

function read(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

function cells(line) {
  const s = line.trim();
  if (!s.startsWith('|')) return null;
  return s.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

function isRule(c) { return /^:?-{3,}/.test(c[0]); }

function findTeam(root) {
  for (const rel of ['docs/team', 'team']) {
    if (read(path.join(root, rel, 'README.md')) !== null) return rel;
  }
  return null;
}

// README の役の表。中・大は §2 の 2 つの表、小は「## 役」の 1 つの表。
function parseRoles(readme) {
  const lines = readme.split('\n');
  const roles = [];
  let inSec = false, kind = '常駐', small = false, head = null;
  for (const l of lines) {
    if (/^## (2|役)/.test(l)) { inSec = true; small = l.startsWith('## 役'); head = null; continue; }
    if (inSec && /^## /.test(l)) break;
    if (!inSec) continue;
    if (/^### /.test(l)) { kind = l.includes('呼び出し') ? '呼び出し' : '常駐'; head = null; continue; }
    const c = cells(l);
    if (!c) continue;
    if (isRule(c)) continue;
    if (c[0] === 'ファイル') { head = c; continue; }
    const m = c[0].match(/\[([^\]]+)\]\(([^)]+)\)/);
    if (!m) continue;
    const file = m[2];
    const name = path.basename(file, '.md');
    const col = (want) => {
      if (!head) return '';
      const i = head.findIndex((h) => h.startsWith(want));
      return i >= 0 && i < c.length ? c[i] : '';
    };
    let k = kind;
    if (small) k = col('常駐').includes('呼び出し') ? '呼び出し' : '常駐';
    if (name === 'lead') k = '進行役';
    if (name === 'advisor') k = '相談役';
    let how = col('動かし方');
    if (!how) how = k === '進行役' && small ? 'このセッション' : '助手';
    roles.push({ name, file, title: plain(c[1] || '').replace(/[（(].*$/, '').trim(), kind: k, how: plain(how), when: plain(col('呼ぶとき') || col('いつ')) });
  }
  return roles;
}

function plain(s) { return s.replace(/\*\*/g, '').replace(/`/g, ''); }

// 役の名前を比べるための形。プログラムは `_` と `-` を別の字として見るので、
// README・作業板・助手の定義のどこかで区切りがずれても同じ役として拾う（大文字も小文字に）。
function key(s) { return String(s).trim().toLowerCase().replace(/_/g, '-'); }

function headOf(t) {
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const h = {};
  if (!m) return h;
  for (const l of m[1].split('\n')) {
    const i = l.indexOf(':');
    if (i > 0) h[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  return h;
}

// .claude/agents/*.md の頭（--- と --- の間）。ファイル名と頭の name の両方で引けるようにする。
// file は見つかったファイル名、name は頭の name（呼ぶときに使う名前）。
function loadAgents(root) {
  const dir = path.join(root, '.claude', 'agents');
  const out = {};
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch (e) { return out; }
  for (const f of files) {
    const t = read(path.join(dir, f));
    if (t === null) continue;
    const h = headOf(t);
    const a = { file: f, name: h.name || '', model: h.model || '', effort: h.effort || '', tools: h.tools || '' };
    const k = key(path.basename(f, '.md'));
    if (!out[k]) out[k] = a;
    if (h.name && !out[key(h.name)]) out[key(h.name)] = a;
  }
  return out;
}

// 作業板（tasks/board.md か tasks.md）。役 → {今, 次, 待ち}。
function parseBoard(text) {
  const out = {};
  let head = null;
  for (const l of text.split('\n')) {
    const c = cells(l);
    if (!c) { head = null; continue; }
    if (isRule(c)) continue;
    if (c[0] === '役') { head = c; continue; }
    if (!head) continue;
    const m = plain(c[0]).match(/^[A-Za-z][A-Za-z0-9_-]*/);
    if (!m) continue;
    const get = (want) => {
      const i = head.findIndex((h) => h.startsWith(want));
      return i >= 0 && i < c.length ? plain(c[i]) : '';
    };
    out[key(m[0])] = { now: get('今'), next: get('次'), wait: get('待ち') };
  }
  return out;
}

function updated(text) {
  const m = text && text.match(/最終更新[：:]\s*(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function load(root) {
  const rel = findTeam(root);
  if (!rel) return { error: `チームの置き場が見つからない（${root} の下に docs/team/README.md も team/README.md も無い）` };
  const roles = parseRoles(read(path.join(root, rel, 'README.md')));
  let boardRel = 'tasks/board.md';
  let board = read(path.join(root, boardRel));
  if (board === null) { boardRel = 'tasks.md'; board = read(path.join(root, boardRel)); }
  const rows = board ? parseBoard(board) : {};
  const agents = loadAgents(root);
  for (const r of roles) {
    const a = agents[key(r.name)];
    r.agent = a ? { model: a.model, effort: a.effort, tools: a.tools, file: a.file, name: a.name } : null;
    // 区切りがずれていたら知らせる（助手を呼ぶ名前は定義の name そのまま。ずれたままだと呼べないことがある）。
    if (a && ((a.name && a.name !== r.name) || path.basename(a.file, '.md') !== r.name)) r.mismatch = a.name || path.basename(a.file, '.md');
    r.task = rows[key(r.name)] || null;
  }
  return { team: rel, board: board === null ? null : boardRel, updated: updated(board), roles };
}

// 表示の幅（全角は 2）。
function width(s) {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    w += (c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) || c >= 0x1f300)) ? 2 : 1;
  }
  return w;
}

function cut(s, max) {
  if (width(s) <= max) return s;
  let out = '', w = 0;
  for (const ch of s) {
    const cw = width(ch);
    if (w + cw > max - 1) break;
    out += ch; w += cw;
  }
  return out + '…';
}

function pad(s, n) { return s + ' '.repeat(Math.max(0, n - width(s))); }

function modelOf(r) {
  if (r.kind === '進行役' || r.kind === '相談役') return '—';
  if (r.agent === null) return '定義なし';
  return r.agent.effort ? `${r.agent.model}/${r.agent.effort}` : r.agent.model || '?';
}

// 区切りのずれ（README の役の名前と助手の定義の名前が `_` と `-` で違う）の知らせ。
function mismatchNotes(d) {
  const bad = d.roles.filter((r) => r.mismatch);
  if (!bad.length) return [];
  return ['名前のずれ（`_` と `-` は別の字。助手を呼ぶ名前は定義の name そのまま。役の名前に合わせて直す）：',
    ...bad.map((r) => `  ${r.name} ⇔ 助手の定義 ${r.mismatch}（.claude/agents/${r.agent.file}）`)];
}

function render(d, wide, cols) {
  if (d.error) return d.error;
  const n = (k) => d.roles.filter((r) => r.kind === k).length;
  const lines = [];
  lines.push(`助手一覧（${d.team}・役 ${d.roles.length}：進行役 ${n('進行役')}・相談役 ${n('相談役')}・常駐 ${n('常駐')}・呼び出し ${n('呼び出し')}）`);
  lines.push(d.board ? `今の作業：${d.board}（最終更新 ${d.updated || '書いていない'}）` : '今の作業：作業板が無い（tasks/board.md も tasks.md も無い）');
  lines.push('');
  if (wide) {
    for (const r of d.roles) {
      const label = r.title === r.kind ? r.kind : `${r.title}・${r.kind}`;
      lines.push(`■ ${r.name}（${label}・${r.how}・${modelOf(r)}）`);
      if (r.when) lines.push(`  呼ぶとき：${r.when}`);
      if (r.agent && r.agent.tools) lines.push(`  道具：${r.agent.tools}`);
      if (r.task) {
        lines.push(`  今：${r.task.now || '—'}`);
        lines.push(`  次：${r.task.next || '—'}`);
        lines.push(`  待ち：${r.task.wait || '—'}`);
      } else if (d.board) {
        lines.push('  今：作業板に行が無い');
      }
      lines.push('');
    }
    lines.push(...mismatchNotes(d));
    return lines.join('\n').trimEnd();
  }
  const head = ['役', '名前', '種類', '動かし方', 'モデル', '今'];
  const body = d.roles.map((r) => [r.name, r.title, r.kind, r.how, modelOf(r),
    r.task ? (r.task.now || '—') : (d.board ? '作業板に行が無い' : '—')]);
  const wcol = head.slice(0, 5).map((h, i) => Math.max(width(h), ...body.map((b) => width(b[i]))));
  const used = wcol.reduce((a, b) => a + b + 2, 0);
  const rest = Math.max(20, cols - used);
  const row = (b) => b.slice(0, 5).map((s, i) => pad(s, wcol[i])).join('  ') + '  ' + cut(b[5], rest);
  lines.push(row(head));
  for (const b of body) lines.push(row(b));
  lines.push('');
  const notes = mismatchNotes(d);
  if (notes.length) lines.push(...notes, '');
  lines.push('全文は「助手一覧 くわしく」か --wide。役目と手順は ' + d.team + '/<役>.md');
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--hook')) {
    let input = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { input += c; });
    process.stdin.on('end', () => {
      let j = {};
      try { j = JSON.parse(input); } catch { process.exit(0); }
      const m = typeof j.prompt === 'string' && j.prompt.match(TRIGGER);
      if (!m) process.exit(0); // ほかの話はそのまま Claude へ
      const root = process.env.CLAUDE_PROJECT_DIR || j.cwd || process.cwd();
      const d = load(root);
      if (d.error) process.exit(0); // チームの無い所では Claude に任せる
      process.stdout.write(JSON.stringify({ decision: 'block', reason: render(d, Boolean(m[3]), 110) }));
      process.exit(0);
    });
    return;
  }
  const pos = args.filter((a) => !a.startsWith('--'));
  const root = path.resolve(pos[0] || process.env.CLAUDE_PROJECT_DIR || '.');
  const d = load(root);
  if (args.includes('--json')) {
    process.stdout.write(JSON.stringify(d, null, 2) + '\n');
  } else {
    process.stdout.write(render(d, args.includes('--wide'), process.stdout.columns || Number(process.env.COLUMNS) || 110) + '\n');
  }
  process.exit(d.error ? 2 : 0);
}

main();
