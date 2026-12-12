// data/rules/concepts.json と data/replies/*.md から assets/rag/rules.json を作り、決まりを確かめる（lint）。
// 使い方: npm run rules        （エラーがあれば 1 で終わる）
//
// 確かめること
// - 返信の番号の重複、「いつ:」「除く:」に辞書にない概念
// - 本文の各行の出典：[S01] は docs/sources.md にある番号か。[-]・[アプリ] は data/rules/fixed-lines.json にある行か
// - 出典のない行、本文のない返信、例のない返信（警告）
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "node:module";

if (!process.execArgv.includes("--experimental-strip-types")) {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
register("./lib/ts-hooks.mjs", import.meta.url);

const root = fileURLToPath(new URL("..", import.meta.url));
const { normalizeText } = await import(pathToFileURL(root + "src/rules/engine.ts").href);

export function buildRules() {
  const errors = [];
  const warnings = [];
  const dict = JSON.parse(readFileSync(root + "data/rules/concepts.json", "utf8"));
  const fixed = JSON.parse(readFileSync(root + "data/rules/fixed-lines.json", "utf8"));
  const sourceIds = new Set([...readFileSync(root + "docs/sources.md", "utf8").matchAll(/^### (S\d+)/gm)].map((m) => m[1]));

  // 概念と語
  const concepts = {};
  const termMap = new Map();
  const addTerm = (raw, concept, weight) => {
    const text = normalizeText(raw);
    if (!text) return;
    const prev = termMap.get(text);
    if (prev && prev.concept !== concept) {
      // 同じ語が 2 つの概念にあるときは、強いほうを残す（同じ強さなら先に書いたほう）
      warnings.push(`語「${raw}」が「${prev.concept}」と「${concept}」の両方にある`);
      if (prev.weight >= weight) return;
    }
    termMap.set(text, { text, concept, weight });
  };
  for (const w of dict.ignore) addTerm(w, null, 0);
  for (const [name, c] of Object.entries(dict.concepts)) {
    if (!["situation", "condition", "action", "offtopic"].includes(c.kind)) errors.push(`概念「${name}」の kind が不正: ${c.kind}`);
    concepts[name] = { name, kind: c.kind, danger: c.danger ?? 0, implies: c.implies ?? [], yieldsTo: c.yieldsTo ?? [] };
    for (const w of c.strong ?? []) addTerm(w, name, 2);
    for (const w of c.weak ?? []) addTerm(w, name, 1);
  }
  // ignore の語は概念の語に上書きされないようにする
  for (const w of dict.ignore) termMap.set(normalizeText(w), { text: normalizeText(w), concept: null, weight: 0 });
  for (const c of Object.values(concepts)) for (const i of c.implies) if (!concepts[i]) errors.push(`概念「${c.name}」の implies に辞書にない概念: ${i}`);
  const terms = [...termMap.values()].sort((a, b) => b.text.length - a.text.length);
  const intents = { 方法: dict.intents.方法.map(normalizeText), 可否: dict.intents.可否.map(normalizeText) };

  // 返信
  const replies = [];
  const dir = root + "data/replies/";
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
    const md = readFileSync(dir + file, "utf8").replace(/<!--[\s\S]*?-->/g, "");
    for (const block of md.split(/^## /m).slice(1)) {
      const [head, ...rest] = block.split("\n");
      const id = head.trim();
      const r = { id, when: [], unless: [], type: "すべて", examples: [], lines: [], file };
      for (const line of rest.map((l) => l.trim()).filter(Boolean)) {
        const m = line.match(/^(いつ|除く|型|例):\s*(.*)$/);
        if (m) {
          const list = m[2].split(/[,、]/).map((x) => x.trim()).filter(Boolean);
          if (m[1] === "いつ") r.when = list;
          if (m[1] === "除く") r.unless = list;
          if (m[1] === "例") r.examples = list;
          if (m[1] === "型") r.type = m[2].trim() || "すべて";
          continue;
        }
        const s = line.match(/^(.*?)\s*\[([^\]]+)\]$/);
        if (!s) {
          errors.push(`[${id}] 出典のない行: ${line}`);
          continue;
        }
        const text = s[1].trim();
        const tags = s[2].split(/[,、]/).map((x) => x.trim());
        if (tags.length === 1 && (tags[0] === "-" || tags[0] === "アプリ")) {
          if (!fixed[tags[0]].includes(text)) errors.push(`[${id}] [${tags[0]}] は fixed-lines.json にある行だけ: ${text}`);
        } else {
          for (const t of tags) if (!sourceIds.has(t)) errors.push(`[${id}] docs/sources.md にない出典 ${t}: ${text}`);
        }
        r.lines.push({ text, sources: tags });
      }
      if (replies.some((x) => x.id === id)) errors.push(`返信の番号が重複: ${id}`);
      if (!["すべて", "方法", "可否"].includes(r.type)) errors.push(`[${id}] 型が不正: ${r.type}`);
      for (const c of [...r.when, ...r.unless]) if (!concepts[c]) errors.push(`[${id}] 辞書にない概念: ${c}`);
      if (!r.lines.length) errors.push(`[${id}] 本文がない`);
      if (!r.examples.length) warnings.push(`[${id}] 例がない`);
      if (r.type === "可否" && r.when.length < 2 && !r.when.some((c) => concepts[c]?.kind === "action")) warnings.push(`[${id}] 可否の返信なのに行動の概念がない`);
      replies.push(r);
    }
  }
  const noHit = replies.find((r) => r.when.length === 0);
  if (!noHit) errors.push("「いつ:」が空の返信（該当なし）がない");

  const data = { threshold: dict.threshold, concepts, terms, intents, negation: dict.negation, severeDanger: dict.severeDanger ?? 85, replies, noHitId: noHit?.id ?? "" };
  return { data, errors, warnings };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { data, errors, warnings } = buildRules();
  for (const w of warnings) console.log("警告: " + w);
  for (const e of errors) console.log("エラー: " + e);
  writeFileSync(root + "assets/rag/rules.json", JSON.stringify(data));
  console.log(`返信 ${data.replies.length}、概念 ${Object.keys(data.concepts).length}、語 ${data.terms.length} → assets/rag/rules.json`);
  process.exit(errors.length ? 1 : 0);
}
