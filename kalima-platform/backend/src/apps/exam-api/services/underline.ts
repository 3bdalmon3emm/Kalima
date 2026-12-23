// Underlined words of a question or passage are kept in its text as
// <u>...</u>. Options and everything else lose them: an underlined option
// could give the answer away.

export const stripUnderline = (s: string) => s.replace(/<\/?u>/gi, "");

// Joins stretches of text, each underlined or not. Spaces at the ends of an
// underlined stretch are left out of it.
export function markUnderline(runs: { text: string; under: boolean }[]): string {
  const joined: { text: string; under: boolean }[] = [];
  for (const r of runs) {
    const last = joined[joined.length - 1];
    if (last && last.under === r.under) last.text += r.text;
    else joined.push({ ...r });
  }
  return joined
    .map((r) => (r.under && r.text.trim() ? r.text.replace(/^(\s*)([\s\S]*?)(\s*)$/, "$1<u>$2</u>$3") : r.text))
    .join("");
}

// Every tag closed, none empty.
export function tidyUnderline(s: string): string {
  const runs: { text: string; under: boolean }[] = [];
  let under = false;
  for (const piece of s.split(/(<\/?u>)/i)) {
    if (/^<\/?u>$/i.test(piece)) under = piece[1] !== "/";
    else if (piece) runs.push({ text: piece, under });
  }
  return markUnderline(runs);
}
