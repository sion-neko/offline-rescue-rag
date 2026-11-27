# A-3 答えの本体は原文、AI の要約はボタンで作るおまけ

- 詳しく：ADR 0006

## 概要
A-1の結果より、LLMの精度が悪いことが分かったため、ベクトル検索の状態のままでいいのでは？という案。  
ユーザーの複雑な問いに答えられない、会話にならないなどの問題があるのでなし。
実際昔の問い合わせボットとかこれだったと思うけど使う気にならんかったしな。

## 処理フロー

- **検索**：A-1 と同じ
- **回答**：<u>いちばん近い見出し＋本文の原文を、そのまま出す</u>。

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 480}}}%%
flowchart TD
  Q["質問：みちにまよった"]:::out
  Q --> S1["<b>近い見出し＋本文を選ぶ</b><br>A-1 と同じ"]:::emb
  S1 --> A1["<b>★ 原文をそのまま出す</b><br>1 位の見出し＋本文を、書き換えずに画面に出す<br>例：「道に迷ったときの鉄則」の全行"]:::rule
  A1 --> A2["<b>要約する（ボタンを押したときだけ）</b><br>A-1 と同じ要約を、原文の下におまけとして出す"]:::llm
  A2 --> O["画面：原文 ＋ AI の要約"]:::out
  class A1 key
  classDef llm fill:#fde2c8,stroke:#c77b30,color:#000
  classDef rule fill:#d6ecdc,stroke:#3f8a5a,color:#000
  classDef emb fill:#dbe6f6,stroke:#4a6fa5,color:#000
  classDef out fill:#f2f2f2,stroke:#888,color:#000
  classDef key stroke:#d62728,stroke-width:4px
```

## 特徴
- 原本・検索・要約のプロンプト：A-1 と同じ

> コードはコミット `f4f82e6`

## ダメだったこと
- 安全だが、LLM がほとんど役に立っていない。答えは原文を出すだけで、検索システムと変わらない
