import { zipRecording } from "./evidence";

type Json = Record<string, any>;
export type Answer = { status: number; body: Json };

/**
 * An agent that starts with a web address and a token, and learns the rest from the guide. Requests
 * go to the address the guide names, so a guide that points somewhere wrong fails the test.
 */
export class Agent {
  private constructor(
    readonly guide: string,
    readonly api: string,
    private readonly token: string
  ) {}

  static async readGuide(guideUrl: string, token: string): Promise<Agent> {
    const response = await fetch(guideUrl);
    if (!response.headers.get("content-type")?.startsWith("text/plain")) throw new Error(`${guideUrl} is not the guide`);
    const guide = await response.text();
    const api = /^API address: (\S+)$/m.exec(guide)?.[1];
    if (!api) throw new Error("The guide does not name the API address");
    return new Agent(guide, api, token);
  }

  /** The archive the guide shows as complete. */
  exampleArchive(): Json {
    const example = /```json\n([\s\S]+?)\n```/.exec(this.guide)?.[1];
    if (!example) throw new Error("The guide has no example recording");
    return JSON.parse(example) as Json;
  }

  async request(method: string, path: string, body?: unknown): Promise<Answer> {
    const isFile = body instanceof Uint8Array;
    const response = await fetch(`${this.api}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(body === undefined ? {} : { "content-type": isFile ? "application/zip" : "application/json" })
      },
      ...(body === undefined ? {} : { body: isFile ? new Uint8Array(body) : JSON.stringify(body) })
    });
    return { status: response.status, body: (await response.json()) as Json };
  }

  /** A request that has to work. */
  async ask(method: string, path: string, body?: unknown): Promise<Json> {
    const answer = await this.request(method, path, body);
    if (answer.status >= 300) throw new Error(`${method} ${path} answered ${answer.status}: ${JSON.stringify(answer.body)}`);
    return answer.body;
  }

  upload(archive: object, orgId: string, voiceBytes?: Uint8Array): Promise<Json> {
    const query = new URLSearchParams({ orgId, title: "name" in archive ? String(archive.name) : "" });
    return this.ask("POST", `/automation/evidences/zip?${query}`, zipRecording(archive, voiceBytes));
  }
}
