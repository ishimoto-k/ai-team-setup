#!/usr/bin/env node
// usage-guard.js：使用量の見張り（Claude Code の hook。ai-team-setup の型）。
// 置き場：<作業のフォルダ>/.claude/hooks/usage-guard.js。.claude/settings.json の hook の 4 か所から呼ぶ。AI は使わない。
// チームの決まり（brief_header.md の「手の進め方」と、lead.md の「終わった助手への続きは 5 分以内だけ」）を、プログラムで数えて知らせる・止める。
//
// 出来事ごとの動き：
//   PreToolUse（Bash）        同じ手の中で、前と同じコマンドの 2 つ目以降を止める。見分け方は 2 つ：
//                              ・順に動く時：2 つ目の前には記録が書けているので、同じ手（同じ message.id）の前の塊に同じコマンドがあるかを見る。
//                              ・同時に動く時：同じ助手の同じコマンドが今走っている（走り中の印のファイルがある）かを見る。
//                              道具が順に動くと、同じ待ちを並べた 1 手が 5 分を超え、文脈を丸ごと書き直すことになる。
//   PostToolUse・PostToolUseFailure（Bash） 走り中の印を外す。
//   PostToolUse（助手だけ）    助手の道具の回数を数え、UG_NOTIFY_AT 回目と、その後 UG_NOTIFY_EVERY 回ごとに「区切って報告して」と差し込む。
//   SubagentStop             助手が、裏の仕事を走らせたまま手を終えようとしたら、仕事 1 つにつき UG_STOP_MAX 回まで止めて「待ちを 1 つ流して」と返す。
//   PreToolUse（SendMessage） 進行役が、UG_SEND_IDLE_MIN 分より前に止まった大きな助手へ続きを送るとき、1 回だけ止めて理由を返す。
//                              同じ宛先へ UG_SEND_RETRY_MIN 分以内にもう一度送れば通す（理由があって続けさせる時のため）。
//                              既定はログに残すだけ（下の UG_LOG_ONLY）。
//
// 替え方：settings.json のコマンドの頭に「名=値 」を書く（例：UG_NOTIFY_AT=150 node "…/usage-guard.js"）。
//   UG_MODE=act（既定：知らせる・止める）／log（全部をログだけにする。ログの動きに would- が付く）。
//   UG_LOG_ONLY  ログだけにする機能を , で並べる：send＝続きを送る・dup＝同じコマンド・split＝回数の知らせ・stop＝手の終わり。
//                書かなければ send だけがログだけ。send も止めるようにするなら、空にする（UG_LOG_ONLY= node "…"）。
//   UG_NOTIFY_AT・UG_NOTIFY_EVERY        区切りを知らせる道具の回数（既定 100・50）。
//   UG_STOP_MAX・UG_STOP_MAX_AGE_MIN     手の終わりを止める回数（仕事 1 つにつき。既定 3）・これより前に始めた仕事では止めない（分。既定 120）。
//   UG_SEND_IDLE_MIN・UG_SEND_MIN_CTX・UG_SEND_RETRY_MIN  続きを止める条件（分・文脈のトークン。既定 5・150000）と、送り直しを通す時間（分。既定 15）。
//   UG_LOG    ログの置き場（既定 ~/.claude/usage-guard/log.jsonl。1 行 1 件の JSON。止めた・知らせた・助手の終わり・失敗を残す）。
//   UG_STATE  数えた物の置き場（既定 OS の一時フォルダの usage-guard/）。
//   UG_PROBE=1 で、受け取った入力の形（キーと短い値）もログに残す（確かめ用）。
// ログの見方：node .claude/hooks/usage-guard.js --summary [ログのパス]（日ごと・動きごとの回数と、助手の最後の道具の回数）。
// 外し方：settings.json の 4 か所を消す（このファイルは残っていても動かない）。
// 失敗したら何もせずに 0 で終える（hook の失敗で仕事を止めない）。
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const path = require('path');

