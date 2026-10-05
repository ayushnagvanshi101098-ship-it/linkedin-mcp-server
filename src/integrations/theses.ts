import * as fs from "node:fs";
import { THESES_PATH, ARCS_PATH } from "./memory_paths.js";

export interface ContradictionMatch {
  title: string;
  source: "thesis" | "arc";
  overlap_score: number;
  top_keywords: string[];
}

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "is", "are", "was", "were", "be", "been", "being",
  "of", "to", "in", "on", "at", "for", "with", "by", "from", "as", "that", "this", "it",
  "its", "his", "her", "their", "our", "your", "my", "we", "you", "they", "them", "i",
  "not", "no", "do", "does", "did", "have", "has", "had", "will", "would", "should", "can",
  "about", "into", "through", "over", "under", "up", "down", "out", "off",
]);

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
}

function extractTitles(markdown: string): { title: string; body: string }[] {
  const lines = markdown.split("\n");
  const out: { title: string; body: string }[] = [];
  let current: { title: string; body: string } | null = null;
  for (const line of lines) {
    const h3 = line.match(/^###\s+\d+\.\s+"?([^"\n]+?)"?\s*$/);
    if (h3) {
      if (current) out.push(current);
      current = { title: h3[1].trim(), body: "" };
    } else if (current) {
      current.body += line + "\n";
    }
  }
  if (current) out.push(current);
  return out;
}

function overlapScore(
  postTokens: Set<string>,
  refTokens: string[],
): { score: number; overlap: string[] } {
  const refSet = new Set(refTokens);
  const shared: string[] = [];
  for (const t of postTokens) if (refSet.has(t)) shared.push(t);
  const score =
    refTokens.length === 0 ? 0 : shared.length / Math.sqrt(refTokens.length);
  return { score, overlap: shared };
}

export function checkContradictions(
  text: string,
  opts?: { thesesPath?: string; arcsPath?: string; topN?: number },
): ContradictionMatch[] {
  const thesesPath = opts?.thesesPath ?? THESES_PATH;
  const arcsPath = opts?.arcsPath ?? ARCS_PATH;
  const topN = opts?.topN ?? 3;

  const postTokens = new Set(tokenize(text));
  const matches: ContradictionMatch[] = [];

  for (const [source, p] of [
    ["thesis", thesesPath],
    ["arc", arcsPath],
  ] as const) {
    if (!fs.existsSync(p)) continue;
    try {
      const md = fs.readFileSync(p, "utf-8");
      const sections = extractTitles(md);
      for (const s of sections) {
        const refTokens = tokenize(s.title + " " + s.body);
        const { score, overlap } = overlapScore(postTokens, refTokens);
        if (score > 0) {
          matches.push({
            title: s.title,
            source,
            overlap_score: Number(score.toFixed(3)),
            top_keywords: overlap.slice(0, 5),
          });
        }
      }
    } catch {
      /* ignore */
    }
  }

  matches.sort((a, b) => b.overlap_score - a.overlap_score);
  return matches.slice(0, topN);
}

export function formatContradictions(matches: ContradictionMatch[]): string {
  if (matches.length === 0) return "";
  const lines = ["", "Potential thesis/arc overlaps (advisory):"];
  for (const m of matches) {
    const kw = m.top_keywords.length ? `, keywords: ${m.top_keywords.join(", ")}` : "";
    lines.push(`  - [${m.source}] "${m.title}" (overlap ${m.overlap_score.toFixed(2)}${kw})`);
  }
  return lines.join("\n");
}
