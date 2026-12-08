// ルールベースの答え：質問 → 概念を拾う → 問いの型を見る → 返信文の表から 1 つ選ぶ。
// LLM も埋め込みも使わない。同じ質問には毎回同じ返信が出る。
//
// データは assets/rag/rules.json（scripts/build-rules.mjs が data/rules・data/replies から作る）。
// 設計は docs/designs/D-1-rule-tree.md。

/** offtopic＝緊急でない話の印（「何月」「費用」「選び方」）。あれば、命に関わる困りごとがない限り該当なしにする */
export type ConceptKind = 'situation' | 'condition' | 'action' | 'offtopic';

export type Concept = { name: string; kind: ConceptKind; danger: number; /** この概念があれば、あるとみなす概念（「救助を待つ」→ 救助） */ implies: string[]; /** 弱い語だけで拾ったときは、ここにある概念があれば取り下げる（「腕を蜂に刺されて腫れた」→ けがではなくハチ） */ yieldsTo: string[] };

/** 辞書の 1 語（正規化ずみ）。concept が null の語は、誤爆を防ぐために先に食わせるだけの語 */
export type Term = { text: string; concept: string | null; weight: number };

export type ReplyLine = { text: string; sources: string[] };

export type Reply = {
  id: string;
  /** 全部そろったときだけ候補になる概念 */
  when: string[];
  /** あれば出さない概念 */
  unless: string[];
  type: 'すべて' | '方法' | '可否';
  examples: string[];
  lines: ReplyLine[];
};

export type RulesData = {
  threshold: number;
  concepts: Record<string, Concept>;
  /** 長い順に並べた語 */
  terms: Term[];
  intents: { 方法: string[]; 可否: string[] };
  negation: string;
  replies: Reply[];
  noHitId: string;
  /** offtopic の印があっても答える、困りごとの危険度の下限 */
  severeDanger: number;
};

/** strong：強い語が 1 つでもあった */
export type Detected = { name: string; score: number; words: string[]; strong: boolean };

export type RouteResult = {
  question: string;
  normalized: string;
  /** 落ちた返信の番号 */
  replyId: string;
  /** 返信が拾いきれていない、ほかの困りごとの返信（危険な順） */
  also: string[];
  intent: '方法' | '可否';
  concepts: Detected[];
  /** 否定されたので数えなかった語 */
  negated: string[];
  via: 'rule' | 'embed' | 'none';
  /** 緊急でない話の印があった */
  offtopic: boolean;
  /** 埋め込みで探したときの、いちばん近い例の点数 */
  embedScore?: number;
};

/** 返信の「例:」のベクトル（scripts/build-rule-vectors.mjs が作る） */
export type ExampleVectors = { model: string; prefix: string; minScore: number; items: { id: string; text: string; vector: number[] }[] };

/** 全角半角・大文字小文字・カタカナとひらがなの違いをなくし、空白を消す */
export function normalizeText(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, '');
}

export function detect(text: string, data: RulesData): { concepts: Detected[]; negated: string[] } {
  const neg = new RegExp(data.negation);
  const found = new Map<string, Detected>();
  const negated: string[] = [];
  let i = 0;
  while (i < text.length) {
    const t = data.terms.find((x) => text.startsWith(x.text, i));
    if (!t) {
      i += 1;
      continue;
    }
    i += t.text.length;
    if (!t.concept) continue;
    if (neg.test(text.slice(i, i + 10))) {
      negated.push(t.text);
      continue;
    }
    const d = found.get(t.concept) ?? { name: t.concept, score: 0, words: [], strong: false };
    d.score += t.weight;
    if (t.weight >= 2) d.strong = true;
    d.words.push(t.text);
    found.set(t.concept, d);
  }
  let concepts = [...found.values()].filter((d) => d.score >= data.threshold);
  const names = new Set(concepts.map((c) => c.name));
  concepts = concepts.filter((c) => c.strong || !(data.concepts[c.name]?.yieldsTo ?? []).some((y) => names.has(y)));
  for (const c of [...concepts]) {
    for (const name of data.concepts[c.name]?.implies ?? []) {
      if (!concepts.some((x) => x.name === name)) concepts.push({ name, score: data.threshold, words: [`(${c.name})`], strong: c.strong });
    }
  }
  return { concepts, negated };
}

