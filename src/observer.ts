import { mkdir, writeFile } from "node:fs/promises";
import { chromium, type Page } from "playwright";

const gameUrl = "https://pokecatch-online.app/";
const profileDir = ".local/pokecatch-observer-profile";
const snapshotPath = "runtime/observer-snapshot.json";

const consoleErrors: string[] = [];
const pageErrors: string[] = [];
const failedResponses: string[] = [];

await mkdir("runtime", { recursive: true });

const context = await chromium.launchPersistentContext(profileDir, {
  channel: "chrome",
  headless: false,
});

const page = context.pages()[0] ?? (await context.newPage());
attachDiagnostics(page);
await page.goto(gameUrl, { waitUntil: "domcontentloaded" });

console.log(`Read-only observer opened ${gameUrl}`);
console.log(`Separate browser profile: ${profileDir}`);

const capture = async (): Promise<void> => {
  const snapshot = await page.evaluate(() => ({
    capturedAt: new Date().toISOString(),
    url: location.href,
    title: document.title,
    visibleText: document.body?.innerText.slice(0, 20_000) ?? "",
  }));

  await writeFile(
    snapshotPath,
    `${JSON.stringify({ ...snapshot, consoleErrors, pageErrors, failedResponses }, null, 2)}\n`,
  );
};

await capture();
const interval = setInterval(() => void capture(), 1_000);

const shutdown = async (): Promise<void> => {
  clearInterval(interval);
  await context.close();
};

process.once("SIGINT", () => void shutdown().finally(() => process.exit(0)));
process.once("SIGTERM", () => void shutdown().finally(() => process.exit(0)));

function attachDiagnostics(currentPage: Page): void {
  currentPage.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  currentPage.on("pageerror", (error) => pageErrors.push(error.message));
  currentPage.on("response", (response) => {
    if (response.status() >= 400) {
      failedResponses.push(`${response.status()} ${response.url()}`);
    }
  });
}
