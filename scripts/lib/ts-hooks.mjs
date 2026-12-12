// Node でアプリの TypeScript（src/）をそのまま読み込むための読み込みフック。
// Metro と同じように、拡張子なしの import を .ts / .tsx に解決し、.json は JSON として読む。
// 型は Node の --experimental-strip-types が消す（scripts/ask.mjs が付けて起動する）。
export async function resolve(specifier, context, next) {
  if ((specifier.startsWith(".") || specifier.startsWith("/")) && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier)) {
    for (const ext of [".ts", ".tsx", "/index.ts"]) {
      try {
        return await next(specifier + ext, context);
      } catch {}
    }
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url.endsWith(".json")) return next(url, { ...context, importAttributes: { type: "json" } });
  return next(url, context);
}