export function intentOf(text: string, data: RulesData): '方法' | '可否' {
  if (data.intents.方法.some((w) => text.includes(w))) return '方法';
  if (data.intents.可否.some((w) => text.includes(w))) return '可否';
  return '方法';
}

function candidates(have: Set<string>, intent: '方法' | '可否', data: RulesData): Reply[] {
  return data.replies.filter(
    (r) =>
      r.when.length > 0 &&
      r.when.every((c) => have.has(c)) &&
      !r.unless.some((c) => have.has(c)) &&
      (r.type === 'すべて' || r.type === intent),
  );
}

/** focus（いちばん危ない困りごと）を含む返信を優先し、そのうえで条件の多い（詳しい）返信を選ぶ */
function best(cands: Reply[], focus: string | null, intent: '方法' | '可否', data: RulesData): Reply | null {
  let top: Reply | null = null;
  let topScore = -Infinity;
  for (const r of cands) {
    const danger = Math.max(0, ...r.when.map((c) => data.concepts[c]?.danger ?? 0));
    const score =
      (focus && r.when.includes(focus) ? 1000 : 0) + r.when.length * 10 + (r.type === intent ? 5 : 0) + danger / 1000;
    if (score > topScore) {
      top = r;
      topScore = score;
    }
  }
  return top;
}

export function route(question: string, data: RulesData): RouteResult {
  const normalized = normalizeText(question);
  const { concepts, negated } = detect(normalized, data);
  const intent = intentOf(normalized, data);
  const have = new Set(concepts.map((c) => c.name));
  const situations = concepts
    .map((c) => data.concepts[c.name])
    .filter((c) => c.kind === 'situation')
    .sort((a, b) => b.danger - a.danger)
    .map((c) => c.name);

  const offtopic = concepts.some((c) => data.concepts[c.name]?.kind === 'offtopic');
  const severe = concepts.some((c) => c.strong && data.concepts[c.name].kind === 'situation' && data.concepts[c.name].danger >= data.severeDanger);
  if (offtopic && !severe) {
    return { question, normalized, intent, concepts, negated, replyId: data.noHitId, also: [], via: 'none', offtopic };
  }
  const cands = candidates(have, intent, data);
  const primary = best(cands, situations[0] ?? null, intent, data);
  const base = { question, normalized, intent, concepts, negated };
  if (!primary) return { ...base, replyId: data.noHitId, also: [], via: 'none', offtopic };

  const also: string[] = [];
  for (const s of situations) {
    if (primary.when.includes(s) || also.some((id) => data.replies.find((r) => r.id === id)?.when.includes(s))) continue;
    const r = best(
      cands.filter((c) => c.when.includes(s)),
      s,
      intent,
      data,
    );
    if (r && r.id !== primary.id && !also.includes(r.id)) also.push(r.id);
  }
  return { ...base, replyId: primary.id, also, via: 'rule', offtopic };
}

export function getReply(id: string, data: RulesData): Reply | undefined {
  return data.replies.find((r) => r.id === id);
}

/**
 * ルールで困りごとが 1 つも拾えなかったときだけ、返信の「例:」といちばん近いものを探す。
 * 緊急でない話の印があるとき・点数が minScore 未満のときは、該当なしのまま。
 * embed は正規化ずみ（長さ 1）のベクトルを返すこと。
 */
export async function routeWithFallback(
  question: string,
  data: RulesData,
  vectors: ExampleVectors | null,
  embed: ((text: string) => Promise<number[]>) | null,
): Promise<RouteResult> {
  const r = route(question, data);
  if (r.via !== 'none' || r.offtopic || !vectors || !embed) return r;
  const q = await embed(vectors.prefix + question);
  let best: { id: string; score: number } | null = null;
  for (const it of vectors.items) {
    let s = 0;
    for (let i = 0; i < q.length; i++) s += q[i] * it.vector[i];
    if (!best || s > best.score) best = { id: it.id, score: s };
  }
  if (!best || best.score < vectors.minScore || best.id === data.noHitId) return { ...r, embedScore: best?.score };
  return { ...r, replyId: best.id, via: 'embed', embedScore: best.score };
}
