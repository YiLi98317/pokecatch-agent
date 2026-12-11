import { cp, mkdir } from "node:fs/promises";

await mkdir("dist", { recursive: true });
await cp("extension/manifest.json", "dist/manifest.json");
