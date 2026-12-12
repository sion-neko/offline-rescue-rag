// 原本（data/qa/*.md）を、人が読んで確かめる用の HTML にする。原本は md のまま直し、これは見るだけ
// - 禁止の行（〜てはいけない）に色を付ける
// - 出典の番号に、docs/sources.md の資料名と URL を付ける
// 使い方: npm run qa-html（npm run index でも一緒に作る）→ docs/qa.html をブラウザで開く
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readQa } from "./lib/qa.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const chunks = readQa(root);

// docs/sources.md の「### S01 資料名」と、その下の「- URL：…」を拾う
const sources = {};
let cur = null;
for (const line of readFileSync(root + "docs/sources.md", "utf8").replace(/\r\n/g, "\n").split("\n")) {
  const h = line.match(/^### (S\d+) (.+)$/);
  if (h) sources[(cur = h[1])] = { name: h[2].trim(), url: null };
  else if (line.startsWith("## ")) cur = null;
  else if (cur && !sources[cur].url) {
    const u = line.match(/^- URL：(\S+)/);
    if (u) sources[cur].url = u[1];
  }
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const anchor = (title) => "q-" + chunks.findIndex((c) => c.title === title);
const isBan = (s) => /てはいけない/.test(s);

const groups = [];
for (const c of chunks) {
  let g = groups.find((x) => x.category === c.category);
  if (!g) groups.push((g = { category: c.category, chunks: [] }));
  g.chunks.push(c);
}

const sourceLink = (id) => {
  const s = sources[id];
  if (!s) return `<span class="src missing" title="docs/sources.md にない番号">${esc(id)}</span>`;
  const label = `<b>${esc(id)}</b> ${esc(s.name)}`;
  return s.url ? `<a class="src" href="${esc(s.url)}" target="_blank" rel="noopener">${label}</a>` : `<span class="src">${label}</span>`;
};

const card = (c) => `
<article id="${anchor(c.title)}">
  <h3>${esc(c.title)}</h3>
  ${c.aliases.length ? `<p class="aliases">${c.aliases.map((a) => `<span>${esc(a)}</span>`).join("")}</p>` : ""}
  <ol>${c.sentences.map((s) => `<li${isBan(s) ? ' class="ban"' : ""}>${esc(s)}</li>`).join("")}</ol>
  <dl>
    ${c.relatedTitles?.length ? `<dt>関連</dt><dd>${c.relatedTitles.map((t) => `<a href="#${anchor(t)}">${esc(t)}</a>`).join("、")}</dd>` : ""}
    <dt>出典</dt><dd>${c.sources.length ? c.sources.map(sourceLink).join("") : '<span class="src missing">なし</span>'}</dd>
  </dl>
</article>`;

const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>原本 QA 一覧</title>
<style>
:root { --bg:#fafaf8; --card:#fff; --fg:#1d1d1b; --sub:#6b6b66; --line:#e3e2dc; --ban-bg:#fdecea; --ban-fg:#a3261b; --chip:#f0efe9; --link:#2f5fa7; }
@media (prefers-color-scheme: dark) { :root { --bg:#18181a; --card:#222225; --fg:#ecebe6; --sub:#a09f99; --line:#36363a; --ban-bg:#3a2220; --ban-fg:#ff9b8f; --chip:#2e2e32; --link:#8db4f0; } }
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.7 system-ui, "Hiragino Sans", "Yu Gothic UI", sans-serif; }
main { max-width:760px; margin:0 auto; padding:24px 16px 80px; }
h1 { font-size:22px; margin:0 0 4px; }
.meta { color:var(--sub); font-size:13px; margin:0 0 20px; }
nav { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:12px 16px; margin-bottom:28px; }
nav div { margin:4px 0; }
nav b { display:inline-block; min-width:6em; font-size:13px; color:var(--sub); }
nav a { margin-right:12px; white-space:nowrap; }
a { color:var(--link); text-decoration:none; }
a:hover { text-decoration:underline; }
h2 { font-size:15px; color:var(--sub); border-bottom:1px solid var(--line); padding-bottom:4px; margin:32px 0 12px; }
article { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px 18px; margin-bottom:14px; scroll-margin-top:12px; }
article:target { outline:2px solid var(--link); }
h3 { font-size:17px; margin:0 0 6px; }
.aliases { margin:0 0 8px; display:flex; flex-wrap:wrap; gap:4px; }
.aliases span { background:var(--chip); color:var(--sub); font-size:12px; border-radius:99px; padding:1px 9px; }
ol { margin:0 0 10px; padding-left:1.6em; }
li { padding:2px 4px; border-radius:4px; }
li.ban { background:var(--ban-bg); color:var(--ban-fg); font-weight:600; }
dl { display:grid; grid-template-columns:3em 1fr; gap:2px 8px; margin:0; font-size:13px; color:var(--sub); }
dt { font-weight:600; } dd { margin:0; }
.src { display:block; } .src.missing { color:var(--ban-fg); }
</style>
</head>
<body>
<main>
<h1>原本 QA 一覧</h1>
<p class="meta">data/qa/*.md から自動で作った確認用のページ（${chunks.length} QA・${chunks.reduce((s, c) => s + c.sentences.length, 0)} 行）。直すときは md を直して <code>npm run qa-html</code>。赤い行は禁止。</p>
<nav>${groups.map((g) => `<div><b>${esc(g.category)}</b>${g.chunks.map((c) => `<a href="#${anchor(c.title)}">${esc(c.title)}</a>`).join("")}</div>`).join("")}</nav>
${groups.map((g) => `<h2>${esc(g.category)}</h2>${g.chunks.map(card).join("")}`).join("\n")}
</main>
</body>
</html>
`;

writeFileSync(root + "docs/qa.html", html);
console.log(`wrote docs/qa.html（${chunks.length} QA）`);
