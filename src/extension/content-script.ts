import { inspectCurrentPage } from "../runtime/dry-run.js";

// Keep the first pass intentionally observable and non-mutating.
console.info("[pokecatch-agent] content script loaded");
inspectCurrentPage();
