# 使用量の見張り（Claude Code の hook）

`templates/hooks/usage-guard.js` を、チームの作業のフォルダの `.claude/hooks/usage-guard.js` に置き、`.claude/settings.json` の hook から呼ぶ。
`brief_header.md` の「手の進め方」と、`lead.md` の「終わった助手への続きは 5 分以内だけ」を、プログラムが数えて知らせる・止める（`lessons.md` L91）。AI は使わない。

## 何をするか

| 場面 | 動き | 既定 |
|---|---|---|
| 同じ手の中に、同じ Bash のコマンドを 2 つ以上並べた | 2 つ目以降を止め、理由を返す | 止める |
| 助手が、裏の仕事を走らせたまま手を終えようとした | 仕事 1 つにつき 3 回まで止め、「待ちを 1 つ流して」と返す（2 時間より前に始めた仕事では止めない） | 止める |
| 助手が道具を 100 回使った（その後 50 回ごと） | 「区切って PROGRESS.md を書き、報告して終えて」と差し込む | 知らせる |
| 進行役が、5 分より前に止まった大きな助手（文脈 15 万トークン超）へ続きを送ろうとした | 1 回だけ止めて理由を返す。15 分以内に送り直せば通す | ログだけ |

どの動きも、ログに 1 行ずつ残す。hook が失敗しても仕事は止めない（何もせずに終える）。
続きを送るのは、進行役に理由があることが多い（問いへの答えを渡すだけ・使用量の上限で止まった助手など）。だから既定はログだけにして、数日分のログを見てから依頼主が決める。

## 入れる時

- Claude Code の中・大で、立ち上げの 2 の 6 で依頼主が OK したときだけ。既定は「入れない」。おすすめは「入れる」（助手に長い確かめを待たせる・長く働かせるチームほど効く）。「おまかせ」は入れない側に取り、`decisions.md` の未決に「入れるなら一言」と残す。
- Node が要る（`node --version` が通ること）。通らなければ入れない（聞かない）。
- 聞くときに添える 1 行：「`.claude/settings.json` と `.claude/hooks/` に書く。この作業のフォルダで開く、ほかのセッションにも効く。外すのは settings.json の 4 か所を消すだけ」。

## 入れ方

1. `templates/hooks/usage-guard.js` を `<作業のフォルダ>/.claude/hooks/usage-guard.js` に写す（中は変えない）。同じ名前の物が既にあれば、上書きせずに聞く。
2. `.claude/settings.json` の `hooks` に、下の 4 か所を足す。
   - ファイルが無ければ、下をそのまま書く。
   - あれば、前からある中身を全部残す。同じ出来事（例：`PostToolUse`）の並びが既にあれば、その並びの最後に 1 組を足す（前からある組の中には混ぜない）。
   - 足した後、JSON として読めるかを確かめる：`node -e "JSON.parse(require('fs').readFileSync('.claude/settings.json','utf8'))"`

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash|SendMessage", "hooks": [ { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/usage-guard.js\"", "timeout": 10 } ] }
    ],
    "PostToolUse": [
      { "hooks": [ { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/usage-guard.js\"", "timeout": 10 } ] }
    ],
    "PostToolUseFailure": [
      { "matcher": "Bash", "hooks": [ { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/usage-guard.js\"", "timeout": 10 } ] }
    ],
    "SubagentStop": [
      { "hooks": [ { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/usage-guard.js\"", "timeout": 10 } ] }
    ]
  }
}
```

3. 確かめ（立ち上げで 1 回。作業のフォルダで）：
   - `echo '{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_use_id":"setup-check","session_id":"setup-check","tool_input":{"command":"true"}}' | node .claude/hooks/usage-guard.js; echo "rc=$?"` が、何も出さずに `rc=0` で終わる。
   - `node .claude/hooks/usage-guard.js --summary` が、「ログがまだ無い」か今のログのまとめを出す。
4. `lead.md` の `{{#guard}}` の中身を残す（入れないなら中身ごと消す）。`decisions.md` #1 に「使用量の見張り：入れる（依頼主 <日付>）」。
5. 効くのは、入れた後に始めたセッションから（設定はセッションの始めに読まれる）。本当に動いているかは、進行役が最初の助手の後に `--summary` で見る（`lead.md`）。

## 替えられる物

settings.json のコマンドの頭に `名=値 ` を書く（例：`UG_NOTIFY_AT=150 node "$CLAUDE_PROJECT_DIR/.claude/hooks/usage-guard.js"`）。4 か所とも同じにする。
一覧は `usage-guard.js` の頭の説明にある（チームはこのスキルを持っていないので、置いたファイルを見れば分かるようにしてある）。よく使う物：

| 名 | 既定 | 中身 |
|---|---|---|
| `UG_LOG_ONLY` | `send` | ログだけにする機能（`send`・`dup`・`split`・`stop` を `,` で）。空にする（`UG_LOG_ONLY= node …`）と、続きを送るのも止める |
| `UG_MODE` | `act` | `log` にすると、全部をログだけにする（入れた日に様子だけ見たいとき） |
| `UG_NOTIFY_AT`・`UG_NOTIFY_EVERY` | 100・50 | 区切りを知らせる道具の回数。`brief_header.md` の「手が長くなったら区切る」の回数と合わせる |
| `UG_LOG` | `~/.claude/usage-guard/log.jsonl` | ログの置き場（Claude Code を動かしている機械の、ホームの下） |

## ログの見方

`node .claude/hooks/usage-guard.js --summary` で、日ごと・動きごとの回数と、助手の最後の道具の回数・文脈の大きさが出る。

- 動いている印：「助手の手の終わり」が、助手を呼んだ数だけ並ぶ。
- 「見られなかった」「hook の失敗」が多いなら、外して依頼主に言う。
- 「記録の無い手の終わり」は、アプリの中の物らしい（チームの助手ではない）。数に入れない。
- 「道具の回数 100 回超」の助手の多くが 125 回までに終えていれば、区切りの知らせが効いている。

## 外し方

settings.json の 4 か所を消す。`.claude/hooks/usage-guard.js` は残っていても動かない。

## 気を付けること

- 区切りの知らせが効くと、助手が途中で報告して終える回数が増える。進行役は PROGRESS.md と報告を渡して、新しい助手に続きを頼む（今の決まりの通り）。
- 同じ手の中で、わざと同じコマンドを 2 回流す（同じテストを 2 回流してゆらぎを見る等）ことはできなくなる。2 つの手に分けるか、コマンドを少し変える。
- 道具を使うたびに Node が 1 回動く（1 回 0.1 秒ほど）。
- 会話の記録の形（Claude Code の中の形）に頼って見ているので、Claude Code が変わると見落とすことがある。見落としても止めないだけで、仕事は止まらない。
