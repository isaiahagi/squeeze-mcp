#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { runCommand } from "./run.js";
import { squeeze } from "./squeeze.js";
import { RunStore, grepLines } from "./store.js";

const store = new RunStore(Number(process.env.SQUEEZE_KEEP_RUNS ?? 30));
const MAX_BYTES = Number(process.env.SQUEEZE_MAX_BYTES ?? 20 * 1024 * 1024);
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (t: string) => ({ content: [{ type: "text" as const, text: t }], isError: true });

const server = new McpServer({ name: "squeeze", version: "0.1.0" });

server.registerTool(
  "run",
  {
    title: "Run a command, get compact output",
    description:
      "Runs a shell command and returns a compact view of its output: the first and last lines, every error with nearby context, " +
      "and summary lines, with repeated lines collapsed. The full output is kept under a run id; use grep_output or read_output to see anything omitted. " +
      "Prefer this over a plain shell for builds, tests, installs and anything noisy.",
    inputSchema: {
      command: z.string().min(1).describe("Shell command to run, e.g. `npm test`."),
      cwd: z.string().optional().describe("Working directory. Defaults to the server's working directory."),
      timeout_seconds: z.number().int().min(1).max(3600).default(300).describe("Kill the command after this many seconds."),
      budget_lines: z.number().int().min(10).max(1000).default(60).describe("Most output lines to return."),
    },
  },
  async ({ command, cwd, timeout_seconds, budget_lines }) => {
    const dir = cwd ?? process.cwd();
    const result = await runCommand(command, dir, timeout_seconds * 1000, MAX_BYTES);
    const run = store.add(command, dir, result.exitCode, result.output);
    const s = squeeze(result.output, { budgetLines: budget_lines });
    const status = result.timedOut
      ? `timed out after ${timeout_seconds}s`
      : result.exitCode === null ? `stopped by ${result.signal ?? "error"}` : `exit ${result.exitCode}`;
    const header = [
      `$ ${command}`,
      `${status} · ${(result.durationMs / 1000).toFixed(1)}s · ${s.originalLines} lines, ${s.keptLines} shown · run id ${run.id}`,
      s.keptLines < s.originalLines ? `Search the full output with grep_output or read_output (id ${run.id}).` : "",
      "----",
    ].filter(Boolean);
    const body = s.text || "(no output)";
    return { content: [{ type: "text", text: `${header.join("\n")}\n${body}` }], isError: result.exitCode !== 0 };
  },
);

server.registerTool(
  "squeeze_text",
  {
    title: "Compact a block of text",
    description: "Compacts a log, stack trace or other long text the same way `run` does, without running anything.",
    inputSchema: {
      text: z.string().describe("The text to compact."),
      budget_lines: z.number().int().min(10).max(1000).default(60).describe("Most lines to return."),
    },
  },
  async ({ text: input, budget_lines }) => {
    const s = squeeze(input, { budgetLines: budget_lines });
    return text(`${s.originalLines} lines, ${s.keptLines} shown\n----\n${s.text}`);
  },
);

server.registerTool(
  "grep_output",
  {
    title: "Search a run's full output",
    description: "Searches the full stored output of an earlier `run` with a regular expression and returns matching lines with line numbers.",
    inputSchema: {
      id: z.string().describe("Run id from `run`, e.g. r3."),
      pattern: z.string().min(1).describe("Regular expression. Invalid patterns are searched as plain text."),
      context: z.number().int().min(0).max(20).default(2).describe("Lines of context around each match."),
      max_matches: z.number().int().min(1).max(500).default(40).describe("Most matches to show."),
      ignore_case: z.boolean().default(true).describe("Match regardless of case."),
    },
  },
  async ({ id, pattern, context, max_matches, ignore_case }) => {
    const run = store.get(id);
    if (!run) return fail(`No run with id ${id}. Call list_runs to see the ids still kept.`);
    return text(grepLines(run.lines, pattern, context, max_matches, ignore_case));
  },
);

server.registerTool(
  "read_output",
  {
    title: "Read lines from a run's full output",
    description: "Returns a range of lines from the full stored output of an earlier `run`.",
    inputSchema: {
      id: z.string().describe("Run id from `run`."),
      start: z.number().int().min(1).default(1).describe("First line, counted from 1. grep_output shows line numbers."),
      count: z.number().int().min(1).max(500).default(100).describe("How many lines to return."),
    },
  },
  async ({ id, start, count }) => {
    const run = store.get(id);
    if (!run) return fail(`No run with id ${id}. Call list_runs to see the ids still kept.`);
    const slice = run.lines.slice(start - 1, start - 1 + count);
    if (!slice.length) return fail(`Run ${id} has ${run.lines.length} lines; line ${start} is past the end.`);
    const body = slice.map((l, i) => `${String(start + i).padStart(6)}  ${l}`).join("\n");
    return text(`Lines ${start}-${start + slice.length - 1} of ${run.lines.length}\n${body}`);
  },
);

server.registerTool(
  "list_runs",
  {
    title: "List kept runs",
    description: "Lists recent runs whose full output is still kept, newest first.",
    inputSchema: {},
  },
  async () => {
    const runs = store.list();
    if (!runs.length) return text("No runs yet.");
    return text(runs.map(r => `${r.id}  exit ${r.exitCode ?? "-"}  ${r.lines.length} lines  ${r.command}`).join("\n"));
  },
);

await server.connect(new StdioServerTransport());
