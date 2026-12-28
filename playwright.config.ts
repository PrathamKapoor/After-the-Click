import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const port = process.env.AFTER_CLICK_TEST_PORT ?? '4263';
const baseURL = 'http://127.0.0.1:' + port;
const testDir = process.env.ATC_PLAYWRIGHT_DIR ?? mkdtempSync(join(tmpdir(), 'atc-playwright-'));
process.env.ATC_PLAYWRIGHT_DIR = testDir;
export default defineConfig({
  testDir: './test', testMatch: '*.spec.ts', workers: 1,
  outputDir: join(testDir, 'results'),
  use: { baseURL, trace: 'on', contextOptions: { reducedMotion: 'reduce' } },
  webServer: process.env.ATC_MANAGED_TEST_SERVER==='1' ? undefined : { command: 'node src/main.ts', url: baseURL + '/health',
    env: { PORT: port, DEMO_DIR: testDir } }
});
