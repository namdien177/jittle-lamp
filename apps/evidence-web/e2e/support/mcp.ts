import { type ChildProcessByStdio, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";

type Json = Record<string, any>;
type Reply = { id?: number; result?: Json; error?: { message: string } };

/** The Jittle Lamp MCP server as an agent's client starts it: a program spoken to line by line. */
export class McpClient {
  private nextId = 1;
  private readonly waiting = new Map<number, (reply: Reply) => void>();

  private constructor(private readonly server: ChildProcessByStdio<Writable, Readable, null>) {
    createInterface({ input: server.stdout }).on("line", (line) => {
      const reply = JSON.parse(line) as Reply;
      if (reply.id !== undefined) this.waiting.get(reply.id)?.(reply);
    });
  }

  static async start(stack: { apiOrigin: string; webOrigin: string }, token: string): Promise<McpClient> {
    const server = spawn("bun", ["--no-env-file", fileURLToPath(new URL("../../../mcp/src/index.ts", import.meta.url))], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, JL_AI_TOKEN: token, JITTLE_LAMP_API_ORIGIN: stack.apiOrigin, JITTLE_LAMP_WEB_ORIGIN: stack.webOrigin },
      stdio: ["pipe", "pipe", "inherit"]
    });
    const client = new McpClient(server);
    await client.send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1.0.0" } });
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    return client;
  }

  private async send(method: string, params: Json): Promise<Json> {
    const id = this.nextId;
    this.nextId += 1;
    const answered = new Promise<Reply>((resolve) => this.waiting.set(id, resolve));
    this.server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    const reply = await answered;
    if (!reply.result) throw new Error(`${method} failed: ${reply.error?.message}`);
    return reply.result;
  }

  /** Calls a tool that has to work and returns its data. */
  async use(tool: string, input: Json): Promise<Json> {
    const result = await this.send("tools/call", { name: tool, arguments: input });
    if (result.isError) throw new Error(`${tool} failed: ${JSON.stringify(result.content)}`);
    return result.structuredContent as Json;
  }

  stop(): void {
    this.server.kill();
  }
}
