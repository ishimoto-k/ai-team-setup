{{書き方（この行は消す）：git の中・大で書く。<置き場>/git.md に置き、README の決まり 7 と §6 から指す。フォルダなら書かない。持ち主は進行役。空行を数えずに 70 行まで。手順は立ち上げで 1 回通した物だけ書き、通せなかった物は「未確認」と書く（「保存の手順」は、立ち上げでは走らせる助手の一覧がまだ無いので「未確認（最初の助手の保存で通す）」と書いてよい）。}}
# git の手順（README の決まり 7 の中身）

最終更新：{{日付}}。持ち主は進行役。README を短く保つために分けた（出どころ：基本の決まり。本線への入れ方は {{本線への入れ方の出どころ}}）。
本線の作業ツリー（セッションを開く場所）：`{{リポジトリの一番上の絶対パス}}`。本線：`{{ブランチ}}`。

## 本線の作業ツリーでコミットする（専用の index で自分のパスだけ）

本線の作業ツリーは、ほかのセッションや助手と共有する。共有の index に `git add` しない。同時にコミットする人がいても巻き込まないように、リポジトリの一番上で：

```bash
export GIT_INDEX_FILE="$(git rev-parse --absolute-git-dir)/index.<役>"
rm -f "$GIT_INDEX_FILE"
if base=$(git rev-parse -q --verify HEAD); then git read-tree HEAD; else base=""; fi   # base が空＝まだコミットが無い
git add -- <自分のファイル>
commit=$(git commit-tree "$(git write-tree)" ${base:+-p "$base"} -m "<件名>")
git update-ref refs/heads/{{ブランチ}} "$commit" "$base"   # 誰かが先に進めていたら失敗する。そのときは頭からやり直す
rm -f "$GIT_INDEX_FILE"; unset GIT_INDEX_FILE
git reset -q -- <自分のファイル>                            # 共有の index の、自分のパスの行だけを合わせる
```

