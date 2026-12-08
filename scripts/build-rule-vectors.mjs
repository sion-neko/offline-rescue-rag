// 返信の「例:」を埋め込みにして assets/rag/rule-vectors.json に書く（ルールで拾えないときの補助）。
// 使い方: npm run rule-vectors   （models/embed.gguf が要る。npm run models）
// 点数の下限 minScore は data/rules/concepts.json の embedMinScore。
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "node:module";

if (!process.execArgv.includes("--experimental-strip-types")) {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
register("./lib/ts-hooks.mjs", import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
const { buildRules } = await import(pathToFileURL(root + "scripts/build-rules.mjs").href);
const { createEmbedder } = await import(pathToFileURL(root + "scripts/lib/embedder.mjs").href);

const { data } = buildRules();
const dict = JSON.parse(readFileSync(root + "data/rules/concepts.json", "utf8"));
const cfg = JSON.parse(readFileSync(root + "src/rag/config.json", "utf8"));
const embed = await createEmbedder();
const items = [];
for (const r of data.replies) for (const text of r.examples) items.push({ id: r.id, text, vector: (await embed(cfg.similarityPrefix + text)).map((x) => Math.round(x * 1e4) / 1e4) });
writeFileSync(root + "assets/rag/rule-vectors.json", JSON.stringify({ model: cfg.embedModel, prefix: cfg.similarityPrefix, minScore: dict.embedMinScore ?? 0.8, items }));
console.log(`例 ${items.length} → assets/rag/rule-vectors.json`);
process.exit(0);