const env = process.env;
const num = (k, d) => (env[k] !== undefined && env[k] !== '' && !isNaN(Number(env[k])) ? Number(env[k]) : d);
const CFG = {
  mode: env.UG_MODE === 'log' ? 'log' : 'act',
  log: env.UG_LOG || path.join(os.homedir(), '.claude', 'usage-guard', 'log.jsonl'),
  state: env.UG_STATE || path.join(os.tmpdir(), 'usage-guard'),
  notifyAt: num('UG_NOTIFY_AT', 100),
  notifyEvery: num('UG_NOTIFY_EVERY', 50),
  stopMax: num('UG_STOP_MAX', 3),
  stopMaxAgeMin: num('UG_STOP_MAX_AGE_MIN', 120),
  sendIdleMin: num('UG_SEND_IDLE_MIN', 5),
  sendMinCtx: num('UG_SEND_MIN_CTX', 150000),
  sendRetryMin: num('UG_SEND_RETRY_MIN', 15),
  probe: env.UG_PROBE === '1',
  logOnly: new Set(String(env.UG_LOG_ONLY === undefined ? 'send' : env.UG_LOG_ONLY).split(',').map((x) => x.trim()).filter(Boolean)),
};
const acts = (feature) => CFG.mode === 'act' && !CFG.logOnly.has(feature);
const TAG = '【使用量の見張り】';
const TAIL = 512 * 1024;

// ---------- 小道具 ----------
function nowIso() {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return new Date(d.getTime() + off * 60000).toISOString().replace('Z', '') + (off >= 0 ? '+' : '-') + p(off / 60) + ':' + p(off % 60);
}
function log(input, obj) {
  try {
    fs.mkdirSync(path.dirname(CFG.log), { recursive: true });
    const base = {
      ts: nowIso(), mode: CFG.mode, event: input.hook_event_name,
      session: String(input.session_id || '').slice(0, 8), agent: input.agent_id || null, agent_type: input.agent_type || null,
      project: input.cwd ? path.basename(String(input.cwd)) : null,
    };
    fs.appendFileSync(CFG.log, JSON.stringify(Object.assign(base, obj)) + '\n');
  } catch (e) { /* ログの失敗でも止めない */ }
}
function stateFile(input, name) {
  fs.mkdirSync(CFG.state, { recursive: true });
  const key = (String(input.session_id || 'x') + '-' + name).replace(/[^\w.-]/g, '_');
  return path.join(CFG.state, key + '.json');
}
function loadState(file, dflt) {
  try { return Object.assign({}, dflt, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (e) { return Object.assign({}, dflt); }
}
function saveState(file, st) { try { fs.writeFileSync(file, JSON.stringify(st)); } catch (e) { /* */ } }

// 会話の記録の置き場。助手の物は <主の記録のフォルダ>/<session>/subagents/agent-<id>.jsonl。
function agentTranscript(input, agentId) {
  const id = agentId || input.agent_id;
  if (!id) return input.transcript_path || null; // 進行役（主の会話）
  if (input.agent_transcript_path && id === input.agent_id) return input.agent_transcript_path;
  if (input.transcript_path && input.session_id) {
    return path.join(path.dirname(input.transcript_path), String(input.session_id), 'subagents', 'agent-' + id + '.jsonl');
  }
  return null;
}
function tailLines(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, bytes || TAIL);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    if (len < size) lines.shift(); // 頭の切れた行
    return lines;
  } finally { fs.closeSync(fd); }
}
function parse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
// 尾から、最後の使用量（文脈の大きさ）と最後の時刻を拾う。
function lastCtxAndTime(lines, skipSidechain) {
  let ctx = 0, ts = null;
  for (let i = lines.length - 1; i >= 0 && (!ctx || !ts); i--) {
    const s = lines[i];
    if (!s) continue;
    const o = (s.includes('"usage"') || (!ts && s.includes('"timestamp"'))) ? parse(s) : null;
    if (!o) continue;
    if (skipSidechain && o.isSidechain) continue;
    if (!ts && o.timestamp) ts = o.timestamp;
    const u = o.message && o.message.usage;
    if (!ctx && u) ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  }
  return { ctx, ts };
}
const man = (n) => Math.round(n / 10000); // 万トークン

