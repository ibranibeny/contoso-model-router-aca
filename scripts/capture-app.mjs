// Real screenshots of the running chat app (Playwright, Chromium). Used by .github/workflows/capture.yml.
// Usage: CHAT_URL=https://ca-chat.<env>.azurecontainerapps.io node scripts/capture-app.mjs out/shots
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const OUT = process.argv[2] || 'out/shots';
const URL_ = process.env.CHAT_URL;
if (!URL_) { console.error('Set CHAT_URL'); process.exit(2); }
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const shot = async (name, full = false) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: full });
  console.log(`captured ${name}.png`);
};
const waitAnswer = async (n) => page.waitForFunction((k) => document.querySelectorAll('#chat-log .msg.assistant .badges').length >= k, n, { timeout: 240_000 });
const ask = async (target, text, n = 1) => {
  await page.selectOption('#chat-target', target);
  await page.fill('#chat-input', text);
  await page.click('#chat-send');
  await waitAnswer(n);
};
const EASY = 'Hi! Say hello to our new team member Dewi in one friendly sentence, in Bahasa Indonesia.';
const HARD = 'A train leaves Jakarta at 09:10 at 80 km/h toward Bandung (150 km). Another leaves Bandung at 09:40 at 70 km/h toward Jakarta. When and where do they meet? Show the reasoning.';

await page.goto(URL_, { waitUntil: 'networkidle', timeout: 180_000 });
await page.waitForFunction(() => document.querySelectorAll('#chat-target option').length > 0, null, { timeout: 120_000 });
await shot('a01-chat-empty');

// Scenario 1: model router deployments behind AI Gateway aliases
await ask('router-balanced', EASY, 1);
await ask('router-balanced', HARD, 2);
await shot('a02-scenario1-router-balanced');

await page.click('#chat-clear');
await ask('router-cost', 'Write a TypeScript function that validates an Indonesian NIK, with unit tests.');
await shot('a03-scenario1-router-cost');

await page.click('#chat-clear');
await ask('qwen', 'In one sentence: what is Azure Container Apps?').catch(() => console.log('qwen answer timed out'));
await shot('a04-qwen-custom-provider');

// Scenario 2: automatic model selection on AI Gateway aliases
const s2 = await page.$('input[name="scenario"][value="2"]:not([disabled])');
if (s2) {
  await page.click('#chat-clear');
  await s2.check();
  await ask('auto-cost', EASY, 1).catch(() => console.log('auto-cost answer timed out'));
  await ask('auto-cost', HARD, 2).catch(() => console.log('auto-cost answer timed out'));
  await shot('a05-scenario2-auto-cost');

  await page.click('#chat-clear');
  await page.selectOption('#chat-target', 'auto-balanced');
  await page.selectOption('#chat-objective', 'quality');
  await page.fill('#chat-input', HARD);
  await page.click('#chat-send');
  await waitAnswer(1).catch(() => console.log('auto-balanced answer timed out'));
  await shot('a06-scenario2-per-request-objective');
}

await page.click('[data-tab="compare"]');
await page.click('#cmp-presets button:has-text("Reasoning")');
await page.click('#cmp-run');
await page.waitForSelector('#cmp-results .card', { timeout: 300_000 });
await page.waitForFunction(() => !document.querySelector('#cmp-run').disabled, null, { timeout: 300_000 });
await shot('a07-compare-modes', true);

await page.click('[data-tab="image"]');
await page.click('#img-run');
await page.waitForSelector('#img-out img', { timeout: 240_000 }).catch(() => console.log('image timed out'));
await shot('a08-image-mai');

await page.click('[data-tab="setup"]');
await page.waitForSelector('#setup-body table', { timeout: 120_000 }).catch(() => console.log('setup table timed out'));
await shot('a09-routing-setup', true);
await browser.close();
