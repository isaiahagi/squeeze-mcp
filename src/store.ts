import { cleanLines } from "./squeeze.js";

export interface StoredRun {
  id: string;
  command: string;
  cwd: string;
  exitCode: number | null;
  lines: string[];
  createdAt: Date;
}

/** Keeps the full output of recent runs in memory so the agent can search what was left out. */
export class RunStore {
  private runs = new Map<string, StoredRun>();
  private counter = 0;

  constructor(private readonly limit = 30) {}

  add(command: string, cwd: string, exitCode: number | null, output: string): StoredRun {
    const run: StoredRun = { id: `r${++this.counter}`, command, cwd, exitCode, lines: cleanLines(output), createdAt: new Date() };
    this.runs.set(run.id, run);
    while (this.runs.size > this.limit) {
      const oldest = this.runs.keys().next().value as string;
      this.runs.delete(oldest);
    }
    return run;
  }

  get(id: string): StoredRun | undefined {
    return this.runs.get(id);
  }

  list(): StoredRun[] {
    return [...this.runs.values()].reverse();
  }
}

export function grepLines(lines: string[], pattern: string, context: number, maxMatches: number, ignoreCase: boolean): string {
  let re: RegExp;
  try {
    re = new RegExp(pattern, ignoreCase ? "i" : "");
  } catch {
    re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), ignoreCase ? "i" : "");
  }
  const hits: number[] = [];
  lines.forEach((line, i) => { if (re.test(line)) hits.push(i); });
  if (!hits.length) return `No lines match /${pattern}/.`;

  const shown = new Set<number>();
  for (const i of hits.slice(0, maxMatches)) {
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) shown.add(k);
  }
  const hitSet = new Set(hits);
  const out: string[] = [`${hits.length} matching line${hits.length === 1 ? "" : "s"}${hits.length > maxMatches ? `, first ${maxMatches} shown` : ""}:`];
  let prev = -2;
  for (const i of [...shown].sort((a, b) => a - b)) {
    if (i > prev + 1) out.push("--");
    out.push(`${String(i + 1).padStart(6)}${hitSet.has(i) ? ":" : " "} ${lines[i]}`);
    prev = i;
  }
  return out.join("\n");
}
