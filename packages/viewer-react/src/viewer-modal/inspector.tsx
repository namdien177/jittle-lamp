import { useState } from "react";
import type * as React from "react";
import { Copy, X } from "lucide-react";
import type { TimelineItem } from "@jittle-lamp/shared";
import { splitRequestUrl } from "@jittle-lamp/viewer-core";

import { buildCurl } from "./curl";
import { formatDuration, formatRowTime, statusTone } from "./format";
import { CodeBlock } from "./json-view";
import { TabList } from "./tab-list";

// The request, log entry or action under review, in the lower part of the panel so the list it
// came from stays in view. Values copy when clicked.

type OnCopy = (value: string, label: string) => void;
type NetworkPayload = Extract<TimelineItem["payload"], { kind: "network" }>;
type NetworkBody = NonNullable<NetworkPayload["request"]["body"]>;
type RequestCookies = NetworkPayload["request"]["cookies"];
type SetCookies = NonNullable<NetworkPayload["response"]>["setCookies"];

const DEFAULT_SHARE = 58;
const MIN_SHARE = 25;
const MAX_SHARE = 85;

function clampShare(share: number): number {
  return Math.min(MAX_SHARE, Math.max(MIN_SHARE, Math.round(share)));
}

/** Drag or arrow-key divider between the list and the inspector. */
function useSplit(): { share: number; divider: React.JSX.Element } {
  const [share, setShare] = useState(DEFAULT_SHARE);
  const divider = (
    <div
      className="jl-vm-split"
      role="separator"
      aria-label="Resize details"
      aria-orientation="horizontal"
      aria-valuemin={MIN_SHARE}
      aria-valuemax={MAX_SHARE}
      aria-valuenow={share}
      tabIndex={0}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const area = event.currentTarget.closest(".jl-vm-panel-body")?.getBoundingClientRect();
        if (!area || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        setShare(clampShare(((area.bottom - event.clientY) / area.height) * 100));
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        setShare((current) => clampShare(current + (event.key === "ArrowUp" ? 5 : -5)));
      }}
    />
  );
  return { share, divider };
}

export function Inspector(props: { item: TimelineItem; onClose: () => void; onCopy: OnCopy }): React.JSX.Element {
  const { share, divider } = useSplit();
  return (
    <section className="jl-vm-inspector" aria-label="Details" style={{ "--jl-vm-inspector-share": `${share}%` } as React.CSSProperties}>
      {divider}
      <InspectorContent {...props} />
    </section>
  );
}

function InspectorContent(props: { item: TimelineItem; onClose: () => void; onCopy: OnCopy }): React.JSX.Element {
  const { payload } = props.item;
  if (payload.kind === "network") return <RequestDetails payload={payload} onClose={props.onClose} onCopy={props.onCopy} />;
  return <EventDetails item={props.item} onClose={props.onClose} onCopy={props.onCopy} />;
}

function CloseButton(props: { onClose: () => void }): React.JSX.Element {
  return (
    <button type="button" className="jl-vm-icon" aria-label="Close details" data-tip="Close  Esc" onClick={props.onClose}>
      <X aria-hidden size={16} />
    </button>
  );
}

const REQUEST_TABS = [
  { id: "response", label: "Response" },
  { id: "request", label: "Request" },
  { id: "headers", label: "Headers" },
  { id: "cookies", label: "Cookies" }
] as const;
type RequestTab = (typeof REQUEST_TABS)[number]["id"];

function RequestDetails(props: { payload: NetworkPayload; onClose: () => void; onCopy: OnCopy }): React.JSX.Element {
  const { payload, onCopy } = props;
  // Stays put while stepping through requests: someone comparing headers keeps seeing headers.
  const [tab, setTab] = useState<RequestTab>("response");
  const { path } = splitRequestUrl(payload.url);
  return (
    <>
      <header className="jl-vm-inspector-head">
        <button type="button" className="jl-vm-inspector-title" title={payload.url} aria-label={`Copy request URL: ${payload.url}`} onClick={() => onCopy(payload.url, "request URL")}>
          <span className="jl-vm-row-method">{payload.method}</span> {path}
        </button>
        <span className="jl-vm-status jl-vm-num" data-tone={payload.failureText ? "err" : statusTone(payload.status ?? null)}>
          {payload.failureText ? "Failed" : payload.status ?? "No answer"}
        </span>
        <span className="jl-vm-inspector-time jl-vm-num">{formatDuration(payload.durationMs)}</span>
        <CloseButton onClose={props.onClose} />
      </header>
      <div className="jl-vm-inspector-bar">
        <TabList label="Request details" tabs={REQUEST_TABS} active={tab} onSelect={setTab} variant="small" panelId="jl-vm-request-panel" />
        <span className="jl-vm-inspector-actions">
          <button type="button" className="jl-vm-text-btn" onClick={() => onCopy(buildCurl(payload), "cURL command")}>
            <Copy aria-hidden size={13} /> cURL
          </button>
        </span>
      </div>
      <div className="jl-vm-inspector-body" role="tabpanel" id="jl-vm-request-panel" tabIndex={0}>
        <RequestTabContent tab={tab} payload={payload} onCopy={onCopy} />
      </div>
    </>
  );
}