// 走り中の印：同じ助手（進行役は lead）の同じコマンドにつき 1 つ。'wx' で作るので、同時に来ても先の 1 つだけが取れる。
function inflightPath(input, cmd) {
  const key = crypto.createHash('sha1').update((input.agent_id || 'lead') + '\0' + cmd).digest('hex').slice(0, 16);
  return stateFile(input, 'run-' + key);
}
function takeInflight(input, cmd) {
  const f = inflightPath(input, cmd);
  const ti = input.tool_input || {};
  const lim = ti.run_in_background ? 60000 : Math.min(Number(ti.timeout) || 120000, 600000) + 60000;
  const mine = JSON.stringify({ id: input.tool_use_id, t: Date.now(), lim });
  for (let k = 0; k < 2; k++) {
    try { fs.writeFileSync(f, mine, { flag: 'wx' }); return null; } catch (e) { if (e.code !== 'EEXIST') return null; }
    const o = parse(fs.readFileSync(f, 'utf8')) || {};
    if (o.id && o.id !== input.tool_use_id && Date.now() - (o.t || 0) < (o.lim || 0)) return o; // 同じコマンドが今走っている
    try { fs.unlinkSync(f); } catch (e) { /* 古い印は消して取り直す */ }
  }
  return null;
}
function dropInflight(input) {
  const cmd = String((input.tool_input || {}).command || '').trim();
  if (!cmd) return;
  const f = inflightPath(input, cmd);
  try { const o = parse(fs.readFileSync(f, 'utf8')) || {}; if (o.id === input.tool_use_id) fs.unlinkSync(f); } catch (e) { /* */ }
}
const isWait = (c) => /\b(until|while)\b/.test(c) && /\bsleep\b/.test(c);

function out(obj) { process.stdout.write(JSON.stringify(obj)); }

// ---------- PreToolUse（Bash）：同じ手の中の、同じコマンドの 2 つ目以降 ----------
function denyDup(input, cmd, how, extra) {
  const reason = TAG + '同じ手の中で、同じコマンドをもう 1 度流そうとしています（結果は先の呼び出しの物を見てください）。'
    + '道具が 1 つずつ順に動くと、同じ待ちを並べた 1 手は 5 分を超え、文脈の一時保存が切れて丸ごと書き直すことになります。待ちは 1 手に 1 つだけ出してください。';
  log(input, Object.assign({ action: acts('dup') ? 'deny-duplicate' : 'would-deny-duplicate', how, wait: isWait(cmd), cmd: cmd.slice(0, 160) }, extra || {}));
  if (acts('dup')) out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
}
function preBash(input) {
  const id = input.tool_use_id;
  const cmd = String((input.tool_input || {}).command || '').trim();
  if (!id || !cmd) return;
  // 1) 記録で見る（順に動く時。2 つ目の前には同じ手が書けている）
  const file = agentTranscript(input);
  let found = false;
  if (file && fs.existsSync(file)) {
    const lines = tailLines(file);
    let mid = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes(id)) continue;
      const o = parse(lines[i]);
      if (o && o.type === 'assistant' && o.message) { mid = o.message.id; break; }
    }
    if (mid) {
      found = true;
      const blocks = [];
      for (const s of lines) {
        if (!s.includes(mid)) continue;
        const o = parse(s);
        if (!o || o.type !== 'assistant' || !o.message || o.message.id !== mid) continue;
        for (const b of o.message.content || []) {
          if (b && b.type === 'tool_use' && b.name === 'Bash' && !blocks.some((x) => x.id === b.id)) {
            blocks.push({ id: b.id, cmd: String((b.input || {}).command || '').trim() });
          }
        }
      }
      const at = blocks.findIndex((b) => b.id === id);
      const before = at > 0 ? blocks.slice(0, at) : [];
      if (before.some((b) => b.cmd === cmd)) { denyDup(input, cmd, 'same-message', { nth: at + 1, of: blocks.length }); return; }
      if (isWait(cmd) && before.some((b) => isWait(b.cmd))) log(input, { action: 'note-second-wait', nth: at + 1, of: blocks.length, cmd: cmd.slice(0, 160) });
    }
  }
  // 2) 走り中の印で見る（同時に動く時。記録がまだ書けていなくても分かる）
  const other = takeInflight(input, cmd);
  if (other) { denyDup(input, cmd, 'in-flight', { other: other.id, other_age_s: Math.round((Date.now() - other.t) / 1000), found_in_transcript: found }); return; }
}

