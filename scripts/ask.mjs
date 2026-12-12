// アプリと同じ「検索 → 要点選び」を PC で試す。検索・要点選びのコードは src/rag/rag.ts をそのまま使い、
// エンジンだけ node-llama-cpp に差し替える（iPhone の llama.rn・web の wllama と同じモデル・同じ設定）。
// 使い方:
//   npm run ask -- "道に迷った" "雨で寒い"   質問を並べて試す
//   npm run ask -- --no-llm "クマ"           検索だけ（速い）
//   npm run ask -- --json out.json "…"      結果を JSON にも書き出す
//   npm run ask                              質問なしなら、決まった質問を一通り試す
import { register } from "node:module";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

// 型を消すオプションを付けて、自分自身を起動し直す
if (!process.execArgv.includes("--experimental-strip-types")) {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
register("./lib/ts-hooks.mjs", import.meta.url);

const root = fileURLToPath(new URL("..", import.meta.url));
const { search, summarize, ragIndex, ragConfig } = await import(pathToFileURL(root + "src/rag/rag.ts").href);
const { createStore } = await import(pathToFileURL(root + "src/rag/store.web.ts").href);
const { getLlama, LlamaChatSession } = await import("node-llama-cpp");

const args = process.argv.slice(2);
const noLlm = args.includes("--no-llm");
const jsonAt = args.indexOf("--json");
const jsonPath = jsonAt >= 0 ? args[jsonAt + 1] : null;
const questions = args.filter((a, i) => !a.startsWith("--") && !(jsonAt >= 0 && i === jsonAt + 1));
const DEFAULT = [
  "道に迷った",
  "もうすぐ暗くなる",
  "寒くて震えが止まらない",
  "クマに出会った",
  "電波がなくて助けを呼べない",
  "雨で濡れて寒いし、電波も入らない",
  "仲間がけがをして動けない",
  "ハチに刺された",
  "カレーの作り方を教えて",
];

// --- エンジン（src/ai/types.ts の Engine と同じ形） ---
const llama = await getLlama({ gpu: false });
const em = await llama.loadModel({ modelPath: root + "models/embed.gguf" });
const ec = await em.createEmbeddingContext();
let lc = null;
const engine = {
  name: "node-llama-cpp",
  async loadEmbed() {},
  async loadLlm() {
    const lm = await llama.loadModel({ modelPath: root + "models/llm.gguf" });
    lc = await lm.createContext({ contextSize: 4096 });
  },
  async embed(text) {
    return Array.from((await ec.getEmbeddingFor(text)).vector);
  },
  async generate(messages, options) {
    const seq = lc.getSequence();
    const system = messages.find((m) => m.role === "system")?.content;
    const user = messages.filter((m) => m.role === "user").at(-1).content;
    const sess = new LlamaChatSession({ contextSequence: seq, systemPrompt: system });
    const t = Date.now();
    let tokens = 0;
    // アプリと同じく考える過程は使わない（llama.rn・wllama の enable_thinking: false にあたる）
    const raw = await sess.prompt(user, { maxTokens: options.maxTokens, temperature: options.temperature, budgets: { thoughtTokens: 0 }, onTextChunk: () => (tokens += 1) });
    seq.dispose();
    const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    return { text, tokens, tokensPerSecond: tokens / ((Date.now() - t) / 1000) };
  },
};
if (!noLlm) await engine.loadLlm();
const store = createStore();
await store.init(ragIndex);

// --- 実行 ---
const out = [];
for (const q of questions.length ? questions : DEFAULT) {
  const r = await search(q, engine, store);
  console.log(`\n### ${q}${r.urgent ? "  ［すぐ通報］" : ""}${r.weak ? "  ［関係が薄いかも］" : ""}`);
  console.log("  候補: " + r.hits.map((h) => `${h.score.toFixed(3)} ${h.chunk.title}`).join(" / "));
  if (!r.top) {
    console.log("  → 該当なし: " + ragConfig.noHitAnswer);
    out.push({ question: q, top: null, hits: r.hits.map((h) => ({ title: h.chunk.title, score: h.score })) });
    continue;
  }
  console.log(`  使う: ${r.used.map((h) => h.chunk.title).join(" ＋ ")}`);
  let s = null;
  if (!noLlm) {
    s = await summarize(r, engine);
    console.log(`  AI が選んだ要点（${s.timings.generateMs}ms、原文と合わず捨てた行 ${s.dropped}）:`);
    for (const p of s.picks) console.log(`    ・${p.chunk.sentences[p.lineIndex]}  (${p.score.toFixed(2)}［${p.chunk.title}］)`);
  }
  out.push({
    question: q,
    top: r.top.chunk.title,
    used: r.used.map((h) => ({ title: h.chunk.title, score: h.score })),
    hits: r.hits.map((h) => ({ title: h.chunk.title, score: h.score })),
    picks: s?.picks.map((p) => ({ line: p.chunk.sentences[p.lineIndex], title: p.chunk.title, score: p.score })),
    dropped: s?.dropped,
  });
}
if (jsonPath) writeFileSync(jsonPath, JSON.stringify(out, null, 2));
