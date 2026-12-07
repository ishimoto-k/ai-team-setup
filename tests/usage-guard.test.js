#!/usr/bin/env node
// templates/hooks/usage-guard.js の試し（作り物の会話の記録と入力で、出力とログを確かめる）。使い方: node tests/usage-guard.test.js
// スキルの実行では読まない（SKILL.md「使うファイル」）。
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GUARD = path.join(__dirname, '..', 'templates', 'hooks', 'usage-guard.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ug-unit-'));
const proj = path.join(root, 'projects', 'p');
const SID = 'sess-1';
const leadT = path.join(proj, SID + '.jsonl');
const subDir = path.join(proj, SID, 'subagents');
fs.mkdirSync(subDir, { recursive: true });
fs.writeFileSync(leadT, '');
const LOG = path.join(root, 'log.jsonl');
const STATE = path.join(root, 'state');

let fails = 0, passes = 0;
function ok(cond, name, extra) { if (cond) passes++; else { fails++; console.log('NG', name, extra || ''); } }
function envFor(envx) {
  const e = Object.assign({}, process.env, { UG_LOG: LOG, UG_STATE: STATE }, envx || {});
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k]; // undefined は「書いていない」
  return e;
}
function run(input, envx) {
  const r = spawnSync('node', [GUARD], { input: JSON.stringify(input), env: envFor(envx), encoding: 'utf8' });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}
function logs() { return fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').map(JSON.parse) : []; }
const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
const asst = (mid, blocks, extra) => JSON.stringify(Object.assign({ type: 'assistant', timestamp: iso(0), message: { id: mid, content: blocks, usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 300000 } } }, extra || {}));
const bash = (id, command, bg) => ({ type: 'tool_use', id, name: 'Bash', input: Object.assign({ command }, bg ? { run_in_background: true } : {}) });
const result = (id, text, minAgo) => JSON.stringify({ type: 'user', timestamp: iso(minAgo || 0), message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
const common = (agent, ev, extra) => Object.assign({ session_id: SID, transcript_path: leadT, cwd: '/x/team-work', hook_event_name: ev }, agent ? { agent_id: agent, agent_type: 'general-purpose' } : {}, extra || {});

// 1. 同じ手の中の同じコマンド（行は内容の塊ごとに分かれて残る）
const A1 = 'a111';
const W = "timeout 240 bash -c 'until grep -q \"^run 終わり\" t.log; do sleep 5; done'; tail -1 t.log";
fs.writeFileSync(path.join(subDir, 'agent-' + A1 + '.jsonl'), [
  asst('m0', [bash('t0', 'ls')]), result('t0', 'ok'),
  asst('m1', [bash('t1', W)]), asst('m1', [bash('t2', W)]), asst('m1', [bash('t3', W)]), asst('m1', [bash('t4', 'echo other')]),
].join('\n') + '\n');
let r = run(common(A1, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: W } }));
ok(r.code === 0 && r.out === null, '1つ目は通す', JSON.stringify(r));
r = run(common(A1, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 't2', tool_input: { command: W } }));
ok(r.out && r.out.hookSpecificOutput.permissionDecision === 'deny', '2つ目は止める', JSON.stringify(r));
r = run(common(A1, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 't3', tool_input: { command: W } }));
ok(r.out && r.out.hookSpecificOutput.permissionDecision === 'deny', '3つ目も止める');
r = run(common(A1, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 't4', tool_input: { command: 'echo other' } }));
ok(r.out === null, '違うコマンドは通す');
r = run(common(A1, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 't2', tool_input: { command: W } }), { UG_MODE: 'log' });
ok(r.out === null && logs().slice(-1)[0].action === 'would-deny-duplicate', 'log 方式は止めずに残す');

run(common(A1, 'PostToolUse', { tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: W }, tool_response: {} }));

