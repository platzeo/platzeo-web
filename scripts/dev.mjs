import { createConnection } from "net";
import { spawn } from "child_process";
import { homedir } from "os";
import { join } from "path";

const TUNNEL_PORT = 15432;
// Production DB on the colo web VM (moved from 1blu 2026-09-19): PostgreSQL 18 in docker, 127.0.0.1:5432 there.
const REMOTE_HOST = "62.176.249.203";
const REMOTE_USER = "ubuntu";
const SSH_KEY = join(homedir(), ".ssh", "id_colo_ed25519");

function isPortOpen(port) {
  return new Promise((resolve) => {
    const sock = createConnection({ host: "127.0.0.1", port }, () => {
      sock.destroy();
      resolve(true);
    });
    sock.on("error", () => resolve(false));
    sock.setTimeout(1000, () => {
      sock.destroy();
      resolve(false);
    });
  });
}

async function startTunnel() {
  if (await isPortOpen(TUNNEL_PORT)) {
    console.log(`SSH tunnel already running on port ${TUNNEL_PORT}.`);
    return;
  }

  console.log(`Starting SSH tunnel on port ${TUNNEL_PORT}...`);
  const ssh = spawn(
    "ssh",
    [
      "-N",
      "-o", "ExitOnForwardFailure=yes",
      "-o", "ServerAliveInterval=60",
      "-o", "ServerAliveCountMax=3",
      "-L", `${TUNNEL_PORT}:127.0.0.1:5432`,
      "-i", SSH_KEY,
      `${REMOTE_USER}@${REMOTE_HOST}`,
    ],
    { stdio: "ignore", detached: true }
  );
  ssh.unref();

  // Wait for tunnel to be ready
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await isPortOpen(TUNNEL_PORT)) {
      console.log("SSH tunnel started.");
      return;
    }
  }
  console.warn("Warning: SSH tunnel may not have started. Database may not be reachable.");
}

await startTunnel();

const next = spawn("npx", ["next", "dev", ...process.argv.slice(2)], {
  stdio: "inherit",
  shell: true,
});
next.on("exit", (code) => process.exit(code ?? 0));
