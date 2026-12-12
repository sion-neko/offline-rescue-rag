# offline-rescue-rag

> **2026-12-12 時点で開発を止めています（凍結）。** 理由と、再開するときの目印は [`docs/history.md` の 10 章](docs/history.md#10-凍結2026-12-12)。

圏外でも使える、山の遭難時の手引きアプリ（検証版）。
スマホの中だけで、マニュアルの検索と、AI による要点の選び出しをする（オンデバイス RAG）。

## 設計の決定

`docs/adr/` に ADR（なぜそう決めたか）をまとめている。まだ決めていないことと、そのとき出た案は `docs/open-questions.md`。

## 画面

| 画面 | ファイル | 内容 |
|---|---|---|
| ホーム | `src/app/index.tsx` | 検索欄、「いまの状況」ボタン、最近の検索、目次・救助を呼ぶ |
| 検索結果 | `src/app/result.tsx` | AIが選んだ要点 → いちばん近い資料の原文 → あわせて確認 → 関連する資料 |
| 資料のページ | `src/app/section/[id].tsx` | マニュアルの原文。AIのまとめの出典から来たときは該当行にマーカー |
| 目次 | `src/app/contents.tsx` | AI を通さずにマニュアルを読む |
| 救助を呼ぶ | `src/app/emergency.tsx` | 110/119、GPS の緯度経度（度分秒も）、わたしの情報、伝えることのチェックリスト、圏外のとき |
| わたしの情報 | `src/app/profile.tsx` | 名前・持病・緊急連絡先・ルートなどを登山前に入れておく（端末の中だけに保存） |
| このアプリについて | `src/app/about.tsx` | しくみ、注意、使っている AI、開発者向けのログ |

- 右上の赤い電話ボタンから、どの画面でも救助を呼ぶ画面に行ける
- 文中の用語（沢・尾根・ビバークなど）はタップで説明が出る（`data/glossary.md`、AI は使わない）
- ホーム右上で黒い「夜・節電」表示に切り替えられる

## 答えの作り方

> 2026-12-08〜：LLM を使わず、ルールだけで質問を返信文のどれかに落とす形（D-1）を試している。辞書は `data/rules/`、返信文は `data/replies/`、採点は `npm run score`、ループの回し方は `docs/loop.md`。アプリの画面にはまだつないでいない。下は今のアプリの流れ。

1. 原本の QA（`data/qa/*.md`）の質問・言い換えと比べて、近い QA を探す（EmbeddingGemma-300m）。1 位から離れすぎた QA と、点数が `minScore` 未満の QA は使わない。比較は `docs/retrieval-comparison.md`
2. LLM（LFM3-1.7B）に、見つかった資料から質問に合う文を**そのまま書き写して**選ばせる（考える過程は切る）
3. 書いた行のうち、原文の行とほぼ一致するもの（近さ 0.9 以上）だけを残し、**原文の行そのもの**を画面の先頭に出す。一致しない行（作り話・余計な行）は捨てる
4. その下に、いちばん近い項目の要点を原文のまま全部出す（AI の選び漏れがあっても見えるように。AI の準備中も先に読める）
5. 2 位以下の QA（条件が重なる質問の、もう片方の条件）の答えを「あわせて確認」として出す

LLM に自由に要約させると、意味を変えたり資料にないことを書いたりしたため、この形にした。モデルとプロンプトの比較は `docs/llm-comparison.md`。

## 構成

| 部品 | iPhone | web（動作確認用） |
|---|---|---|
| 要点を選ぶ LLM | llama.rn + LFM3-1.7B（Q4_K_M） | wllama（同じ GGUF） |
| embedding | llama.rn + EmbeddingGemma-300m（QAT Q8_0） | wllama（同じ GGUF） |
| ベクトル検索 | op-sqlite + sqlite-vec | JS で全件のコサイン類似度 |

- 原本：`data/qa/*.md`（**いまは空**。仮データは 2026-11-22 に捨て、公的資料をもとに書き直している）。QA の形で書く（`## 質問` の次に `分類:`・`言い換え:`・`関連:`、その下に答えの行）。書き方は `docs/adr/0012`・`0013` を参照
- 出典の台帳：`docs/sources.md`（どこから取った資料か、転載の条件、中身）。取ってきたファイルの控えは `sources-raw/`（git に入れない）
- 用語集：`data/glossary.md`（仮データ・未監修）
- 索引：`assets/rag/index.json`（`npm run index` で作り直す。QA の質問・言い換えと答えの行のベクトル、関連する資料、用語集）
- プロンプト・閾値：`src/rag/config.json`
- モデルは git に入れず、`npm run models` でダウンロードする。iOS では config plugin（`plugins/with-bundled-models.js`）がアプリ本体に同梱する

## よく使うコマンド

```sh
npm install
npm run models          # モデルを models/ にダウンロード（約1.4GB）
npm run index           # 原本（data/qa）・用語集を書き換えたら索引を作り直す
npm run typecheck && npx expo lint
npm run web:build && npm run web:serve   # web 版を http://localhost:8081 で動かす

# PC（Windows/Linux/Mac）で、アプリと同じ検索・要点選びを試す（src/rag/rag.ts をそのまま使う）
npm run ask -- "道に迷った" "雨で寒い"   # 質問なしなら決まった質問を一通り
npm run ask -- --no-llm "クマ"          # 検索だけ（速い）
npm run ask -- --json out.json "…"     # 結果を JSON にも書き出す
npm run playground                      # ブラウザで LLM と会話する（http://localhost:8082）

# 比較用の古いスクリプト（原本を QA にする前の検索のまま。今のアプリとは結果がずれる）
node scripts/eval-hybrid.mjs     # 原文の要点＋あわせて確認
node scripts/eval-models.mjs <model.gguf> <出力.json> [プロンプト.json]   # LLM・プロンプトの比較
node scripts/eval-cite.mjs       # 作り話の行を出典の点数で見分けられるか
```

## iPhone で試す

EAS Build でクラウドビルドし、TestFlight で入れる。EAS では `eas-build-post-install` でモデルをダウンロードしてから prebuild する。

## ライセンス

- LFM3-1.7B：LFM Open License v1.0（ライセンス文をアプリに同梱する）
- EmbeddingGemma：Gemma 利用規約
