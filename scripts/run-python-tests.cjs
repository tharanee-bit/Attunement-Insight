const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const tests = [
  "test_server_coaching_overhaul.py",
];

const repoRoot = path.resolve(__dirname, "..");
const testTimeoutMs = Number.parseInt(process.env.PYTHON_TEST_TIMEOUT_MS || "120000", 10);

function candidate(command, args = []) {
  return { command, args };
}

function executableCandidate(relativePath) {
  const absolutePath = path.resolve(repoRoot, relativePath);
  if (!fs.existsSync(absolutePath)) {
    return null;
  }
  return candidate(absolutePath);
}

const candidates = [];

if (process.platform === "win32") {
  candidates.push(executableCandidate(path.join(".venv", "Scripts", "python.exe")));
  candidates.push(executableCandidate(path.join("..", ".venv", "Scripts", "python.exe")));
  candidates.push(candidate("py", ["-3"]));
  candidates.push(candidate("python"));
} else {
  candidates.push(executableCandidate(path.join(".venv", "bin", "python")));
  candidates.push(candidate("python3"));
  candidates.push(candidate("python"));
}

const pythonCandidates = candidates.filter(Boolean);
let lastError = null;

for (const pythonCandidate of pythonCandidates) {
  const args = [...pythonCandidate.args, "-m", "unittest", "-v", ...tests];
  const commandLabel = [pythonCandidate.command, ...args].join(" ");
  console.error(`Running Python tests with: ${commandLabel}`);
  const result = spawnSync(pythonCandidate.command, args, {
    cwd: repoRoot,
    stdio: "inherit",
    timeout: Number.isFinite(testTimeoutMs) && testTimeoutMs > 0 ? testTimeoutMs : undefined,
    killSignal: "SIGTERM",
  });

  if (result.error && result.error.code === "ENOENT") {
    lastError = result.error;
    continue;
  }

  if (result.error && result.error.code === "ETIMEDOUT") {
    console.error(`Python test run timed out after ${testTimeoutMs}ms.`);
    process.exit(124);
  }

  if (result.error) {
    console.error(`Failed to run ${pythonCandidate.command}: ${result.error.message}`);
    process.exit(1);
  }

  process.exit(result.status ?? 1);
}

console.error("No usable Python interpreter found for the unittest suite.");
if (lastError) {
  console.error(lastError.message);
}
process.exit(1);
