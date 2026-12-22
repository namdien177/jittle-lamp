import { createServer, type ServerResponse } from "node:http";

// The app under test in the sample recording: a form that adds a class. Saving without a capacity
// fails on the server. The whole page takes the colour of its state, so a test can tell from one
// video frame which moment the viewer is showing.

export const STATE_COLOURS = {
  idle: [255, 255, 255],
  saving: [245, 158, 11],
  failed: [220, 38, 38],
  saved: [22, 163, 74]
} as const;

export type ClassAppState = keyof typeof STATE_COLOURS;

// Longer than a second, so a time written in whole seconds still falls inside the state.
const SAVE_TAKES_MS = 1500;

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>New class</title><style>
body { margin: 0; min-height: 100vh; font: 20px system-ui; background: rgb(${STATE_COLOURS.idle}); }
form { position: absolute; right: 60px; top: 60px; width: 340px; padding: 32px; background: #fff; display: grid; gap: 16px; }
input, button { font: inherit; padding: 8px; }
</style></head><body><form><h1>New class</h1>
<label>Name <input name="name"></label><label>Capacity <input name="capacity"></label>
<button type="submit">Save</button><p role="status"></p></form><script>
const colours = ${JSON.stringify(STATE_COLOURS)};
const show = (state, text) => {
  document.body.style.background = "rgb(" + colours[state] + ")";
  document.querySelector("[role=status]").textContent = text;
};
fetch("/classes").then((response) => response.json()).then((classes) => console.info("Loaded " + classes.length + " classes"));
document.querySelector("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { name, capacity } = Object.fromEntries(new FormData(event.target));
  show("saving", "Saving");
  const response = await fetch("/classes", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer Demo****" },
    body: JSON.stringify(capacity ? { name, capacity: Number(capacity) } : { name })
  });
  if (response.ok) return show("saved", "Saved");
  show("failed", "Something went wrong");
  console.error("Could not save class");
});
</script></body></html>`;

const sendJson = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { "content-type": "application/json", "x-request-id": `req-${status}` });
  response.end(JSON.stringify(body));
};

export async function startClassApp(): Promise<{ origin: string; stop: () => Promise<void> }> {
  const server = createServer(async (request, response) => {
    if (request.url !== "/classes") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(page);
      return;
    }
    if (request.method === "GET") {
      sendJson(response, 200, [{ name: "Daisy" }, { name: "Rose" }]);
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const { capacity } = JSON.parse(Buffer.concat(chunks).toString()) as { capacity?: number };
    await new Promise((resolve) => setTimeout(resolve, SAVE_TAKES_MS));
    if (capacity === undefined) sendJson(response, 500, { message: "capacity is required", code: "CAPACITY_MISSING" });
    else sendJson(response, 201, { id: "class-3" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The class app has no port");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      })
  };
}
