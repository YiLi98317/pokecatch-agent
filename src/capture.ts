import { chromium, type Page } from "playwright";

const profileDir = ".local/pokecatch-observer-profile";
const gameUrl = "https://pokecatch-online.app/";
const target = argument("--pokemon") ?? "大针蜂";
const execute = process.argv.includes("--execute");
const timeoutMinutes = Number(argument("--minutes") ?? "30");

await main();

async function main(): Promise<void> {
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: "chrome",
    headless: false,
  });
  const page = context.pages()[0] ?? (await context.newPage());

  try {
    await page.goto(gameUrl, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1_000);
    await continueExistingRun(page);
    await openProgress(page);

    const plan = await inspectTarget(page, target);
    console.log(JSON.stringify({ mode: execute ? "execute" : "plan", target, plan }, null, 2));

    if (!plan.found) {
      console.log("Target is not available in the selected stage preview; no action taken.");
      process.exitCode = 2;
      return;
    }

    if (!execute) {
      console.log("Plan only: rerun with --execute to start/restart the selected stage.");
      return;
    }

    await startSelectedStage(page);
    await monitorCapture(page, target, timeoutMinutes);
  } finally {
    await context.close();
  }
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function continueExistingRun(currentPage: Page): Promise<void> {
  const button = currentPage.getByText(/^(继续|Continue)$/).first();
  if (await button.isVisible().catch(() => false)) {
    await button.click({ force: true });
    await currentPage.waitForTimeout(1_000);
  }
}

async function openProgress(currentPage: Page): Promise<void> {
  await currentPage.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find((element) => {
      const text = element.textContent?.trim();
      return text === "进度" || text === "Progress";
    });
    button?.click();
  });
  await currentPage.waitForTimeout(700);
}

async function inspectTarget(currentPage: Page, requestedTarget: string): Promise<{
  found: boolean;
  dex?: string | undefined;
  title?: string | undefined;
  stage?: string | undefined;
  status?: string | undefined;
}> {
  return currentPage.evaluate((needle) => {
    const aliases = needle === "大针蜂" || needle.toLowerCase() === "beedrill"
      ? ["大针蜂", "Beedrill"]
      : [needle];
    const entry = [...document.querySelectorAll<HTMLElement>(".mp-pk [data-dex]")]
      .find((element) => aliases.some((alias) => element.getAttribute("title")?.includes(alias)));
    const stage = document.querySelector<HTMLElement>(".mp-det");
    if (!entry) return { found: false };
    return {
      found: true,
      dex: entry.dataset.dex,
      title: entry.getAttribute("title") ?? undefined,
      status: entry.className,
      stage: stage?.querySelector("h3")?.textContent?.trim(),
    };
  }, requestedTarget);
}

async function startSelectedStage(currentPage: Page): Promise<void> {
  const button = currentPage
    .locator(".mp-det button")
    .filter({ hasText: /重新开始|继续|Restart|Continue/ })
    .last();
  if (!(await button.isVisible().catch(() => false))) {
    throw new Error("Could not find the selected stage start/restart button.");
  }
  await button.click({ force: true });
  console.log("Started the selected stage; battles remain fully automatic.");
}

async function monitorCapture(currentPage: Page, requestedTarget: string, minutes: number): Promise<void> {
  const deadline = Date.now() + minutes * 60_000;
  while (Date.now() < deadline) {
    const result = await inspectTarget(currentPage, requestedTarget);
    const text = await currentPage.locator("body").innerText();
    const captured = result.status?.includes("got") || text.includes(`捕获了${requestedTarget}`) || text.includes(`caught ${requestedTarget}`);
    if (captured) {
      console.log(`Captured ${requestedTarget}. Stopping without further actions.`);
      return;
    }
    await currentPage.waitForTimeout(5_000);
  }
  throw new Error(`Timed out after ${minutes} minutes without capturing ${requestedTarget}.`);
}
