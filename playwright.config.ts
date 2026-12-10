import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  outputDir: "./artifacts/browser-tests",
  workers: 1,
  use: {
    baseURL: process.env.DISTRICT_TEST_ORIGIN ?? "http://127.0.0.1:3217",
    channel: "chrome",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "touch", use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
  webServer: process.env.DISTRICT_TEST_ORIGIN ? undefined : {
    command: "npm start -- --hostname 127.0.0.1 --port 3217",
    url: "http://127.0.0.1:3217/lobby",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