// ---------- PreToolUse（SendMessage）：止まってから時間の経った大きな助手への続き ----------
function preSend(input) {
  const ti = input.tool_input || {};
  const to = String(ti.to || ti.recipient || '');
  if (!to) return;
  const file = agentTranscript(input, to);
  if (!file || !fs.existsSync(file)) { log(input, { action: 'skip', why: 'unknown-target', to }); return; }
  const { ctx, ts } = lastCtxAndTime(tailLines(file), false);
  const idleMin = ts ? (Date.now() - Date.parse(ts)) / 60000 : 0;
  const base = { to, idle_min: Math.round(idleMin * 10) / 10, ctx };
  if (idleMin < CFG.sendIdleMin || ctx < CFG.sendMinCtx) { log(input, Object.assign({ action: 'pass-send' }, base)); return; }
  const sf = stateFile(input, 'send');
  const st = loadState(sf, { warned: {} });
  const w = st.warned[to];
  if (w && (Date.now() - w) / 60000 <= CFG.sendRetryMin) {
    delete st.warned[to]; saveState(sf, st);
    log(input, Object.assign({ action: 'allow-send-after-warning' }, base));
    return;
  }
  const reason = TAG + '助手 ' + to + ' は ' + Math.round(idleMin) + ' 分前に止まっています（文脈 約 ' + man(ctx) + ' 万トークン）。'
    + '今続きを送ると、その文脈を丸ごと書き直します。5 分より後の続きは、新しい助手に PROGRESS.md と報告を渡して頼む方が軽いことが多いです。'
    + 'それでもこの助手に続けさせる理由があれば（問いへの答えを渡すだけ・使用量の上限で止まった助手など）、' + CFG.sendRetryMin + ' 分以内に同じ宛先へもう一度送れば通します。';
  if (acts('send')) { st.warned[to] = Date.now(); saveState(sf, st); }
  log(input, Object.assign({ action: acts('send') ? 'deny-send-idle' : 'would-deny-send-idle' }, base));
  if (acts('send')) out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
}

// ---------- PostToolUse（助手だけ）：道具の回数 ----------
function postTool(input) {
  if (input.tool_name === 'Bash') dropInflight(input);
  if (input.hook_event_name !== 'PostToolUse' || !input.agent_id) return;
  const sf = stateFile(input, 'agent-' + input.agent_id);
  const st = loadState(sf, { count: 0, notified: [] });
  st.count += 1;
  const n = st.count;
  const hit = n === CFG.notifyAt || (n > CFG.notifyAt && CFG.notifyEvery > 0 && (n - CFG.notifyAt) % CFG.notifyEvery === 0);
  saveState(sf, st);
  if (!hit) return;
  let ctx = 0;
  try { const f = agentTranscript(input); if (f && fs.existsSync(f)) ctx = lastCtxAndTime(tailLines(f), false).ctx; } catch (e) { /* */ }
  const msg = TAG + 'この助手は道具を ' + n + ' 回使いました（文脈 約 ' + man(ctx) + ' 万トークン）。手が長くなったら区切る決まりです。'
    + '今の手順の区切りまで済ませたら、PROGRESS.md に「済んだ所・次・触ったファイル」を書き、そこまでを報告して終えてください。続きは進行役が新しい助手に頼みます'
    + '（裏で動いている仕事があれば、終わりを待つか、止めてから）。';
  st.notified.push(n); saveState(sf, st);
  log(input, { action: acts('split') ? 'notify-split' : 'would-notify-split', count: n, ctx, tool: input.tool_name });
  if (acts('split')) out({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: msg } });
}

