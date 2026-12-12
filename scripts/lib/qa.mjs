// 原本（data/qa/*.md）を読んで QA の配列にする。build-index.mjs と qa-html.mjs で共有する
import { readFileSync, readdirSync } from "node:fs";

const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, "");
const splitList = (s) => s.split(/[,、]/).map((x) => x.trim()).filter(Boolean);

export function readQa(root) {
  const chunks = [];
  for (const file of readdirSync(root + "data/qa").filter((f) => f.endsWith(".md")).sort()) {
    const source = file.replace(/\.md$/, "");
    // Windows では git が CRLF で取り出すことがあるので、改行を LF にそろえて読む
    const body = stripComments(readFileSync(root + "data/qa/" + file, "utf8").replace(/\r\n/g, "\n"));
    for (const part of body.split(/^## /m).slice(1)) {
      const [title, ...rest] = part.split("\n");
      let category = "その他";
      let aliases = [];
      let relatedTitles = null;
      let sources = [];
      const sentences = [];
      for (const raw of rest) {
        const line = raw.trim();
        if (!line) continue;
        let m;
        if ((m = line.match(/^分類:\s*(.+)$/))) category = m[1].trim();
        else if ((m = line.match(/^言い換え:\s*(.+)$/))) aliases = splitList(m[1]);
        else if ((m = line.match(/^関連:\s*(.+)$/))) relatedTitles = m[1].split(/,\s*/).map((x) => x.trim()).filter(Boolean);
        else if ((m = line.match(/^出典:\s*(.+)$/))) sources = splitList(m[1]);
        else sentences.push(line);
      }
      if (!sentences.length) continue;
      chunks.push({ id: `${source}-${chunks.length}`, source, category, title: title.trim(), aliases, text: sentences.join("\n"), sentences, relatedTitles, sources });
    }
  }
  return chunks;
}
