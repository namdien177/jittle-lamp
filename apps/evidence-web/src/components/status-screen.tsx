import React from "react";
import { TriangleAlert } from "lucide-react";

import { cn } from "../lib/cn";
import { Wordmark } from "./brand";

/** A whole window for one short thing: a message, a password, a code. */
export function StandaloneScreen(props: { title: string; detail?: React.ReactNode; isError?: boolean; children?: React.ReactNode; className?: string }): React.JSX.Element {
  return (
    <main className="jl-status-screen">
      <section className={cn("w-full max-w-sm pb-[10vh]", props.className)}>
        <Wordmark className="mb-8 [.jl-app_&]:hidden" />
        <div aria-live="polite">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
            {props.isError ? <TriangleAlert aria-hidden className="size-5 shrink-0 text-destructive" /> : null}
            {props.title}
          </h1>
          {props.detail ? <p className="mt-2 text-base text-muted-foreground">{props.detail}</p> : null}
        </div>
        {props.children ? <div className="mt-6">{props.children}</div> : null}
      </section>
    </main>
  );
}

/** Loading, a failure, or something that is not open to you. */
export function StatusScreen(props: {
  title: string;
  detail?: React.ReactNode;
  tone?: "neutral" | "error";
  loading?: boolean;
  children?: React.ReactNode;
}): React.JSX.Element {
  if (props.loading) {
    return (
      <main className="jl-status-screen jl-status-screen-loading">
        <div className="jl-status-loading" aria-live="polite">
          <div aria-hidden className="jl-modern-loader">
            <span className="jl-modern-loader-ring" />
          </div>
          <h1 className="jl-status-loading-title">{props.title}</h1>
          {props.detail ? <p className="jl-status-loading-detail">{props.detail}</p> : null}
          {props.children ? <div className="mt-5">{props.children}</div> : null}
        </div>
      </main>
    );
  }
  return (
    <StandaloneScreen title={props.title} detail={props.detail} isError={props.tone === "error"}>
      {props.children ? <div className="flex flex-wrap gap-2">{props.children}</div> : null}
    </StandaloneScreen>
  );
}
