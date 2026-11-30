// End-to-end: starts the built server over stdio and calls its tools like an MCP client would.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const client = new Client({ name: "squeeze-test", version: "0.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath] }));
after(() => client.close());

const textOf = r => r.content.map(c => c.text).join("\n");
// A noisy script: 400 progress lines, an error in the middle, a summary at the end, exit code 1.
const noisy = `node -e "for(let i=0;i<400;i++){console.log('fetch '+i+'/400');if(i===200)console.error('Error: connection reset by peer')}console.log('1 failed, 9 passed');process.exit(1)"`;

test("lists all five tools", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ["grep_output", "list_runs", "read_output", "run", "squeeze_text"]);
});

test("run returns compact output, the exit code and a run id", async () => {
  const r = await client.callTool({ name: "run", arguments: { command: noisy } });
  const t = textOf(r);
  assert.equal(r.isError, true);
  assert.match(t, /exit 1/);
  assert.match(t, /Error: connection reset by peer/);
  assert.match(t, /1 failed, 9 passed/);
  assert.match(t, /run id r1/);
  assert.ok(t.split("\n").length < 40, `expected a short reply, got ${t.split("\n").length} lines`);
});

test("grep_output and read_output reach the full log", async () => {
  const g = textOf(await client.callTool({ name: "grep_output", arguments: { id: "r1", pattern: "fetch 3[0-9][0-9]/" } }));
  assert.match(g, /^100 matching lines, first 40 shown/);
  const r = textOf(await client.callTool({ name: "read_output", arguments: { id: "r1", start: 1, count: 3 } }));
  assert.match(r, /Lines 1-3 of 402/);
  assert.match(r, /fetch 0\/400/);
});

test("unknown run ids give a clear error", async () => {
  const r = await client.callTool({ name: "grep_output", arguments: { id: "r99", pattern: "x" } });
  assert.equal(r.isError, true);
  assert.match(textOf(r), /No run with id r99/);
});

test("timeouts stop the command", async () => {
  const r = await client.callTool({ name: "run", arguments: { command: `node -e "setTimeout(()=>{},60000)"`, timeout_seconds: 1 } });
  assert.match(textOf(r), /timed out after 1s/);
});
