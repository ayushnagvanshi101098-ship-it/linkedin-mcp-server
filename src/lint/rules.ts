export type Severity = "error" | "warning";

export interface Violation {
  rule: string;
  severity: Severity;
  excerpt: string;
  fix_hint: string;
}

export interface Rule {
  id: string;
  severity: Severity;
  check: (text: string) => Violation | null;
}

const BANNED_PHRASES = [
  "in today's fast-paced world",
  "in this digital age",
  "game-changer",
  "game changer",
  "at the end of the day",
  "move the needle",
];

const REPEAT_FLEX_PATTERNS: RegExp[] = [
  /\b10,?000\+?\s+(images?|videos?|posts?)/i,
  /\b100,?000\+?\s+(images?|videos?|posts?|followers?)/i,
];

export const RULES: Rule[] = [
  {
    id: "no_em_dash",
    severity: "error",
    check: (text) => {
      const idx = text.indexOf("\u2014");
      if (idx === -1) return null;
      const start = Math.max(0, idx - 20);
      const end = Math.min(text.length, idx + 21);
      return {
        rule: "no_em_dash",
        severity: "error",
        excerpt: text.slice(start, end),
        fix_hint: "Replace \u2014 with a period, a line break, or restructure the sentence.",
      };
    },
  },
  {
    id: "max_length",
    severity: "error",
    check: (text) => {
      if (text.length <= 3000) return null;
      return {
        rule: "max_length",
        severity: "error",
        excerpt: `Length: ${text.length}`,
        fix_hint: "LinkedIn caps posts at 3000 characters. Trim to fit.",
      };
    },
  },
  {
    id: "no_banned_phrases",
    severity: "error",
    check: (text) => {
      const lower = text.toLowerCase();
      for (const phrase of BANNED_PHRASES) {
        const idx = lower.indexOf(phrase);
        if (idx !== -1) {
          return {
            rule: "no_banned_phrases",
            severity: "error",
            excerpt: text.slice(Math.max(0, idx - 10), idx + phrase.length + 10),
            fix_hint: `Remove "${phrase}" \u2014 corporate cliche.`,
          };
        }
      }
      return null;
    },
  },
  {
    id: "hook_fold",
    severity: "warning",
    check: (text) => {
      const firstChunk = text.slice(0, 210);
      if (firstChunk.includes("\n")) return null;
      if (text.length < 210) return null;
      return {
        rule: "hook_fold",
        severity: "warning",
        excerpt: firstChunk.slice(0, 80) + "...",
        fix_hint: "Add a line break within the first 210 chars \u2014 that's where LinkedIn's 'see more' fold cuts on mobile.",
      };
    },
  },
  {
    id: "no_early_break",
    severity: "warning",
    check: (text) => {
      const lines = text.split("\n").filter(l => l.trim().length > 0);
      if (lines.length < 2) return null;
      if (lines[0].length < 120) return null;
      return {
        rule: "no_early_break",
        severity: "warning",
        excerpt: lines[0].slice(0, 80) + "...",
        fix_hint: "Break the opening line earlier \u2014 short first lines punch harder.",
      };
    },
  },
  {
    id: "repeat_flex",
    severity: "warning",
    check: (text) => {
      for (const pattern of REPEAT_FLEX_PATTERNS) {
        const match = text.match(pattern);
        if (match) {
          return {
            rule: "repeat_flex",
            severity: "warning",
            excerpt: match[0],
            fix_hint: "You've used this flex stat before. Signal experience through specificity instead.",
          };
        }
      }
      return null;
    },
  },
  {
    id: "dense_paragraph",
    severity: "warning",
    check: (text) => {
      const paragraphs = text.split(/\n\s*\n/);
      for (const p of paragraphs) {
        const lineCount = p.split("\n").length;
        if (lineCount > 4) {
          return {
            rule: "dense_paragraph",
            severity: "warning",
            excerpt: p.slice(0, 80) + "...",
            fix_hint: "Break this paragraph \u2014 4+ lines without whitespace kills mobile readability.",
          };
        }
      }
      return null;
    },
  },
];
