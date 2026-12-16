# 助手一覧（Claude を使わずに役と今の作業を見る）

`templates/hooks/team-list.js` は、チームの役・助手の定義・今の作業を 1 枚の表にして出す。読むだけで、何も書かない。Node が要る（使用量の見張りと同じ）。

- 読む物：`<置き場>/README.md` の役の表（中・大は §2 の 2 つ、小は「## 役」）、`.claude/agents/<役>.md` の頭（model・effort・tools）、`tasks/board.md`（小は `tasks.md`）の「今・次・待ち」。置き場は `docs/team` か `team` を探す。
- 出す物：役・名前・種類（進行役・相談役・常駐・呼び出し）・動かし方・モデル／エフォート・今。`くわしく` か `--wide` で、役ごとに呼ぶとき・道具・今・次・待ちを全文で。

## 見方（3 通り。どれもモデルを動かさない）

| どこで | 打つ物 | 会話に残るか |
|---|---|---|
| Claude Code の入力欄 | `助手一覧`（全文は `助手一覧 くわしく`。`役一覧` も同じ） | 残らない（hook が受けて表だけ見せ、Claude には渡さない） |
| Claude Code の入力欄 | `! node .claude/hooks/team-list.js` | 残る（次に Claude と話すとき、表も読まれる） |
| ターミナル | `node .claude/hooks/team-list.js`（`--wide`・`--json` も） | 関係ない |

hook が受けるのは、入力が `助手一覧`・`役一覧`・`役の一覧`（後ろに `くわしく`）**だけ**の時。「助手一覧を直して」のように続く言葉があれば、そのまま Claude に渡る。チームの置き場が無い所でも、そのまま渡る。

進行役は、依頼主に助手や今の作業の顔ぶれを聞かれたら、役のファイルや `tasks/` を読み回さず、`node .claude/hooks/team-list.js` の出力をそのまま見せる（細目が要る役だけ `tasks/<役>.md` を読む）。

## 入れ方

1. `templates/hooks/team-list.js` を `<作業のフォルダ>/.claude/hooks/team-list.js` に写す（中は変えない）。同じ名前の物が既にあれば、上書きせずに聞く。
2. `.claude/settings.json` の `hooks` に、下の 1 か所を足す（足し方は `usage_guard.md` の「入れ方」の 2 と同じ。前からある中身は全部残し、`UserPromptSubmit` の並びが既にあれば最後に 1 組を足す）。

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [ { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/team-list.js\" --hook", "timeout": 10 } ] }
    ]
  }
}
```

3. 確かめ（立ち上げで 1 回。作業のフォルダで）：
   - `node .claude/hooks/team-list.js` が、README の表の全部の役を出す（「作業板に行が無い」役が無い。Claude Code で助手の定義を書いたなら、助手の役に「定義なし」が無い）。表の下に「名前のずれ」が出たら、README の役の名前・助手の定義のファイル名・頭の name の区切りを `-` にそろえる（`_` と `-` はプログラムには別の字。一覧は同じ役として拾うが、助手を呼ぶときは name そのままでないと見つからない）。
   - `echo '{"prompt":"助手一覧"}' | node .claude/hooks/team-list.js --hook` が `{"decision":"block",…}` を出す。`echo '{"prompt":"こんにちは"}' | node .claude/hooks/team-list.js --hook; echo "rc=$?"` が、何も出さずに `rc=0` で終わる。
4. `lead.md` の `{{#teamlist}}` の中身を残す（入れないなら中身ごと消す）。`decisions.md` #1 に「助手一覧：入れる（依頼主 <日付>）」。

## 気をつけること

- hook は、入力のたびに Node を 1 回起こす（数十ミリ秒）。合わない入力では何もしない。
- 出すのは文書に書いてある事実だけ。`tasks/board.md` が古ければ、表も古い（「最終更新」の日付を一緒に出す）。
- 表の列の名前（README の「ファイル・役・動かし方・呼ぶとき」、作業板の「役・今・次・待ち」）を変えると、その列が空になる。