// 1b. 同時に動く時（記録にまだ書けていない）：走り中の印で見る
const X = 'sleep 2; echo same';
const pre = (id, extra) => run(common(A1, 'PreToolUse', { tool_name: 'Bash', tool_use_id: id, tool_input: Object.assign({ command: X }, extra || {}) }));
r = pre('p1');
ok(r.out === null, '同時：1つ目は通す', JSON.stringify(r));
r = pre('p2');
ok(r.out && r.out.hookSpecificOutput.permissionDecision === 'deny' && logs().slice(-1)[0].how === 'in-flight', '同時：走っている同じコマンドの2つ目は止める', JSON.stringify(logs().slice(-1)[0]));
r = run(common('zz9', 'PreToolUse', { tool_name: 'Bash', tool_use_id: 'q1', tool_input: { command: X } }));
ok(r.out === null, '別の助手の同じコマンドは通す');
run(common(A1, 'PostToolUse', { tool_name: 'Bash', tool_use_id: 'p1', tool_input: { command: X }, tool_response: {} }));
r = pre('p3');
ok(r.out === null, '終わった後の同じコマンド（次の手）は通す', JSON.stringify(r));
run(common(A1, 'PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'p3', tool_input: { command: X }, error: 'x' }));
r = pre('p4');
ok(r.out === null, '失敗で終わった後も通す', JSON.stringify(r));
const lockFile = fs.readdirSync(STATE).filter((f) => f.includes('-run-')).map((f) => path.join(STATE, f)).find((f) => JSON.parse(fs.readFileSync(f, 'utf8')).id === 'p4');
fs.writeFileSync(lockFile, JSON.stringify({ id: 'p4', t: Date.now() - 10 * 60000, lim: 180000 }));
r = pre('p5');
ok(r.out === null, '古い印（終わりの知らせが来なかった物）は無視する', JSON.stringify(r));
r = pre('p6', { run_in_background: true });
ok(r.out && logs().slice(-1)[0].how === 'in-flight', '裏で流す同じコマンドも、同じ手なら止める');

// 2. 違う待ちが 2 つ（止めずに残す）
const W2 = "timeout 240 bash -c 'until grep -q done u.log; do sleep 5; done'";
fs.appendFileSync(path.join(subDir, 'agent-' + A1 + '.jsonl'), [asst('m2', [bash('t5', W)]), asst('m2', [bash('t6', W2)])].join('\n') + '\n');
r = run(common(A1, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 't6', tool_input: { command: W2 } }));
ok(r.out === null && logs().slice(-1)[0].action === 'note-second-wait', '違う待ちの 2 つ目は通してログ');

// 3. 進行役の同じコマンド（主の記録で見る）
fs.writeFileSync(leadT, [asst('L1', [bash('l1', 'git status')]), asst('L1', [bash('l2', 'git status')])].join('\n') + '\n');
r = run(common(null, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 'l2', tool_input: { command: 'git status' } }));
ok(r.out && r.out.hookSpecificOutput.permissionDecision === 'deny', '進行役の同じコマンドも止める');

// 4. 止まってから時間の経った大きな助手への続き
const B = 'b222', C = 'c333', Dd = 'd444';
fs.writeFileSync(path.join(subDir, 'agent-' + B + '.jsonl'), JSON.stringify({ type: 'assistant', timestamp: iso(30), message: { id: 'x', content: [], usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 400000 } } }) + '\n');
fs.writeFileSync(path.join(subDir, 'agent-' + C + '.jsonl'), JSON.stringify({ type: 'assistant', timestamp: iso(2), message: { id: 'x', content: [], usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 400000 } } }) + '\n');
fs.writeFileSync(path.join(subDir, 'agent-' + Dd + '.jsonl'), JSON.stringify({ type: 'assistant', timestamp: iso(30), message: { id: 'x', content: [], usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 50000 } } }) + '\n');
const send = (to) => common(null, 'PreToolUse', { tool_name: 'SendMessage', tool_use_id: 's' + to, tool_input: { to, message: 'つづき' } });
const SEND_ON = { UG_LOG_ONLY: '' }; // send も止める設定
r = run(send(B), SEND_ON);
ok(r.out && r.out.hookSpecificOutput.permissionDecision === 'deny' && /30 分前/.test(r.out.hookSpecificOutput.permissionDecisionReason), '30分止まった40万の助手は1回止める', JSON.stringify(r.out));
r = run(send(B), SEND_ON);
ok(r.out === null && logs().slice(-1)[0].action === 'allow-send-after-warning', 'もう一度送れば通す');
r = run(send(C), SEND_ON);
ok(r.out === null && logs().slice(-1)[0].action === 'pass-send', '2分しか経っていなければ通す');
r = run(send(Dd), SEND_ON);
ok(r.out === null, '文脈が小さければ通す');
r = run(send('nobody'), SEND_ON);
ok(r.out === null && logs().slice(-1)[0].why === 'unknown-target', '知らない宛先は通す');