- ほかの人の途中の変更があるときは、確かめ（README の決まり 10）を自分のツリーの写し（専用の index の `git write-tree` の木を `git archive` で書き出した物）で走らせる。
{{#direct}}- 本線に直にコミットしてよいのは、チームの文書・`tasks/`・1 つの役の小さな直し（数ファイル。ほかの役の途中の変更とぶつからない物）。それより大きい仕事・2 つ以上の役が触る機能は、下の「機能の worktree」で作り、確かめてから本線にまとめる。
{{/direct}}{{#pr}}- 本線に直に入れてよいのは、README の決まり 7 で直にしてよいとした物（例：チームの文書）だけ。ほかは下の「機能の worktree」で作って PR にする。
{{/pr}}

## 機能の worktree（コミットする仕事は 1 つに 1 つ）

- 作る（本線の作業ツリーで）：`git worktree add -b {{枝の名前の形（例：feat/<件名>）}} {{worktree の置き場（絶対パス。worktree の中から読んでも同じ場所を指すように。**作業のフォルダの外**に置く。中に置くと、引数無しのテストや探す道具が worktree の写しも拾う）}}/<件名>`
- 中の役は順に動く。中では自分のパスを名指しで `git add -- <パス>` してコミットしてよい（`git add -A`・`git add .` はしない）。
- worktree ごとに要る物：{{worktree ごとに要る物（例：依存の入れ直し・設定ファイルの写し（秘密は中身を書かない）・手元のデータベースの名前・ポート。無ければ「特に無し」）}}。
- 途中の書き置き（`work/<件名>/PROGRESS.md`）は、worktree の中でなく本線の作業ツリーに書く。コミットしない。

{{#direct}}
## 本線にまとめる（持ち主の進行役かまとめ役が、確かめを通してから）

1. 本線の作業ツリーで `git status --short` を見る。その機能が触るパスに未コミットの変更が無く、共有の index に何も入っていない（`git diff --cached --quiet` が通る）こと。入っていたら、誰の物かを確かめてから。
2. `git merge --no-ff {{枝の名前の形（上と同じ）}} -m "<件名>"`。ぶつかったら `git merge --abort` で戻し、持ち主の役に worktree の中で本線を取り込んで直してもらってから、もう一度。
3. 本線で確かめ（README の決まり 10）を 1 回。
4. 片付け：`git worktree remove <置き場>/<件名>` と `git branch -d <枝>`。
{{/direct}}
{{#pr}}
## 本線へ PR で入れる

1. worktree の中で確かめ（README の決まり 10）を通し、枝を push する。
2. PR を出す（{{PR を出す手段（例：`gh pr create`）}}）。出す人とマージする人は README の決まり 7。マージで本番に出るなら、外に出すこと（決まり 9）。
3. マージされたら片付け：`git worktree remove <置き場>/<件名>` と `git branch -d <枝>`。
{{/pr}}

## 保存の手順（助手の「変えたファイルの一覧」から保存を作る。進行役がする）

助手は一覧（`work/<件名>/FILES.txt`。1 行 1 パス・相対・コメントや空行なし・改行は LF）と、確かめた中身の木の id・その時の本線の id を返す（`brief_header.md`）。**途中で 1 つでも失敗したら止まる形で走らせる**（`set -e`。`;` でつないで先へ進めない）。リポジトリの一番上で：

```bash
set -euo pipefail
list="work/<件名>/FILES.txt"; tested="<助手が返した木の id>"
test -s "$list"                                             # 一覧が無い・空なら、ここで止まる
export GIT_INDEX_FILE="$(git rev-parse --absolute-git-dir)/index.save.<件名>"
rm -f "$GIT_INDEX_FILE"
base=$(git rev-parse --verify HEAD)
git read-tree "$base"                                       # 1. 一時の index に今の本線を読む
git add --pathspec-from-file="$list"                        # 2. 一覧の物だけを足す（消した物は git rm -q --cached --pathspec-from-file=<DELETED.txt>）
tree=$(git write-tree)
test "$tree" = "$tested"                                    # 3. 確かめた中身と同じか（違えば止まる）
test "$tree" != "$(git rev-parse "$base^{tree}")"           # 4. 本線との差が空でないか（空なら止まる）
commit=$(git commit-tree "$tree" -p "$base" -m "<件名>")
{{#direct}}git update-ref refs/heads/{{ブランチ}} "$commit" "$base"      # 5. 保存（誰かが先に進めていたら失敗する。頭からやり直す）
rm -f "$GIT_INDEX_FILE"; unset GIT_INDEX_FILE
git reset -q --pathspec-from-file="$list"                   # 6. 作業場所を元に戻す（共有の index の、一覧の行だけを合わせる。消した物の一覧も同じに）
{{/direct}}{{#pr}}git update-ref refs/heads/<枝> "$commit" ""                  # 5. 保存（新しい枝。同じ名前が既にあれば失敗する）。この後、下の「本線へ PR で入れる」の 1〜2
rm -f "$GIT_INDEX_FILE"; unset GIT_INDEX_FILE               # 6. 作業場所を元に戻す（共有の index と作業ツリーは触っていない）
{{/pr}}```

- 助手も 1〜2 と同じ形（自分の一時の index）で木の id を出し、確かめはその木を `git archive` で書き出した写しで走らせる（ほかの人の途中の変更が混ざらない）。
- **3 で止まったら**：助手が確かめた後に本線が動いたか、一覧の物を誰かが直した。保存せず、今の本線の上で確かめ直してもらう（`lead.md`「本線が動いたら知らせる」）。**4 で止まったら**：一覧が読めていないか、もう入っている。空の保存を出さない。
- **同じファイルを 2 人が触ったとき（「自分の分だけ」の版）**：作業場所のファイルには両方の直しが混ざるので、そのファイルは一覧から集めない。それぞれが、本線に自分の直しだけを当てた差分（`work/<件名>/own.patch`）を出す。先の人の分を入れた後、後の人の分は、2 の行を `git apply --cached work/<件名>/own.patch` に替えて新しい本線の上に重ね、できた木を書き出して確かめ直してから保存する。当たらなければ止めて、後の人に直してもらう。

## push

- **1 つずつ。** fetch して fast-forward になるのを確かめる。フックを飛ばさない（`--no-verify`・`--force` を使わない）。{{push の特別な手順（リモートが無ければ「今はリモートが無いので push しない」。無ければこの差し込みを消す）}}
