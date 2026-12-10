import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { testDatabase } from "../tests/helpers/test-database.mjs";

const fixture = await testDatabase();
const env = {
  ...process.env,
  ALLOW_LEGACY_SOLO_CREATION: "true",
  DATABASE_URL: fixture.url,
  NODE_ENV: "production",
  DISTRICT_ADMIN_KEY: randomBytes(32).toString("hex"),
};
const server = spawn(
  process.execPath,
  ["--import", "tsx", "server.ts", "--hostname", "127.0.0.1", "--port", "0"],
  {
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    env,
    windowsHide: true,
  },
);
try {
  const port = await new Promise((resolve, reject) => {
    server.once("message", (message) => resolve(message.port));
    server.once("error", reject);
    server.once("exit", (code) =>
      reject(new Error("Test server exited: " + code)),
    );
  });
  const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
  const child = spawn(
    process.execPath,
    [cli, "test", ...process.argv.slice(2)],
    {
      stdio: "inherit",
      env: { ...env, DISTRICT_TEST_ORIGIN: "http://127.0.0.1:" + port },
    },
  );
  process.exitCode = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
} finally {
  const ended = new Promise((resolve) =>
    server.exitCode !== null ? resolve() : server.once("exit", resolve),
  );
  if (server.connected) server.disconnect();
  await ended;
  await fixture.dispose();
}