// ---------- SubagentStop：裏の仕事を走らせたまま手を終える ----------
function pendingJobs(file) {
  const started = new Map(); const ended = new Set();
  const data = fs.readFileSync(file, 'utf8');
  for (const s of data.split('\n')) {
    if (!s) continue;
    const hasStart = s.includes('in background with ID') || s.includes('moved to the background');
    const hasEnd = s.includes('<task-id>') || s.includes('"TaskStop"') || s.includes('"KillShell"') || s.includes('"KillBash"');
    if (!hasStart && !hasEnd) continue;
    const o = parse(s);
    const t = o && o.timestamp ? Date.parse(o.timestamp) : null;
    if (hasStart && o && o.type === 'user') {
      // 始まりは道具の結果の中だけで数える（コマンドの文や引用の中の同じ字句は数えない）
      const content = (o.message && o.message.content) || [];
      for (const b of Array.isArray(content) ? content : []) {
        if (!b || b.type !== 'tool_result') continue;
        const txt = typeof b.content === 'string' ? b.content : JSON.stringify(b.content || '');
        const re = /(?:in background with ID: |moved to the background \(ID: )([A-Za-z0-9_-]+)/g;
        let m; while ((m = re.exec(txt))) if (!started.has(m[1])) started.set(m[1], t);
      }
    }
    if (hasEnd) {
      const re = /<task-id>([A-Za-z0-9_-]+)<\/task-id>[\s\S]{0,800}?<status>(completed|failed|killed|stopped|cancelled|error)<\/status>/g;
      let m; while ((m = re.exec(s))) ended.add(m[1]);
      if (o && o.type === 'assistant' && o.message) {
        for (const b of o.message.content || []) {
          if (b && b.type === 'tool_use' && /^(TaskStop|KillShell|KillBash)$/.test(b.name)) {
            const i = b.input || {}; const id = i.task_id || i.shell_id || i.id || i.bash_id;
            if (id) ended.add(String(id));
          }
        }
      }
    }
  }
  const now = Date.now();
  return [...started].filter(([id]) => !ended.has(id))
    .map(([id, t]) => ({ id, age_min: t ? Math.round((now - t) / 6000) / 10 : null }))
    .filter((j) => j.age_min === null || j.age_min <= CFG.stopMaxAgeMin);
}
function subagentStop(input) {
  if (!input.agent_id) return;
  const file = agentTranscript(input);
  const ast = loadState(stateFile(input, 'agent-' + input.agent_id), { count: 0 });
  if (!file || !fs.existsSync(file)) { log(input, { action: 'agent-turn-end', count: ast.count, why: 'no-transcript' }); return; }
  const { ctx } = lastCtxAndTime(tailLines(file), false);
  const pending = pendingJobs(file);
  const sf = stateFile(input, 'stop-' + input.agent_id);
  const st = loadState(sf, { blocks: {} });
  const blockable = pending.filter((j) => (st.blocks[j.id] || 0) < CFG.stopMax);
  if (!blockable.length) {
    log(input, { action: 'agent-turn-end', count: ast.count, ctx, pending: pending.map((j) => j.id), stop_hook_active: !!input.stop_hook_active });
    return;
  }
  const reason = TAG + '裏の仕事（' + blockable.map((j) => 'ID ' + j.id + (j.age_min !== null ? '・' + Math.round(j.age_min) + ' 分前に始めた' : '')).join('、') + '）がまだ走っています。'
    + '今手を終えると、終わりの知らせで起きた時に文脈（約 ' + man(ctx) + ' 万トークン）を丸ごと書き直します。'
    + '手を終えずに、4 分以内に返る待ちを 1 つだけ流して様子を見てください（頼み文の共通の頭の待ち方）。もう要らない仕事なら、止めてから終えてください。';
  if (acts('stop')) { for (const j of blockable) st.blocks[j.id] = (st.blocks[j.id] || 0) + 1; saveState(sf, st); }
  log(input, { action: acts('stop') ? 'block-stop-pending' : 'would-block-stop-pending', count: ast.count, ctx, pending: blockable, stop_hook_active: !!input.stop_hook_active });
  if (acts('stop')) out({ decision: 'block', reason });
}

// ---------- ログのまとめ（--summary） ----------
const NAMES = {
  'deny-duplicate': '同じコマンドを止めた', 'would-deny-duplicate': '同じコマンド（ログだけ）',
  'notify-split': '回数で区切りを知らせた', 'would-notify-split': '回数の知らせ（ログだけ）',
  'block-stop-pending': '裏の仕事が残る手の終わりを止めた', 'would-block-stop-pending': '手の終わり（ログだけ）',
  'deny-send-idle': '続きを送るのを 1 回止めた', 'would-deny-send-idle': '続きを送る（ログだけ）',
  'allow-send-after-warning': '止めた後の送り直しを通した', 'pass-send': '続きを送った（止める条件の外）',
  'note-second-wait': '違う待ちを 2 つ並べた（通した）', 'agent-turn-end': '助手の手の終わり',
  skip: '見られなかった（記録が無い等）', error: 'hook の失敗',
};
function median(a) { const b = a.slice().sort((x, y) => x - y); const n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : 0; }
function summary(file) {
  const rows = [];
  let data;
  try { data = fs.readFileSync(file, 'utf8'); } catch (e) { console.log('ログがまだ無い：' + file); return; }
  for (const s of data.split('\n')) { const o = s ? parse(s) : null; if (o && o.action && o.action !== 'probe' && o.ts) rows.push(o); }
  if (!rows.length) { console.log('ログは空：' + file); return; }
  const days = [...new Set(rows.map((r) => r.ts.slice(0, 10)))].sort().slice(-7);
  const acts = Object.keys(NAMES).filter((a) => rows.some((r) => r.action === a))
    .concat([...new Set(rows.map((r) => r.action))].filter((a) => !NAMES[a]).sort());
  console.log('ログ：' + file + '（' + rows[0].ts.slice(0, 16) + ' 〜 ' + rows[rows.length - 1].ts.slice(0, 16) + '・' + rows.length + ' 件）');
  const projects = [...new Set(rows.map((r) => r.project))];
  if (projects.length > 1) console.log('作業場所（hook を呼んだ時の開いた所の名）：' + projects.map((p) => p + ' ' + rows.filter((r) => r.project === p).length).join('・'));
  console.log('\n動きごとの回数（日ごとは直近 7 日）：');
  for (const a of acts) {
    const all = rows.filter((r) => r.action === a);
    const per = days.map((d) => d.slice(5) + ' ' + all.filter((r) => r.ts.startsWith(d)).length).join('・');
    console.log('- ' + (NAMES[a] || a) + '：計 ' + all.length + '（' + per + '）');
  }
  const dup = rows.filter((r) => /deny-duplicate$/.test(r.action));
  if (dup.length) console.log('\n同じコマンド：' + dup.length + ' 回（待ちのループ ' + dup.filter((r) => r.wait).length + '・同時に動く形 ' + dup.filter((r) => r.how === 'in-flight').length + '・順に動く形 ' + dup.filter((r) => r.how === 'same-message').length + '）');
  const ends = new Map(); let nt = 0;
  for (const r of rows) {
    if (r.why === 'no-transcript') { nt++; continue; } // 記録のファイルが無い終わり（チームの助手ではない、アプリの中の物らしい）
    if (/^(agent-turn-end|block-stop-pending|would-block-stop-pending)$/.test(r.action) && r.agent) ends.set(r.agent, r); // 助手ごとの最後
  }
  if (nt) console.log('\n記録の無い手の終わり：' + nt + ' 件（助手の記録のファイルが無い。下の数には入れない）');
  if (ends.size) {
    const cnt = [...ends.values()].map((r) => r.count || 0);
    const ctx = [...ends.values()].map((r) => r.ctx || 0).filter(Boolean);
    const at = CFG.notifyAt;
    console.log('\n助手 ' + ends.size + ' 人の最後：道具の回数 真ん中 ' + Math.round(median(cnt)) + '・' + at + ' 回超 ' + cnt.filter((c) => c > at).length + ' 人（うち ' + Math.round(at * 1.25) + ' 回までに終えた ' + cnt.filter((c) => c > at && c <= at * 1.25).length + ' 人）'
      + (ctx.length ? '・文脈 真ん中 ' + Math.round(median(ctx) / 1000) + 'K・40 万超 ' + ctx.filter((c) => c > 400000).length + ' 人' : ''));
  }
  const send = rows.filter((r) => /send/.test(r.action));
  if (send.length) console.log('\n続きを送る：' + send.length + ' 回（止める条件に入った ' + send.filter((r) => /deny/.test(r.action)).length + '・送り直して通した ' + send.filter((r) => r.action === 'allow-send-after-warning').length + '）');
  for (const r of rows.filter((x) => x.action === 'error').slice(-3)) console.log('\nhook の失敗：' + r.ts.slice(0, 19) + ' ' + String(r.error || '').slice(0, 300));
}

// ---------- 入口 ----------
function main() {
  const i = process.argv.indexOf('--summary');
  if (i >= 0) { summary(process.argv[i + 1] || CFG.log); return; }
  let raw = '';
  try { raw = fs.readFileSync(0, 'utf8'); } catch (e) { return; }
  const input = parse(raw || '{}');
  if (!input) return;
  if (CFG.probe) {
    const shape = {};
    for (const [k, v] of Object.entries(input)) shape[k] = typeof v === 'string' ? v.slice(0, 120) : (v && typeof v === 'object' ? Object.keys(v) : v);
    log(input, { action: 'probe', shape });
  }
  const ev = input.hook_event_name;
  try {
    if (ev === 'PreToolUse' && input.tool_name === 'Bash') preBash(input);
    else if (ev === 'PreToolUse' && input.tool_name === 'SendMessage') preSend(input);
    else if (ev === 'PostToolUse' || ev === 'PostToolUseFailure') postTool(input);
    else if (ev === 'SubagentStop') subagentStop(input);
  } catch (e) {
    log(input, { action: 'error', error: String(e && e.stack || e).slice(0, 600) });
  }
}

try { main(); } catch (e) { /* 何があっても仕事を止めない */ }
process.exit(0);
