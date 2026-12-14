import { defineConfig } from "@playwright/test";

const PORT = 4174;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    // The app is served under a sub-path, as on GitHub Pages.
    baseURL: `http://localhost:${PORT}/uml-editor-app/`,
    // Use the installed Chrome so no browser download is needed.
    channel: process.env.PW_CHANNEL ?? "chrome",
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  },
  webServer: {
    command: `node e2e/serve-dist.mjs ${PORT}`,
    url: `http://localhost:${PORT}/uml-editor-app/`,
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
