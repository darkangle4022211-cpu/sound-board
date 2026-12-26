import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  timeout: 60000,
  expect: { timeout: 45000 },
  workers: 1,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:8787",
    headless: true,
    launchOptions: {
      executablePath: process.env.CHROME_PATH || "/opt/google/chrome/chrome",
      args: [
        "--no-sandbox",
        // Prefer HTTPS over TCP in the isolated smoke-test environment.
        "--disable-quic",
        ...(process.env.PLAYWRIGHT_HOST_RESOLVER_RULES
          ? [
              `--host-resolver-rules=${process.env.PLAYWRIGHT_HOST_RESOLVER_RULES}`,
            ]
          : []),
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        "--autoplay-policy=no-user-gesture-required",
      ],
    },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  reporter: "list",
});
