import { readFileSync } from "node:fs";

const policy = readFileSync(new URL("verification.md", import.meta.url), "utf8").trim();
const direct = "[DIRECT]\n";
const proof = /\b(?:GDP[- ]wired|prove|proofs?)\b/iu;

// Look for two adjacent source lines, allowing changes to indentation. An
// isolated path, symbol or example in the request is fine.
function copiesSource(text: string, request: string, reads: string[]) {
  const prose = text.replace(/\s+/gu, " ");
  const code = /[(){};=]/u;
  return [request, ...reads].some((source, index) => {
    const lines = source.split("\n").map(line => line.trim().replace(/\s+/gu, " ")).filter(Boolean);
    return lines.some((line, i) => {
      if (!i) return false;
      const previous = lines[i - 1];
      const excerpt = index > 0 && previous.length + line.length >= 40;
      return (excerpt || (code.test(previous) && code.test(line))) && prose.includes(previous + " " + line);
    });
  });
}

export function prepareDraft(reply: string, request: string, reads: string[]) {
  const raw = reply.trim();
  const qualitative = raw.startsWith(direct);
  const text = qualitative ? raw.slice(direct.length).trim() : raw;
  // Validate the final leading character. Pi interprets ! and / on Enter.
  if (!text || !text.isWellFormed() || /^[!/{\["]/u.test(text) ||
      /[\x00-\x09\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}]/u.test(text) ||
      /^\s*(?:```|~~~|\[DIRECT\])/mu.test(text) ||
      /^the rewritten prompt$/iu.test(text) ||
      copiesSource(text, request, reads)) return;

  // Omitting a marker or mentioning a solver in passing never waives the policy.
  if (qualitative && !proof.test(request) && !proof.test(text)) return text;
  return text.includes(policy) ? text : text + "\n\n" + policy;
}
