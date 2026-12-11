import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

await mkdir("dist", { recursive: true });
await cp("extension/manifest.json", "dist/manifest.json");

// Chrome content_scripts are classic scripts. TypeScript emits `export {}` for
// otherwise self-contained files under NodeNext, so remove that marker from
// this one browser entry point.
const contentScriptPath = "dist/extension/content-script.js";
const contentScript = await readFile(contentScriptPath, "utf8");
await writeFile(contentScriptPath, contentScript.replace(/\nexport \{\};\s*$/, "\n"));

const serviceWorkerPath = "dist/extension/service-worker.js";
const serviceWorker = await readFile(serviceWorkerPath, "utf8");
await writeFile(serviceWorkerPath, serviceWorker.replace(/\nexport \{\};\s*$/, "\n"));
