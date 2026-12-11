import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";

const host = "127.0.0.1";
const port = 8765;
const outputPath = new URL("../runtime/latest-snapshot.json", import.meta.url);

await mkdir(new URL("../runtime/", import.meta.url), { recursive: true });

const server = createServer(async (request, response) => {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");

  if (request.method === "OPTIONS") {
    response.writeHead(204).end();
    return;
  }

  if (request.method !== "POST" || request.url !== "/snapshot") {
    response.writeHead(404).end("Not found");
    return;
  }

  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString("utf8");

  try {
    const snapshot = JSON.parse(body);
    await writeFile(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`);
    response.writeHead(204).end();
    console.log(`Saved snapshot to ${new URL(outputPath).pathname}`);
  } catch (error) {
    response.writeHead(400).end("Invalid JSON");
    console.error("Could not save snapshot", error);
  }
});

server.listen(port, host, () => {
  console.log(`PokeCatch local bridge listening at http://${host}:${port}`);
});
