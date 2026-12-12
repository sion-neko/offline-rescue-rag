# A-2 要約の各行を原文と比べて、作り話を捨てる

- 詳しく：ADR 0006、`scripts/eval-cite.mjs`

## 概要
A-1 の要約が意味を変えるので、要約の各行が原文と似ているかを測って、作り話を見分けようという案。  
ベクトル類似度は話題が同じなら高く出るので、逆の意味（「距離をとる」→「距離を最小限に」）も通してしまい、なし。

## 処理フロー

- **検索**：A-1 と同じ
- **回答**：A-1 と同じく LLM が自由に要約し、<u>原文の行と似ていない要約の行を作り話として捨てる</u>

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 480}}}%%
flowchart TD
  Q["質問：雷が鳴ってきた"]:::out
  Q --> S1["<b>近い見出し＋本文を選ぶ</b><br>A-1 と同じ"]:::emb
  S1 --> A1["<b>要約する</b><br>A-1 と同じ。LLM が自分の言葉でまとめる<br>例：「高い木から距離を最小限にする」"]:::llm
  A1 --> A2["<b>★ 作り話を捨てる</b><br>要約の各行と、原文の各行のベクトル類似度を測る<br>いちばん近い原文の行が 0.78 未満なら、その要約の行を捨てる"]:::emb
  A2 --> O["画面：残った要約の行"]:::out
  class A2 key
  classDef llm fill:#fde2c8,stroke:#c77b30,color:#000
  classDef rule fill:#d6ecdc,stroke:#3f8a5a,color:#000
  classDef emb fill:#dbe6f6,stroke:#4a6fa5,color:#000
  classDef out fill:#f2f2f2,stroke:#888,color:#000
  classDef key stroke:#d62728,stroke-width:4px
```

## 特徴
- 原本・検索・要約のプロンプト：A-1 と同じ

> コードはコミット `f4f82e6` の `src/rag/rag.ts`（`summarize`）

## ダメだったこと
- 真逆の文が本物より高い点数になった。「距離を最小限に」は、原文の「距離をとる」とよく似ていると判定された
- ベクトル類似度は「同じ話題か」を測るもので、意味が逆かどうかは見分けられない
