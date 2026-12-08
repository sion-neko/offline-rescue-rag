// PC で EmbeddingGemma を動かす（アプリと同じモデル）。正規化したベクトルを返す関数を作る。
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../..", import.meta.url));
export async function createEmbedder() {
  const { getLlama } = await import("node-llama-cpp");
  const llama = await getLlama({ gpu: false });
  const model = await llama.loadModel({ modelPath: root + "models/embed.gguf" });
  const ctx = await model.createEmbeddingContext();
  const cache = new Map();
  return async (text) => {
    if (cache.has(text)) return cache.get(text);
    const v = Array.from((await ctx.getEmbeddingFor(text)).vector);
    const n = Math.hypot(...v) || 1;
    const out = v.map((x) => x / n);
    cache.set(text, out);
    return out;
  };
}
