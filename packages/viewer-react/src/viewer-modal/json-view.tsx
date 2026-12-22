import { useMemo } from "react";
import type * as React from "react";

// Bodies arrive as one long line. JSON is laid out and lightly coloured; anything else is shown as
// it was sent.

// Colouring makes one element per token, so very large bodies stay plain.
const HIGHLIGHT_LIMIT = 60_000;
const FORMAT_LIMIT = 2_000_000;

/** Indented JSON, or null when the text is not JSON. */
export function formatJson(text: string): string | null {
  const start = text.trimStart().charAt(0);
  if ((start !== "{" && start !== "[") || text.length > FORMAT_LIMIT) return null;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return null;
  }
}

export type JsonToken = { type: "key" | "string" | "number" | "word" | "plain"; text: string };

const TOKENS = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;

export function tokenizeJson(text: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  let from = 0;
  for (const match of text.matchAll(TOKENS)) {
    if (match.index > from) tokens.push({ type: "plain", text: text.slice(from, match.index) });
    const [whole, quoted, colon, number] = match;
    if (quoted !== undefined && colon !== undefined) tokens.push({ type: "key", text: quoted }, { type: "plain", text: colon });
    else if (quoted !== undefined) tokens.push({ type: "string", text: quoted });
    else tokens.push({ type: number === undefined ? "word" : "number", text: whole });
    from = match.index + whole.length;
  }
  if (from < text.length) tokens.push({ type: "plain", text: text.slice(from) });
  return tokens;
}

export function CodeBlock(props: { text: string }): React.JSX.Element {
  const formatted = useMemo(() => formatJson(props.text), [props.text]);
  const tokens = useMemo(() => (formatted !== null && formatted.length <= HIGHLIGHT_LIMIT ? tokenizeJson(formatted) : null), [formatted]);
  if (!tokens) return <pre className="jl-vm-code">{formatted ?? props.text}</pre>;
  return (
    <pre className="jl-vm-code">
      {tokens.map((token, index) => (token.type === "plain" ? token.text : <span key={index} data-token={token.type}>{token.text}</span>))}
    </pre>
  );
}
