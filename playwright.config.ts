import { defineConfig } from '@playwright/test';

// Runs the specs the agent generated. Point BASE_URL at your own app; by default the demo shop is started.
const baseURL = process.env.BASE_URL ?? 'http://localhost:4173';

export default defineConfig({
  testDir: './generated',
  reporter: [['list'], ['junit', { outputFile: 'test-results/junit.xml' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.CHROME_PATH || undefined },
  },
  webServer: process.env.BASE_URL ? undefined : { command: 'node demo-app/server.mjs 4173', url: baseURL, reuseExistingServer: true },
});
