// Turns long command output into a short version that keeps what an agent needs:
// the start, the end, every error with a little context, and summary lines.
// Repeated lines (progress bars, "Downloading x/y", identical warnings) collapse to one.

export interface SqueezeOptions {
  /** Most lines to show, not counting the "omitted" markers. */
  budgetLines?: number;
  /** Lines always kept from the start. */
  headLines?: number;
  /** Lines always kept from the end. */
  tailLines?: number;
  /** Lines of context kept on each side of an error line. */
  context?: number;
  /** Longest line shown before it is cut. */
  maxLineLength?: number;
}

export interface SqueezeResult {
  text: string;
  originalLines: number;
  keptLines: number;
  originalChars: number;
  keptChars: number;
}

interface Entry {
  text: string;
  /** Index of the first source line this entry stands for. */
  at: number;
}

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Z0-9]/g;

const ERROR =
  /\b(errors?|failed|failures?|fail|fatal|panic(?:ked)?|exception|traceback|segfault|denied|refused|cannot|could not|unable to|not found|undefined|unhandled|abort(?:ed)?|ERR!)\b|✗|✖|\bFAIL\b|\b[EW]\d{3,5}\b|^\s*at\s+\S+.*:\d+|^\s*File ".*", line \d+/i;

const SUMMARY =
  /\b(passed|passing|skipped|pending|warnings?|deprecated|tests?|suites?|total|summary|built|compiled|finished|done|exit(?:ed)? (?:with )?code)\b|\S+\.\w{1,5}:\d+/i;

/** Strips colour codes and resolves carriage-return progress redraws. */
export function cleanLines(raw: string): string[] {
  const lines = raw
    .replace(ANSI, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(line => {
      const trimmed = line.replace(/\r+$/, "");
      const cut = trimmed.lastIndexOf("\r");
      return (cut >= 0 ? trimmed.slice(cut + 1) : trimmed).replace(/\s+$/, "");
    });

  // Collapse runs of blank lines, and drop blanks at both ends.
  const out: string[] = [];
  for (const line of lines) {
    if (line === "" && (out.length === 0 || out[out.length - 1] === "")) continue;
    out.push(line);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

/** A line with its volatile parts (numbers, hashes, timestamps) replaced, used to spot repeats. */
export function signature(line: string): string {
  return line
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, "<ts>")
    .replace(/\b[0-9a-f]{7,}\b/gi, "<hex>")
    .replace(/\d+(?:\.\d+)?/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
}

function collapseRepeats(lines: string[]): Entry[] {
  const out: Entry[] = [];
  let i = 0;
  while (i < lines.length) {
    const sig = signature(lines[i]);
    let j = i + 1;
    while (sig !== "" && j < lines.length && signature(lines[j]) === sig) j++;
    const run = j - i;
    out.push({ text: lines[i], at: i });
    if (run === 2) {
      out.push({ text: lines[i + 1], at: i + 1 });
    } else if (run > 2) {
      out.push({ text: `  … ${run - 2} similar lines`, at: i + 1 });
      out.push({ text: lines[j - 1], at: j - 1 });
    }
    i = j;
  }
  return out;
}

function cut(line: string, max: number): string {
  return line.length <= max ? line : `${line.slice(0, max)} … (+${line.length - max} chars)`;
}

export function squeeze(raw: string, options: SqueezeOptions = {}): SqueezeResult {
  const budget = Math.max(10, options.budgetLines ?? 60);
  const head = options.headLines ?? Math.min(5, Math.floor(budget / 6));
  const tail = options.tailLines ?? Math.min(20, Math.floor(budget / 3));
  const context = options.context ?? 2;
  const maxLen = options.maxLineLength ?? 400;

  const lines = cleanLines(raw);
  const entries = collapseRepeats(lines).map(e => ({ ...e, text: cut(e.text, maxLen) }));
  const finish = (shown: string[]): SqueezeResult => {
    const text = shown.join("\n");
    return { text, originalLines: lines.length, keptLines: shown.length, originalChars: raw.length, keptChars: text.length };
  };

  if (entries.length <= budget) return finish(entries.map(e => e.text));

  // Score each entry: the edges and errors matter most, then lines near errors, then summaries.
  const score = new Array<number>(entries.length).fill(0);
  entries.forEach((e, i) => {
    if (ERROR.test(e.text)) {
      score[i] = Math.max(score[i], 3);
      for (let k = Math.max(0, i - context); k <= Math.min(entries.length - 1, i + context); k++) {
        score[k] = Math.max(score[k], 2);
      }
    } else if (SUMMARY.test(e.text)) {
      score[i] = Math.max(score[i], 1);
    }
  });

  const keep = new Set<number>();
  for (let i = 0; i < Math.min(head, entries.length); i++) keep.add(i);
  for (let i = Math.max(0, entries.length - tail); i < entries.length; i++) keep.add(i);

  const ranked = entries
    .map((_, i) => i)
    .filter(i => !keep.has(i) && score[i] > 0)
    .sort((a, b) => score[b] - score[a] || a - b);
  for (const i of ranked) {
    if (keep.size >= budget) break;
    keep.add(i);
  }

  const shown: string[] = [];
  let last = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (i > last + 1) {
      const from = entries[last + 1].at;
      const to = entries[i].at;
      shown.push(`… [${to - from} lines omitted]`);
    }
    shown.push(entries[i].text);
    last = i;
  }
  return finish(shown);
}