// 5. 道具の回数
const E = 'e555';
fs.writeFileSync(path.join(subDir, 'agent-' + E + '.jsonl'), asst('m', []) + '\n');
const hits = [];
for (let i = 1; i <= 8; i++) {
  r = run(common(E, 'PostToolUse', { tool_name: 'Read', tool_use_id: 'r' + i, tool_input: {}, tool_response: {} }), { UG_NOTIFY_AT: '3', UG_NOTIFY_EVERY: '2' });
  if (r.out) hits.push(i);
}
ok(JSON.stringify(hits) === '[3,5,7]', '3回目と、その後2回ごとに知らせる', JSON.stringify(hits));
ok(/約 30 万/.test(JSON.stringify(logs().filter((l) => l.action === 'notify-split').slice(-1)[0]) ) || logs().filter((l) => l.action === 'notify-split').slice(-1)[0].ctx === 300010, '知らせに文脈の大きさ');
r = run(common(null, 'PostToolUse', { tool_name: 'Read', tool_use_id: 'lr', tool_input: {}, tool_response: {} }), { UG_NOTIFY_AT: '1' });
ok(r.out === null, '進行役の道具は数えない');

// 6. 裏の仕事を走らせたまま手を終える
const F = 'f666', G = 'g777';
const fT = path.join(subDir, 'agent-' + F + '.jsonl');
fs.writeFileSync(fT, [
  asst('n1', [bash('b1', 'bash scripts/check.sh > t.log', true)]),
  result('b1', 'Command running in background with ID: bgjob1. Output is being written to: C:\\x\\bgjob1.output', 10),
  asst('n2', [bash('b2', "timeout 114 bash -c 'until false; do sleep 6; done'")]),
  result('b2', 'Command did not complete within its 118s timeout and was moved to the background (ID: bgjob2). Output is being written to: C:\\x', 3),
  asst('n3', [{ type: 'text', text: 'echo "in background with ID: fakeid" は数えない' }]),
].join('\n') + '\n');
const stop = (a) => common(a, 'SubagentStop', { agent_transcript_path: path.join(subDir, 'agent-' + a + '.jsonl'), stop_hook_active: false, last_assistant_message: '' });
r = run(stop(F), { UG_STOP_MAX: '2' });
ok(r.out && r.out.decision === 'block' && /bgjob1/.test(r.out.reason) && /bgjob2/.test(r.out.reason) && !/fakeid/.test(r.out.reason), '裏の仕事が残っていれば止める', JSON.stringify(r.out));
r = run(stop(F), { UG_STOP_MAX: '2' });
ok(r.out && r.out.decision === 'block', '2回目も止める');
r = run(stop(F), { UG_STOP_MAX: '2' });
ok(r.out === null && logs().slice(-1)[0].action === 'agent-turn-end', '上限を超えたら通す');
fs.appendFileSync(fT, JSON.stringify({ type: 'user', timestamp: iso(0), message: { content: [{ type: 'text', text: '<task-notification>\n<task-id>bgjob1</task-id>\n<status>completed</status>\n</task-notification>' }] } }) + '\n');
const gT = path.join(subDir, 'agent-' + G + '.jsonl');
fs.writeFileSync(gT, [
  asst('n1', [bash('b1', 'sleep 100', true)]),
  result('b1', 'Command running in background with ID: gjob. Output is being written to: x', 1),
  JSON.stringify({ type: 'user', timestamp: iso(0), message: { content: '<task-notification>\\n<task-id>gjob</task-id>\\n<status>completed</status>' } }),
].join('\n') + '\n');
r = run(stop(G));
ok(r.out === null, '終わった仕事だけなら通す', JSON.stringify(r.out));
const H = 'h888';
fs.writeFileSync(path.join(subDir, 'agent-' + H + '.jsonl'), [
  asst('n1', [bash('b1', 'sleep 100', true)]),
  result('b1', 'Command running in background with ID: hjob. Output', 1),
  asst('n2', [{ type: 'tool_use', id: 'k1', name: 'TaskStop', input: { task_id: 'hjob' } }]),
].join('\n') + '\n');
r = run(stop(H));
ok(r.out === null, '止めた仕事は数えない', JSON.stringify(r.out));
const I = 'i999';
fs.writeFileSync(path.join(subDir, 'agent-' + I + '.jsonl'), [
  asst('n1', [bash('b1', 'sleep 100', true)]),
  result('b1', 'Command running in background with ID: ijob. Output', 300),
].join('\n') + '\n');
r = run(stop(I));
ok(r.out === null, '2時間より前に始めた仕事では止めない', JSON.stringify(r.out));

