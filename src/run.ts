import { spawn } from "node:child_process";

export interface RunResult {
  output: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  durationMs: number;
  /** Bytes dropped from the middle because the output passed maxBytes. */
  droppedBytes: number;
}

/**
 * Runs a shell command, capturing stdout and stderr together in arrival order.
 * Output past maxBytes keeps its first and last halves so both the setup and the failure survive.
 */
export function runCommand(command: string, cwd: string, timeoutMs: number, maxBytes: number): Promise<RunResult> {
  return new Promise(resolve => {
    const started = Date.now();
    const half = Math.floor(maxBytes / 2);
    const head: Buffer[] = [];
    let headSize = 0;
    let tail: Buffer[] = [];
    let tailSize = 0;
    let dropped = 0;
    let timedOut = false;

    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      detached: process.platform !== "win32",
      env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1", CI: process.env.CI ?? "1" },
    });
    child.stdin?.end();

    const take = (chunk: Buffer) => {
      if (headSize < half) {
        const room = half - headSize;
        head.push(chunk.subarray(0, room));
        headSize += Math.min(room, chunk.length);
        chunk = chunk.subarray(room);
        if (!chunk.length) return;
      }
      tail.push(chunk);
      tailSize += chunk.length;
      while (tailSize > half && tail.length > 1) {
        dropped += tail[0].length;
        tailSize -= tail[0].length;
        tail = tail.slice(1);
      }
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);

    const timer = setTimeout(() => {
      timedOut = true;
      if (!child.pid) return;
      if (process.platform === "win32") {
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      } else {
        try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      }
    }, timeoutMs);

    const done = (exitCode: number | null, signal: string | null, extra = "") => {
      clearTimeout(timer);
      let output = Buffer.concat(head).toString("utf8");
      if (dropped) output += `\n… [${dropped} bytes dropped by squeeze: output too large]\n`;
      output += Buffer.concat(tail).toString("utf8") + extra;
      resolve({ output, exitCode, signal, timedOut, durationMs: Date.now() - started, droppedBytes: dropped });
    };
    child.on("error", err => done(null, null, `\n[squeeze could not start the command: ${err.message}]`));
    child.on("close", (code, signal) => done(code, signal));
  });
}
