import { spawn } from "node:child_process";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const toolsDir = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

let command;
let commandArgs;

if (process.platform === "win32") {
  const flagMap = new Map([
    ["--setup-all", "-SetupAll"],
    ["--mobile", "-Mobile"],
    ["--serial", "-Serial"],
    ["--kala-venv", "-KalaVenv"],
    ["--skip-offline", "-SkipOffline"],
    ["--startup-timeout", "-StartupTimeoutSeconds"],
  ]);
  command = "powershell";
  commandArgs = [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    join(toolsDir, "start-local.ps1"),
    ...args.map((arg) => flagMap.get(arg) ?? arg),
  ];
} else {
  command = "bash";
  commandArgs = [join(toolsDir, "start-local.sh"), ...args];
}

const child = spawn(command, commandArgs, { stdio: "inherit" });

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on("error", (err) => {
  console.error(err);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  process.exitCode = code ?? (128 + constants.signals[signal]);
});