function RequestTabContent(props: { tab: RequestTab; payload: NetworkPayload; onCopy: OnCopy }): React.JSX.Element {
  const { payload, onCopy } = props;
  switch (props.tab) {
    case "response":
      return (
        <>
          {payload.failureText ? <p className="jl-vm-callout" data-severity="error">{payload.failureText}</p> : null}
          <BodyContent body={payload.response?.body} empty="The response had no body." copyAs="response body" onCopy={onCopy} />
        </>
      );
    case "request":
      return (
        <>
          <Section title="URL"><Value value={payload.url} copyAs="request URL" onCopy={onCopy} /></Section>
          <QuerySection url={payload.url} onCopy={onCopy} />
          <Section title="Body"><BodyContent body={payload.request.body} empty="The request had no body." copyAs="request body" onCopy={onCopy} /></Section>
        </>
      );
    case "headers":
      return (
        <>
          <HeadersSection title="Response headers" headers={payload.response?.headers ?? []} onCopy={onCopy} />
          <HeadersSection title="Request headers" headers={payload.request.headers} onCopy={onCopy} />
        </>
      );
    case "cookies":
      return (
        <CookiesContent
          sent={payload.request.cookies}
          received={payload.response?.setCookies ?? []}
          receivedHeaders={payload.response?.setCookieHeaders ?? []}
          onCopy={onCopy}
        />
      );
  }
}

function Section(props: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section className="jl-vm-section">
      <h3>{props.title}</h3>
      {props.children}
    </section>
  );
}

function Value(props: { value: string; copyAs: string; onCopy: OnCopy }): React.JSX.Element {
  return (
    <button type="button" className="jl-vm-value" title="Click to copy" onClick={() => props.onCopy(props.value, props.copyAs)}>
      {props.value}
    </button>
  );
}

function Pair(props: { name: string; value: string; copyAs: string; onCopy: OnCopy }): React.JSX.Element {
  return (
    <div className="jl-vm-pair">
      <span className="jl-vm-pair-name">{props.name}</span>
      <Value value={props.value} copyAs={props.copyAs} onCopy={props.onCopy} />
    </div>
  );
}

function QuerySection(props: { url: string; onCopy: OnCopy }): React.JSX.Element | null {
  const { path } = splitRequestUrl(props.url);
  const query = [...new URLSearchParams(path.split("?")[1] ?? "")];
  if (query.length === 0) return null;
  return (
    <Section title="Query">
      {query.map(([name, value], index) => (
        <Pair key={`${name}-${index}`} name={name} value={value} copyAs={name} onCopy={props.onCopy} />
      ))}
    </Section>
  );
}

function HeadersSection(props: { title: string; headers: ReadonlyArray<{ name: string; value: string }>; onCopy: OnCopy }): React.JSX.Element {
  return (
    <Section title={props.title}>
      {props.headers.length === 0 ? <p className="jl-vm-none">None captured.</p> : null}
      {props.headers.map((header, index) => (
        <Pair key={`${header.name}-${index}`} name={header.name} value={header.value} copyAs={header.name} onCopy={props.onCopy} />
      ))}
    </Section>
  );
}

function cookieMeta(cookie: { domain?: string | undefined; path?: string | undefined; secure?: boolean | undefined; httpOnly?: boolean | undefined; sameSite?: string | undefined }): string {
  return [
    cookie.domain,
    cookie.path ? `path ${cookie.path}` : null,
    cookie.sameSite ? `SameSite ${cookie.sameSite}` : null,
    cookie.secure ? "Secure" : null,
    cookie.httpOnly ? "HttpOnly" : null
  ]
    .filter(Boolean)
    .join(", ");
}

function CookieRow(props: { name: string; value: string; meta: string; raw: string; blockedReasons: readonly string[]; onCopy: OnCopy }): React.JSX.Element {
  return (
    <div className="jl-vm-pair">
      <span className="jl-vm-pair-name">{props.name}</span>
      <button type="button" className="jl-vm-value" title="Click to copy" onClick={() => props.onCopy(props.raw, "cookie")}>
        {props.value}
        {props.meta ? <small>{props.meta}</small> : null}
        {props.blockedReasons.length > 0 ? <small data-severity="error">Blocked: {props.blockedReasons.join(", ")}</small> : null}
      </button>
    </div>
  );
}

