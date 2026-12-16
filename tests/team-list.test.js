#!/usr/bin/env node
// templates/hooks/team-list.js の試し（作り物のチームで、表・くわしく・JSON・hook を確かめる）。使い方: node tests/team-list.test.js
// スキルの実行では読まない（SKILL.md「使うファイル」）。
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LIST = path.join(__dirname, '..', 'templates', 'hooks', 'team-list.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-unit-'));

let fails = 0, passes = 0;
function ok(cond, name, extra) { if (cond) passes++; else { fails++; console.log('NG', name, extra || ''); } }
function put(root, rel, text) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}
function run(args, input, env) {
  const r = spawnSync('node', [LIST, ...args], {
    input: input === undefined ? '' : input, encoding: 'utf8',
    env: Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: '', COLUMNS: '' }, env || {}),
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const hook = (root, prompt) => run(['--hook'], JSON.stringify({ prompt, cwd: root }));

// 中のチーム（docs/team・助手の定義あり・作業板あり）
const mid = path.join(tmp, 'mid');
put(mid, 'docs/team/README.md', [
  '# チーム', '', '## 2. 役の一覧', '', '### 常駐の役', '',
  '| ファイル | 役 | 動かし方 | 呼ぶとき |', '|---|---|---|---|',
  '| [lead.md](lead.md) | 進行役 | セッション（`x-lead`） | **最初に立てる** |',
  '| [writer.md](writer.md) | 書き手（原稿・見出し） | 助手 | 原稿を書くとき |',
  '| [art.md](art.md) | 絵 | 助手 | 絵を描くとき |', '',
  '### 呼び出しの役（`on_call/`）', '',
  '| ファイル | 役 | 呼ぶとき |', '|---|---|---|',
  '| [fact.md](on_call/fact.md) | 事実の確認 | 数字を出す前 |', '',
  '## 3. 決まり', '', '| ファイル | 役 | 動かし方 | 呼ぶとき |', '|---|---|---|---|',
  '| [ghost.md](ghost.md) | §3 の表は役ではない | 助手 | — |', '',
].join('\n'));
put(mid, '.claude/agents/writer.md', '---\nname: writer\ndescription: 書き手の助手。\ntools: Read, Edit, Write\nmodel: sonnet\neffort: medium\n---\n本文\n');
put(mid, '.claude/agents/fact.md', '---\nname: fact\ndescription: 確認の助手。\ntools: Read, Grep\nmodel: haiku\n---\n');
put(mid, 'tasks/board.md', [
  '# 今の作業の一覧', '', '> 最終更新：2026-12-14', '',
  '| 役 | 今 | 次（始める条件） | 待ち（誰を・何を） |', '|---|---|---|---|',
  '| lead | セッション（`x-lead`）。注文 2 | 注文 3 | 依頼主：表紙の OK |',
  '| writer | 2 章の下書き（**半分**） | 3 章 | 無し |',
  '| fact | 最後に呼んだ日：まだ無い | 数字が出たら | 無し |', '',
].join('\n'));

// 1. 表
let r = run([mid], undefined, { COLUMNS: '200' });
ok(r.code === 0, '表：終了コード 0', r.err);
ok(r.out.includes('役 4：進行役 1・相談役 0・常駐 2・呼び出し 1'), '表：役の数', r.out.split('\n')[0]);
ok(r.out.includes('最終更新 2026-12-14'), '表：作業板の日付');
ok(!r.out.includes('ghost'), '表：§2 の外の表は読まない');
const row = (name) => r.out.split('\n').find((l) => l.startsWith(name + ' '));
ok(/^lead\s+進行役\s+進行役\s+セッション（x-lead）\s+—\s+セッション（x-lead）。注文 2/.test(row('lead')), '表：進行役の行', row('lead'));
ok(/^writer\s+書き手\s+常駐\s+助手\s+sonnet\/medium\s+2 章の下書き（半分）/.test(row('writer')), '表：名前の括弧を落とす・effort・強調を落とす', row('writer'));
ok(/^art\s+絵\s+常駐\s+助手\s+定義なし\s+作業板に行が無い/.test(row('art')), '表：定義なし・作業板に行が無い', row('art'));
ok(/^fact\s+事実の確認\s+呼び出し\s+助手\s+haiku\s+最後に呼んだ日/.test(row('fact')), '表：呼び出しの役・effort 無し', row('fact'));

// 2. 狭い画面では「今」を切る
r = run([mid], undefined, { COLUMNS: '60' });
ok(r.out.split('\n').some((l) => l.startsWith('lead') && l.endsWith('…')), '狭い画面：今を … で切る');

// 3. くわしく
r = run([mid, '--wide']);
ok(r.out.includes('■ lead（進行役・セッション（x-lead）・—）'), 'くわしく：進行役の見出し（名前と種類が同じなら 1 回）', r.out);
ok(r.out.includes('■ writer（書き手・常駐・助手・sonnet/medium）'), 'くわしく：助手の見出し');
ok(r.out.includes('  道具：Read, Edit, Write'), 'くわしく：道具');
ok(r.out.includes('  待ち：依頼主：表紙の OK'), 'くわしく：待ち');
ok(r.out.includes('■ art（絵・常駐・助手・定義なし）\n  呼ぶとき：絵を描くとき\n  今：作業板に行が無い'), 'くわしく：作業板に行が無い');

// 4. JSON
r = run([mid, '--json']);
const j = JSON.parse(r.out);
ok(j.team === 'docs/team' && j.board === 'tasks/board.md' && j.roles.length === 4, 'JSON：置き場・作業板・役の数');
ok(j.roles.find((x) => x.name === 'fact').file === 'on_call/fact.md', 'JSON：呼び出しの役のファイル');

// 5. hook：合う入力は止めて表を返す
r = hook(mid, '助手一覧');
let h = JSON.parse(r.out);
ok(h.decision === 'block' && h.reason.includes('writer') && !h.reason.includes('■'), 'hook：助手一覧 → 表');
h = JSON.parse(hook(mid, '  役一覧 くわしく ').out);
ok(h.decision === 'block' && h.reason.includes('■ writer'), 'hook：役一覧 くわしく → 全文');
h = JSON.parse(hook(mid, '役の一覧').out);
ok(h.decision === 'block', 'hook：役の一覧');
h = JSON.parse(run(['--hook'], JSON.stringify({ prompt: '助手一覧', cwd: '/nowhere' }), { CLAUDE_PROJECT_DIR: mid }).out);
ok(h.decision === 'block' && h.reason.includes('writer'), 'hook：CLAUDE_PROJECT_DIR を先に見る');

// 6. hook：合わない入力・壊れた入力・チームの無い所は、何も出さずに 0
for (const [name, input] of [
  ['続きがある', JSON.stringify({ prompt: '助手一覧を直して', cwd: mid })],
  ['前に言葉', JSON.stringify({ prompt: 'この助手一覧', cwd: mid })],
  ['ふつうの話', JSON.stringify({ prompt: 'こんにちは', cwd: mid })],
  ['prompt が無い', JSON.stringify({ cwd: mid })],
  ['JSON でない', 'xx'],
  ['チームの無い所', JSON.stringify({ prompt: '助手一覧', cwd: tmp })],
]) {
  r = run(['--hook'], input);
  ok(r.code === 0 && r.out === '', 'hook：素通し（' + name + '）', JSON.stringify(r));
}

// 7. 小のチーム（team/・tasks.md・助手の定義なし）
const small = path.join(tmp, 'small');
put(small, 'team/README.md', [
  '# 小', '', '## 役', '',
  '| ファイル | 役 | やること（1 行） | 常駐／呼び出し | いつ |', '|---|---|---|---|---|',
  '| [lead.md](lead.md) | 進行役 | 全部 | 常駐 | いつも（このセッション） |',
  '| [qa.md](on_call/qa.md) | 確認 | 見る | 呼び出し | 直したら |', '',
  '## 決まり', '',
].join('\n'));
put(small, 'tasks.md', [
  '# 今の作業（tasks.md）', '', '> 最終更新：2026-12-13', '',
  '| 役 | 担当 | 今 | 次（始める条件） | 待ち（誰を・何を） |', '|---|---|---|---|---|',
  '| lead | このセッション | チームを立ち上げた | 最初の成果 | 無し |',
  '| qa | 助手 | 最後に呼んだ日：まだ無い | 直したら | 無し |', '',
].join('\n'));
r = run([small], undefined, { COLUMNS: '200' });
ok(r.out.includes('助手一覧（team・役 2：進行役 1・相談役 0・常駐 0・呼び出し 1）'), '小：置き場と役の数', r.out.split('\n')[0]);
ok(r.out.includes('今の作業：tasks.md（最終更新 2026-12-13）'), '小：tasks.md を読む');
ok(/^lead\s+進行役\s+進行役\s+このセッション\s+—\s+チームを立ち上げた/m.test(r.out), '小：進行役の行（「今」の列を見出しで探す）', r.out);
ok(/^qa\s+確認\s+呼び出し\s+助手\s+定義なし\s+最後に呼んだ日/m.test(r.out), '小：呼び出しの役');

// 8. 作業板が無い・置き場が無い
fs.rmSync(path.join(small, 'tasks.md'));
r = run([small]);
ok(r.code === 0 && r.out.includes('作業板が無い') && /^qa\s.*—$/m.test(r.out), '作業板が無い：今は —', r.out);
r = run([tmp]);
ok(r.code === 2 && r.out.includes('チームの置き場が見つからない'), '置き場が無い：終了コード 2');

// 9. `_` と `-` のずれ（README は fact_check、定義のファイルは fact-check.md。作業板は Fact_Check。
//    もう 1 役は、ファイル名は合っているが頭の name だけ `_`）
const sep = path.join(tmp, 'sep');
put(sep, 'docs/team/README.md', [
  '# チーム', '', '## 2. 役の一覧', '', '### 常駐の役', '',
  '| ファイル | 役 | 動かし方 | 呼ぶとき |', '|---|---|---|---|',
  '| [lead.md](lead.md) | 進行役 | セッション | — |',
  '| [ui-design.md](ui-design.md) | 画面 | 助手 | 画面を作るとき |',
  '| [writer.md](writer.md) | 書き手 | 助手 | 書くとき |', '',
  '### 呼び出しの役（`on_call/`）', '',
  '| ファイル | 役 | 呼ぶとき |', '|---|---|---|',
  '| [fact_check.md](on_call/fact_check.md) | 事実の確認 | 数字を出す前 |', '',
].join('\n'));
put(sep, '.claude/agents/fact-check.md', '---\nname: fact-check\ndescription: 確認。\nmodel: haiku\n---\n');
put(sep, '.claude/agents/ui-design.md', '---\nname: ui_design\ndescription: 画面。\nmodel: sonnet\n---\n');
put(sep, '.claude/agents/writer.md', '---\nname: writer\ndescription: 書く。\nmodel: sonnet\n---\n');
put(sep, 'tasks/board.md', ['| 役 | 今 | 次 | 待ち |', '|---|---|---|---|', '| Fact_Check | 数字の確かめ | — | 無し |', ''].join('\n'));
r = run([sep], undefined, { COLUMNS: '200' });
ok(/^fact_check\s+事実の確認\s+呼び出し\s+助手\s+haiku\s+数字の確かめ/m.test(r.out), 'ずれ：定義と作業板を _ と - を同じに見て拾う', r.out);
ok(r.out.includes('fact_check ⇔ 助手の定義 fact-check（.claude/agents/fact-check.md）'), 'ずれ：ファイル名のずれを知らせる', r.out);
ok(r.out.includes('ui-design ⇔ 助手の定義 ui_design（.claude/agents/ui-design.md）'), 'ずれ：頭の name のずれを知らせる', r.out);
ok(!/writer ⇔/.test(r.out), 'ずれ：合っている役は知らせない');
r = run([sep, '--wide']);
ok(r.out.includes('■ fact_check（事実の確認・呼び出し・助手・haiku）') && r.out.includes('名前のずれ'), 'ずれ：くわしくでも知らせる', r.out);
r = run([sep, '--json']);
ok(JSON.parse(r.out).roles.find((x) => x.name === 'fact_check').mismatch === 'fact-check', 'ずれ：JSON に mismatch');
r = run([mid], undefined, { COLUMNS: '200' });
ok(!r.out.includes('名前のずれ'), 'ずれ：無いチームでは出ない');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${passes} 件通った・${fails} 件外れた`);
process.exit(fails ? 1 : 0);
