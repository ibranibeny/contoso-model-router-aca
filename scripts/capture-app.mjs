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

await page.goto(URL_, { waitUntil: 'networkidle', timeout: 180_000 });
await page.waitForFunction(() => document.querySelectorAll('#chat-target option').length > 0, null, { timeout: 120_000 });
await shot('a01-chat-empty');

await page.selectOption('#chat-target', 'router-balanced');
await page.fill('#chat-input', 'Hi! Say hello to our new team member Dewi in one friendly sentence, in Bahasa Indonesia.');
await page.click('#chat-send');
await waitAnswer(1);
await page.fill('#chat-input', 'Now a hard one: a train leaves Jakarta at 09:10 at 80 km/h toward Bandung (150 km). Another leaves Bandung at 09:40 at 70 km/h toward Jakarta. When and where do they meet? Show the reasoning.');
await page.click('#chat-send');
await waitAnswer(2);
await shot('a02-chat-router-balanced');

await page.click('#chat-clear');
await page.selectOption('#chat-target', 'router-cost');
await page.fill('#chat-input', 'Write a TypeScript function that validates an Indonesian NIK, with unit tests.');
await page.click('#chat-send');
await waitAnswer(1);
await shot('a03-chat-router-cost');

await page.click('#chat-clear');
await page.selectOption('#chat-target', 'qwen');
await page.fill('#chat-input', 'In one sentence: what is Azure Container Apps?');
await page.click('#chat-send');
await waitAnswer(1).catch(() => console.log('qwen answer timed out'));
await shot('a04-chat-qwen');

await page.click('[data-tab="compare"]');
await page.click('#cmp-presets button:has-text("Reasoning")');
await page.click('#cmp-run');
await page.waitForSelector('#cmp-results .card', { timeout: 300_000 });
await page.waitForFunction(() => !document.querySelector('#cmp-run').disabled, null, { timeout: 300_000 });
await shot('a05-compare-modes', true);

await page.click('[data-tab="image"]');
await page.click('#img-run');
await page.waitForSelector('#img-out img', { timeout: 240_000 }).catch(() => console.log('image timed out'));
await shot('a06-image-mai');

await page.click('[data-tab="setup"]');
await page.waitForSelector('#setup-body table', { timeout: 120_000 }).catch(() => console.log('setup table timed out'));
await shot('a07-routing-setup', true);

const aigw = await page.$('input[name="route"][value="aigw"]:not([disabled])');
if (aigw) {
  await page.click('[data-tab="chat"]');
  await aigw.check();
  await page.selectOption('#chat-target', 'auto-cost');
  await page.fill('#chat-input', 'Explain in three sentences how an AI gateway alias with automatic model selection picks a model.');
  await page.click('#chat-send');
  await waitAnswer(1).catch(() => console.log('AI Gateway answer timed out'));
  await shot('a08-chat-ai-gateway-auto-cost');
}
await browser.close();
