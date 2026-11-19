import type React from "react";
import { createRoot } from "react-dom/client";
import { Analytics, type BeforeSendEvent } from "@vercel/analytics/react";
import { RouterProvider } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";

import { AuthProvider } from "./auth";
import { clerkPublishableKey } from "./env";
import { startExtensionAuthBridge } from "./extension-auth-bridge";
import { createQueryClient } from "./queries";
import { router } from "./router";
import { ToastProvider } from "./toast";

const queryClient = createQueryClient();
const isVercelDeployment = process.env.VERCEL === "1";

// The Slack player's URL carries its signed viewer link (pages/slack-embed.tsx), so its page
// views are never sent.
function withoutSlackPlayer(event: BeforeSendEvent): BeforeSendEvent | null {
  if (new URL(event.url).pathname.startsWith("/embed/")) return null;
  return event;
}

// Vercel Analytics only runs on Vercel deployments.
function VercelAnalytics(): React.JSX.Element | null {
  if (!isVercelDeployment) return null;
  return <Analytics mode="production" beforeSend={withoutSlackPlayer} />;
}

export function bootstrap(): void {
  const root = document.getElementById("app");
  if (!root) throw new Error("Evidence web root element was not found.");
  if (clerkPublishableKey) {
    startExtensionAuthBridge();
  }

  const app = (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
        <VercelAnalytics />
      </ToastProvider>
    </QueryClientProvider>
  );

  createRoot(root).render(<AuthProvider>{app}</AuthProvider>);
}
