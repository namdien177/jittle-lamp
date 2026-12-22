import guide from "./agent-guide.md" with { type: "text" };

/** The text behind /llms.txt. Edit agent-guide.md; only the API address is filled in here. */
export const buildAgentGuide = (apiOrigin: string): string =>
	guide.replaceAll("{{apiOrigin}}", apiOrigin);