// 6b. 機能ごとにログだけ
const B2 = 'b2b2';
fs.writeFileSync(path.join(subDir, 'agent-' + B2 + '.jsonl'), JSON.stringify({ type: 'assistant', timestamp: iso(30), message: { id: 'x', content: [], usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 400000 } } }) + '\n');
r = run(send(B2), { UG_LOG_ONLY: 'send' });
ok(r.out === null && logs().slice(-1)[0].action === 'would-deny-send-idle', 'UG_LOG_ONLY=send は止めずに残す');
r = run(send(B2), { UG_LOG_ONLY: 'send' });
ok(r.out === null && logs().slice(-1)[0].action === 'would-deny-send-idle', 'ログだけの時は「次は通す」の記録を作らない');
r = run(stop(F), { UG_STOP_MAX: '9', UG_LOG_ONLY: 'send' });
ok(r.out && r.out.decision === 'block', 'ほかの機能は動いたまま');
const B3 = 'b3b3';
fs.writeFileSync(path.join(subDir, 'agent-' + B3 + '.jsonl'), JSON.stringify({ type: 'assistant', timestamp: iso(30), message: { id: 'x', content: [], usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 400000 } } }) + '\n');
r = run(send(B3), { UG_LOG_ONLY: undefined });
ok(r.out === null && logs().slice(-1)[0].action === 'would-deny-send-idle', '既定（UG_LOG_ONLY を書かない）は send だけログだけ');
r = run(stop(F), { UG_STOP_MAX: '99', UG_LOG_ONLY: undefined });
ok(r.out && r.out.decision === 'block', '既定でも手の終わりは止める');

// 7. 壊れた入力でも 0 で終える
const bad = spawnSync('node', [GUARD], { input: '{not json', env: envFor(), encoding: 'utf8' });
ok(bad.status === 0 && !bad.stdout, '壊れた入力でも止めない');
r = run(common(A1, 'PreToolUse', { tool_name: 'Bash', tool_use_id: 'zz', tool_input: { command: 'x' }, transcript_path: '/nonexistent/x.jsonl' }));
ok(r.code === 0 && r.out === null, '記録が無くても止めない');
ok(!logs().some((l) => l.action === 'error'), 'error のログが無い', JSON.stringify(logs().filter((l) => l.action === 'error')));

// 8. ログのまとめ（--summary）
fs.appendFileSync(LOG, JSON.stringify({ ts: '2026-01-02T03:04:05.000+09:00', event: 'SubagentStop', agent: 'zzz', action: 'agent-turn-end', count: 0, why: 'no-transcript' }) + '\n');
const sm = spawnSync('node', [GUARD, '--summary', LOG], { env: envFor(), encoding: 'utf8' });
ok(sm.status === 0 && /同じコマンドを止めた：計 \d+/.test(sm.stdout) && /回数で区切りを知らせた：計 3/.test(sm.stdout) && /記録の無い手の終わり：1 件/.test(sm.stdout), 'まとめが出る', sm.stdout + sm.stderr);
const none = spawnSync('node', [GUARD, '--summary', path.join(root, 'nothing.jsonl')], { env: envFor(), encoding: 'utf8' });
ok(none.status === 0 && /ログがまだ無い/.test(none.stdout), 'ログが無ければそう言う');

console.log(`通った ${passes}・だめ ${fails}`);
console.log('ログの例:'); for (const l of logs().filter((l) => /deny|block|notify|allow-send/.test(l.action)).slice(0, 4)) console.log(' ', JSON.stringify(l).slice(0, 220));
fs.rmSync(root, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
