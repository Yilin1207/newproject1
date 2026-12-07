import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { testDatabase } from "../tests/helpers/test-database.mjs";

const fixture = await testDatabase();
try {
  const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
  const child = spawn(process.execPath, [cli, "test", ...process.argv.slice(2)], {
    stdio: "inherit",
    env: {
      ...process.env, DATABASE_URL: fixture.url, NODE_ENV: "production",
      DISTRICT_ADMIN_KEY: randomBytes(32).toString("hex"),
    },
  });
  process.exitCode = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", code => resolve(code ?? 1));
  });
} finally {
  await fixture.dispose();
}
