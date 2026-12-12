// アプリの LLM（models/llm.gguf）とブラウザで会話する試し場。
// システムプロンプト・温度・考える過程の有無を画面で変えられ、アプリの検索結果を資料として差し込める。
// 使い方: npm run playground  →  http://localhost:8082
import { register } from "node:module";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";

// アプリの TS（src/rag/rag.ts）を読むため、型を消すオプションを付けて起動し直す（scripts/ask.mjs と同じ）
if (!process.execArgv.includes("--experimental-strip-types")) {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
register("./lib/ts-hooks.mjs", import.meta.url);

const root = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.env.PORT ?? 8082);
const { search, ragIndex, ragConfig } = await import(pathToFileURL(root + "src/rag/rag.ts").href);
const { createStore } = await import(pathToFileURL(root + "src/rag/store.web.ts").href);
const { getLlama, LlamaChatSession } = await import("node-llama-cpp");

console.log("モデルを読み込み中…");
const llama = await getLlama({ gpu: false });
const em = await llama.loadModel({ modelPath: root + "models/embed.gguf" });
const ec = await em.createEmbeddingContext();
const lm = await llama.loadModel({ modelPath: root + "models/llm.gguf" });
const lc = await lm.createContext({ contextSize: 8192 });
const seq = lc.getSequence();
const store = createStore();
await store.init(ragIndex);
const engine = { embed: async (t) => Array.from((await ec.getEmbeddingFor(t)).vector) };

let session = null;
let sessionSystem = null;
const ensureSession = (system) => {
  if (!session || system !== sessionSystem) {
    session?.dispose({ disposeSequence: false });
    session = new LlamaChatSession({ contextSequence: seq, systemPrompt: system || undefined });
    sessionSystem = system;
  }
  return session;
};
let busy = false;

const readBody = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => ok(b ? JSON.parse(b) : {})); });
const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");

createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  try {
    if (path === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(readFileSync(root + "scripts/playground.html"));
    } else if (path === "/defaults") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ system: ragConfig.systemPrompt, temperature: ragConfig.generation.temperature, maxTokens: ragConfig.generation.maxTokens }));
    } else if (path === "/context" && req.method === "POST") {
      // アプリと同じ検索で QA を拾い、アプリと同じ形のユーザー文を作って返す（送る前に画面で編集できる）
      const { question } = await readBody(req);
      const r = await search(question, engine, store);
      const context = r.used.map((h) => fill(ragConfig.contextTemplate, { title: h.chunk.title, text: h.chunk.text })).join("\n\n");
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        message: r.used.length ? fill(ragConfig.userTemplate, { context, question }) : question,
        hits: r.hits.map((h) => `${h.score.toFixed(3)} ${h.chunk.title}${r.used.includes(h) ? "（使う）" : ""}`),
      }));
    } else if (path === "/reset" && req.method === "POST") {
      session?.resetChatHistory();
      res.writeHead(200).end("ok");
    } else if (path === "/chat" && req.method === "POST") {
      if (busy) return res.writeHead(409).end("生成中です");
      busy = true;
      const { message, system, temperature, maxTokens, thinking } = await readBody(req);
      const s = ensureSession(system);
      res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
      const t = Date.now();
      let n = 0;
      try {
        await s.prompt(message, {
          temperature: Number(temperature),
          maxTokens: Number(maxTokens),
          ...(thinking ? {} : { budgets: { thoughtTokens: 0 } }),
          onResponseChunk: (c) => {
            n += 1;
            res.write(JSON.stringify({ kind: c.type === "segment" ? c.segmentType : "text", text: c.text }) + "\n");
          },
        });
        res.end(JSON.stringify({ kind: "done", ms: Date.now() - t, tokens: n }) + "\n");
      } finally {
        busy = false;
      }
    } else {
      res.writeHead(404).end();
    }
  } catch (e) {
    busy = false;
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end(String(e));
  }
}).listen(port, () => console.log(`http://localhost:${port}`));
