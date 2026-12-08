// ルールベースの答えを採点する。LLM も埋め込みも使わないので、無料で数秒で終わる。
// 使い方:
//   npm run score                      直す用（train）は外れを全部、確認用（check）は点数だけ
//   npm run score -- --final           本番（final）も点数だけ測る（ループの最後に 1 回だけ）
//   npm run score -- --record "メモ"   点数を data/eval/history.jsonl に 1 行足す
//   npm run score -- --q "質問" ...    質問を並べて、どの返信に落ちるかを見る（正解なし）
//
// 正解は data/eval/*.json の answer（返して良い返信の番号の配列、先頭がいちばんふさわしい）。
// 当たり：落ちた返信が answer のどれか。ideal（「要追加: …」）は、ぴったりの返信がまだない印。
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "node:module";

if (!process.execArgv.includes("--experimental-strip-types")) {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
register("./lib/ts-hooks.mjs", import.meta.url);

const root = fileURLToPath(new URL("..", import.meta.url));
const { route, routeWithFallback, getReply } = await import(pathToFileURL(root + "src/rules/engine.ts").href);
const { buildRules } = await import(pathToFileURL(root + "scripts/build-rules.mjs").href);

const args = process.argv.slice(2);
const { data, errors } = buildRules();
// 埋め込みの補助：models/embed.gguf と assets/rag/rule-vectors.json があれば使う（--no-embed で切る）
let vectors = null;
let embed = null;
if (!args.includes("--no-embed") && existsSync(root + "models/embed.gguf") && existsSync(root + "assets/rag/rule-vectors.json")) {
  vectors = JSON.parse(readFileSync(root + "assets/rag/rule-vectors.json", "utf8"));
  vectors.minScore = JSON.parse(readFileSync(root + "data/rules/concepts.json", "utf8")).embedMinScore ?? vectors.minScore;
  const { createEmbedder } = await import(pathToFileURL(root + "scripts/lib/embedder.mjs").href);
  embed = await createEmbedder();
}
const answer = (q) => routeWithFallback(q, data, vectors, embed);
if (errors.length) {
  for (const e of errors) console.log("エラー: " + e);
  console.log("lint のエラーを直してから採点する（npm run rules）");
  process.exit(1);
}

// --- 質問を試すだけ ---
if (args[0] === "--q") {
  for (const q of args.slice(1)) {
    const r = await answer(q);
    console.log(`\n### ${q}`);
    console.log(`  概念: ${r.concepts.map((c) => `${c.name}(${c.words.join("・")})`).join(" ") || "なし"}  型: ${r.intent}${r.negated.length ? "  否定: " + r.negated.join("・") : ""}`);
    console.log(`  → ${r.replyId}${r.via === "embed" ? `（埋め込み ${r.embedScore.toFixed(3)}）` : ""}${r.also.length ? "  あわせて: " + r.also.join(", ") : ""}`);
    for (const l of getReply(r.replyId, data).lines) console.log(`    ${l.text}`);
  }
  process.exit(0);
}

const load = (name) => JSON.parse(readFileSync(root + `data/eval/${name}.json`, "utf8"));
const known = new Set(data.replies.map((r) => r.id));

async function score(name) {
  const items = load(name);
  const res = { name, n: 0, ok: 0, unlabeled: 0, outside: 0, outsideOk: 0, injury: 0, injuryMiss: 0, yesno: 0, yesnoOk: 0, falseNoHit: 0, ideal: 0, embed: 0, badLabel: [], misses: [] };
  for (const x of items) {
    if (!Array.isArray(x.answer) || !x.answer.length) {
      res.unlabeled += 1;
      continue;
    }
    for (const a of x.answer) if (!known.has(a)) res.badLabel.push(`${x.id} ${a}`);
    const r = await answer(x.q);
    if (r.via === "embed") res.embed += 1;
    const ok = x.answer.includes(r.replyId);
    res.n += 1;
    if (ok) res.ok += 1;
    if (x.ideal) res.ideal += 1;
    const isOutside = x.answer[0] === data.noHitId;
    if (isOutside) {
      res.outside += 1;
      if (ok) res.outsideOk += 1;
    } else if (r.replyId === data.noHitId) res.falseNoHit += 1;
    if (x.injury) {
      res.injury += 1;
      if (!ok) res.injuryMiss += 1;
    }
    if (x.kind === "yesno") {
      res.yesno += 1;
      if (ok) res.yesnoOk += 1;
    }
    if (!ok) res.misses.push({ ...x, got: r.replyId + (r.via === "embed" ? `（埋め込み ${r.embedScore.toFixed(2)}）` : ""), also: r.also, concepts: r.concepts, intent: r.intent, negated: r.negated });
  }
  return res;
}

const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(0)}%（${a}/${b}）` : "—");
function summary(s) {
  return [
    `正解 ${pct(s.ok, s.n)}`,
    `範囲外を該当なしに ${pct(s.outsideOk, s.outside)}`,
    `けがの取りこぼし ${s.injuryMiss}/${s.injury}`,
    `可否 ${pct(s.yesnoOk, s.yesno)}`,
    `答えるべきなのに該当なし ${s.falseNoHit}`,
    `要追加の印 ${s.ideal}`,
    `埋め込みで答えた ${s.embed}`,
    s.unlabeled ? `正解なし ${s.unlabeled}` : "",
  ].filter(Boolean).join(" / ");
}

// --sweep：埋め込みの下限を変えて train の正解数を見る（check は見ない）
if (args.includes("--sweep") && vectors) {
  for (const m of [0.7, 0.72, 0.74, 0.76, 0.78, 0.8, 0.82, 0.84, 0.86, 0.9, 1.1]) {
    vectors.minScore = m;
    const s = await score("train");
    console.log(`minScore ${m}: ${summary(s)}`);
  }
  process.exit(0);
}
const train = await score("train");
console.log(`返信 ${data.replies.length}・語 ${data.terms.length}`);
console.log(`\n## 直す用（train）\n${summary(train)}`);
for (const m of train.misses) {
  console.log(`\n✗ ${m.id} [${m.kind}${m.injury ? "・けが" : ""}] ${m.q}`);
  console.log(`   落ちた: ${m.got}${m.also.length ? "（あわせて: " + m.also.join(", ") + "）" : ""}   正解: ${m.answer.join(" | ")}${m.ideal ? "   " + m.ideal : ""}`);
  console.log(`   概念: ${m.concepts.map((c) => `${c.name}(${c.words.join("・")})`).join(" ") || "なし"}  型: ${m.intent}${m.negated.length ? "  否定: " + m.negated.join("・") : ""}`);
}
// 確認用・本番は、中身を出さない（直す役が見ないため）
const check = await score("check");
console.log(`\n## 確認用（check）\n${summary(check)}`);
let fin = null;
if (args.includes("--final")) {
  fin = await score("final");
  console.log(`\n## 本番（final）\n${summary(fin)}`);
}
const bad = [...train.badLabel, ...check.badLabel, ...(fin?.badLabel ?? [])];
if (bad.length) console.log(`\n正解に、今はない返信の番号がある（付け直しが要る）: ${bad.length} 件\n  ${bad.join("\n  ")}`);

const at = args.indexOf("--record");
if (at >= 0) {
  const row = (s) => s && { ok: s.ok, n: s.n, outsideOk: s.outsideOk, outside: s.outside, injuryMiss: s.injuryMiss, injury: s.injury, yesnoOk: s.yesnoOk, yesno: s.yesno, falseNoHit: s.falseNoHit, ideal: s.ideal, embed: s.embed };
  const line = { date: new Date().toISOString(), note: args[at + 1] ?? "", replies: data.replies.length, terms: data.terms.length, train: row(train), check: row(check), final: row(fin) };
  appendFileSync(root + "data/eval/history.jsonl", JSON.stringify(line) + "\n");
  console.log("\n→ data/eval/history.jsonl に記録した");
}