function CookiesContent(props: { sent: RequestCookies; received: SetCookies; receivedHeaders: readonly string[]; onCopy: OnCopy }): React.JSX.Element {
  return (
    <>
      <Section title="Set by the response">
        {props.received.length === 0 && props.receivedHeaders.length === 0 ? <p className="jl-vm-none">None.</p> : null}
        {props.received.map((cookie, index) => (
          <CookieRow key={`${cookie.name}-${index}`} name={cookie.name} value={cookie.value} meta={cookieMeta(cookie)} raw={cookie.raw} blockedReasons={[]} onCopy={props.onCopy} />
        ))}
        {props.receivedHeaders.map((header, index) => (
          <Pair key={`${header}-${index}`} name="Set-Cookie" value={header} copyAs="Set-Cookie header" onCopy={props.onCopy} />
        ))}
      </Section>
      <Section title="Sent with the request">
        {props.sent.length === 0 ? <p className="jl-vm-none">None.</p> : null}
        {props.sent.map((entry, index) => (
          <CookieRow
            key={`${entry.cookie.name}-${index}`}
            name={entry.cookie.name}
            value={entry.cookie.value}
            meta={cookieMeta(entry.cookie)}
            raw={`${entry.cookie.name}=${entry.cookie.value}`}
            blockedReasons={entry.blockedReasons}
            onCopy={props.onCopy}
          />
        ))}
      </Section>
    </>
  );
}

function BodyContent(props: { body: NetworkBody | undefined; empty: string; copyAs: string; onCopy: OnCopy }): React.JSX.Element {
  const { body, onCopy } = props;
  if (!body) return <p className="jl-vm-none">{props.empty}</p>;
  if (body.disposition !== "captured" || body.value === undefined) {
    return <p className="jl-vm-none">{`Not captured: ${body.disposition}${body.reason ? ` (${body.reason})` : ""}.`}</p>;
  }
  if (body.encoding === "base64") return <p className="jl-vm-none">{`Binary content, ${body.byteLength ?? "unknown"} bytes.`}</p>;
  if (body.value === "") return <p className="jl-vm-none">{props.empty}</p>;
  const text = body.value;
  return (
    <div className="jl-vm-copyable">
      <button type="button" className="jl-vm-icon" aria-label={`Copy ${props.copyAs}`} data-tip={`Copy ${props.copyAs}`} onClick={() => onCopy(text, props.copyAs)}>
        <Copy aria-hidden size={14} />
      </button>
      <CodeBlock text={text} />
    </div>
  );
}

const LEVEL_NAMES = { debug: "Debug log", info: "Log", warn: "Warning", error: "Console error" } as const;

function eventTitle(payload: TimelineItem["payload"]): string {
  if (payload.kind === "console") return LEVEL_NAMES[payload.level];
  if (payload.kind === "error") return "Page error";
  if (payload.kind === "interaction") return "Action";
  return "Event";
}

function EventDetails(props: { item: TimelineItem; onClose: () => void; onCopy: OnCopy }): React.JSX.Element {
  const { item, onCopy } = props;
  const { payload } = item;
  const raw = JSON.stringify(payload, null, 2);
  return (
    <>
      <header className="jl-vm-inspector-head">
        <strong className="jl-vm-inspector-title">{eventTitle(payload)}</strong>
        <span className="jl-vm-inspector-time jl-vm-num">{formatRowTime(item.offsetMs)}</span>
        <button type="button" className="jl-vm-text-btn" onClick={() => onCopy(raw, "event")}>
          <Copy aria-hidden size={13} /> Copy
        </button>
        <CloseButton onClose={props.onClose} />
      </header>
      <div className="jl-vm-inspector-body" tabIndex={0} role="region" aria-label={eventTitle(payload)}>
        <EventContent item={item} onCopy={onCopy} />
        <details className="jl-vm-raw">
          <summary>Raw event</summary>
          <CodeBlock text={raw} />
        </details>
      </div>
    </>
  );
}

function EventContent(props: { item: TimelineItem; onCopy: OnCopy }): React.JSX.Element {
  const { item, onCopy } = props;
  const { payload } = item;
  if (payload.kind === "console") {
    // The message is usually the arguments joined; list them only when they say more.
    const args = payload.args.filter((arg) => !payload.message.includes(arg));
    return (
      <>
        <CodeBlock text={payload.message} />
        {args.length > 0 ? <Section title="Arguments">{args.map((arg, index) => <CodeBlock key={index} text={arg} />)}</Section> : null}
      </>
    );
  }
  if (payload.kind === "error") {
    return (
      <>
        <p className="jl-vm-callout" data-severity="error">{payload.message}</p>
        {payload.stack ? <CodeBlock text={payload.stack} /> : null}
      </>
    );
  }
  if (payload.kind !== "interaction") return <CodeBlock text={item.label} />;
  const selector = payload.selector ?? payload.target?.selector;
  const page = payload.type === "navigation" ? payload.url : payload.page?.url ?? item.tab?.url;
  return (
    <Section title={item.label}>
      {selector ? <Pair name="Selector" value={selector} copyAs="selector" onCopy={onCopy} /> : null}
      {payload.target?.dataTestId ? <Pair name="Test ID" value={payload.target.dataTestId} copyAs="test ID" onCopy={onCopy} /> : null}
      {page ? <Pair name="Page" value={page} copyAs="page URL" onCopy={onCopy} /> : null}
      {payload.page ? <Pair name="Window" value={`${payload.page.viewport.width} × ${payload.page.viewport.height}`} copyAs="window size" onCopy={onCopy} /> : null}
    </Section>
  );
}
