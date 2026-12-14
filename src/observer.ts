import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { chromium, type Page } from "playwright";
import { parseGameState } from "./core/state-parser.js";

const gameUrl = "https://pokecatch-online.app/";
const profileDir = ".local/pokecatch-observer-profile";
const snapshotPath = "runtime/observer-snapshot.json";
const bootstrap = process.argv.includes("--bootstrap");
const historyPath = "runtime/observer-history.ndjson";

const consoleErrors: string[] = [];
const pageErrors: string[] = [];
const failedResponses: string[] = [];
let previousVisibleText = "";

await mkdir("runtime", { recursive: true });

const context = await chromium.launchPersistentContext(profileDir, {
  channel: "chrome",
  headless: false,
});

const page = context.pages()[0] ?? (await context.newPage());
attachDiagnostics(page);
await page.goto(gameUrl, { waitUntil: "domcontentloaded" });

if (bootstrap) await continueExistingRun(page);

console.log(`Read-only observer opened ${gameUrl}`);
console.log(`Separate browser profile: ${profileDir}`);

const capture = async (): Promise<void> => {
  const snapshot = await page.evaluate(() => ({
    capturedAt: new Date().toISOString(),
    url: location.href,
    title: document.title,
    visibleText: document.body?.innerText.slice(0, 20_000) ?? "",
    headings: [...document.querySelectorAll("h1, h2, h3")]
      .map((element) => element.textContent?.trim())
      .filter((text): text is string => Boolean(text)),
    interactiveElements: [
      ...document.querySelectorAll("button, [role=button], input, select, a"),
    ]
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        text: element.textContent?.trim().slice(0, 120) ?? "",
        ariaLabel: element.getAttribute("aria-label"),
        type: element.getAttribute("type"),
        disabled: element instanceof HTMLButtonElement && element.disabled,
      }))
      .filter((element) => element.text || element.ariaLabel),
    localStorageKeys: Object.keys(localStorage).sort(),
    sessionStorageKeys: Object.keys(sessionStorage).sort(),
  }));
  const state = parseGameState(snapshot);
  const changedLines = getNewLines(previousVisibleText, snapshot.visibleText);
  previousVisibleText = snapshot.visibleText;

  if (changedLines.length > 0) {
    await appendFile(
      historyPath,
      `${JSON.stringify({ capturedAt: snapshot.capturedAt, state, changedLines })}\n`,
    );
  }

  await writeFile(
    snapshotPath,
    `${JSON.stringify({ ...snapshot, state, consoleErrors, pageErrors, failedResponses }, null, 2)}\n`,
  );
};

function getNewLines(previous: string, current: string): string[] {
  const previousLines = new Set(previous.split("\n").map((line) => line.trim()).filter(Boolean));
  return current
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 1 && !previousLines.has(line))
    .slice(-20);
}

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

async function continueExistingRun(currentPage: Page): Promise<void> {
  const continueButton = currentPage
    .getByText(/^(继续|Continue)$/)
    .first();

  if (await continueButton.isVisible().catch(() => false)) {
    await continueButton.click();
    console.log("Bootstrap: continued the existing isolated run");
  } else {
    console.log("Bootstrap: no Continue button found; left the page unchanged");
  }
}
