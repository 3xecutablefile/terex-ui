// Advisory launch smoke test used by the `smoke` CI job on Windows and Linux.
//
// Builds produce `src-tauri/target/debug/tarex-ui` (`.exe` on Windows) via
// `tauri build --debug --no-bundle`. This script starts it, waits a grace
// period, and fails if the process died early or printed a panic. It does
// not assert UI state — a GUI launch can fail for runner reasons (display,
// GPU, webkit build) that have nothing to do with the code, which is why the
// CI job that runs this is advisory.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const binaryName = process.platform === "win32" ? "tarex-ui.exe" : "tarex-ui";
const binary = join(repoRoot, "src-tauri", "target", "debug", binaryName);

if (!existsSync(binary)) {
  console.error(`smoke: binary not found at ${binary}`);
  process.exit(1);
}

const graceMs = Number(process.env.SMOKE_GRACE_MS ?? 30000);
// Positive assertion: a debug build logs INFO to stdout, and `pty opened`
// proves the PTY subsystem really came up rather than the process merely
// staying alive. Override with SMOKE_MARKER="" to fall back to "no panic".
const marker = process.env.SMOKE_MARKER ?? "pty opened";

const child = spawn(binary, [], {
  stdio: ["ignore", "pipe", "pipe"],
});

let output = "";
child.stdout?.on("data", (chunk) => {
  output += chunk;
  process.stdout.write(chunk);
});
child.stderr?.on("data", (chunk) => {
  output += chunk;
  process.stderr.write(chunk);
});

let exitInfo = null;
child.on("exit", (code, signal) => {
  exitInfo = { code, signal };
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function dumpAppLog() {
  // The plugin writes to the app log directory as well as stdout. On a headless
  // runner stdout can stay empty when the webview never mounts, so the file is
  // the only place that shows how far startup got.
  const roots = [
    join(process.env.HOME ?? "", ".local", "share"),
    join(process.env.HOME ?? "", "Library", "Logs"),
    process.env.APPDATA ?? "",
    process.env.LOCALAPPDATA ?? "",
  ];
  for (const root of roots) {
    if (!root || !existsSync(root)) continue;
    const dir = join(root, "io.github.kishir298.tarex-ui", "logs");
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".log")) continue;
      const file = join(dir, name);
      const text = readFileSync(file, "utf8");
      console.error(`---- app log ${file} (tail) ----`);
      console.error(text.slice(-4000));
    }
  }
}

function fail(reason) {
  console.error(`smoke: ${reason}`);
  console.error("---- last 4000 chars of output ----");
  console.error(output.slice(-4000));
  dumpAppLog();
  process.exit(1);
}

async function main() {
  await sleep(graceMs);

  if (exitInfo) {
    fail(`process exited early (code=${exitInfo.code} signal=${exitInfo.signal})`);
  }
  if (/panicked at/i.test(output)) {
    fail("panic detected in output");
  }
  if (marker && !new RegExp(marker).test(output)) {
    fail(`expected marker not found: ${marker}`);
  }

  console.log(`smoke: process still alive after ${graceMs}ms with no panic`);
  child.kill("SIGTERM");
  await sleep(3000);
  if (!exitInfo) {
    console.log("smoke: forcing shutdown after SIGTERM grace");
    child.kill("SIGKILL");
    await sleep(1000);
  }
  process.exit(0);
}

main().catch((error) => fail(String(error)));
