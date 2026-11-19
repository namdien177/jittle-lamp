import React from "react";
import {
  createBrowserRouter,
  Outlet,
  Navigate,
  redirect,
  ScrollRestoration,
  useLocation,
  useNavigation
} from "react-router";

import { clerkPublishableKey } from "./env";
import { StatusScreen } from "./components/status-screen";
import { Button } from "./components/ui/button";
import { RequireAuth } from "./components/workspace/require-auth";
import { WorkspaceShell } from "./components/workspace/workspace-shell";
import { DesktopAuthApprovalPage, ExtensionAuthApprovalPage } from "./desktop-auth-page";
import { ComingSoonPage } from "./pages/coming-soon";
import { CloudEvidencePage, SharedEvidencePage } from "./pages/evidence-viewer";
import { JoinPage } from "./pages/join";
import { LandingPage } from "./pages/landing";
import { PrivacyPage } from "./pages/privacy";
import { RouteError } from "./pages/route-error";
import { legacyTestCaseSettingsRoutes, testingSettingsRoute } from "./pages/settings-test-cases/routes";
import { testCaseAdminRoutes } from "./test-cases/admin-routes";

/** Thin progress bar shown during route transitions. */
function GlobalPendingBar(): React.JSX.Element | null {
  const navigation = useNavigation();
  if (navigation.state === "idle") return null;
  return (
    <div className="fixed inset-x-0 top-0 z-[1000] h-0.5 overflow-hidden bg-transparent" aria-hidden>
      <div className="h-full w-2/5 animate-[shimmer_1s_linear_infinite] bg-[linear-gradient(90deg,transparent,var(--primary),transparent)] bg-[length:200%_100%]" />
    </div>
  );
}

function RootLayout(): React.JSX.Element {
  return (
    <>
      <GlobalPendingBar />
      <ScrollRestoration />
      <Outlet />
    </>
  );
}

/**
 * Signed-out fallback for the workspace. The marketing landing owns "/", every
 * other workspace route prompts sign-in (or explains a missing Clerk config).
 */
function WorkspaceGateFallback(): React.JSX.Element {
  const location = useLocation();
  if (location.pathname === "/") return <LandingPage />;
  if (!clerkPublishableKey) {
    return (
      <StatusScreen
        tone="error"
        title="Sign-in is not configured"
        detail="Set CLERK_PUBLISHABLE_KEY to access the authenticated workspace."
      >
        <Button onClick={() => window.location.assign("/")}>Back to home</Button>
      </StatusScreen>
    );
  }
  // RequireAuth renders the Clerk sign-in screen for its default signed-out state.
  return <RequireAuth>{null}</RequireAuth>;
}

function WorkspaceLayout(): React.JSX.Element {
  const fallback = <WorkspaceGateFallback />;
  return (
    <RequireAuth signedOut={fallback} notConfigured={fallback}>
      <WorkspaceShell>
        <Outlet />
      </WorkspaceShell>
    </RequireAuth>
  );
}

function NotFoundPage(): React.JSX.Element {
  return (
    <StatusScreen
      tone="error"
      title="Page not found"
      detail="The page you’re looking for doesn’t exist or may have moved."
    >
      <Button onClick={() => window.location.assign("/")}>Back to workspace</Button>
    </StatusScreen>
  );
}

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    hydrateFallbackElement: <StatusScreen loading title="Loading workspace" />,
    errorElement: <RouteError />,
    children: [
      // Authenticated workspace (persistent shell across these routes).
      {
        element: <WorkspaceLayout />,
        children: [
          { index: true, element: <Navigate to="/evidence" replace /> },
          { path: "evidence", lazy: async () => ({ Component: (await import("./pages/evidence-library")).EvidenceLibraryPage }) },
          { path: "evidence/:evidenceId", element: <CloudEvidencePage /> },
          { path: "test-cases", lazy: async () => ({ Component: (await import("./pages/test-cases")).TestCasesPage }) },
          { path: "test-cases/:id", lazy: async () => ({ Component: (await import("./pages/test-case")).TestCasePage }) },
          { path: "test-runs/:runId", lazy: async () => ({ Component: (await import("./pages/test-run")).TestRunPage }) },
          { path: "documents", element: <ComingSoonPage variant="documents" /> },
          ...testCaseAdminRoutes,
          testingSettingsRoute,
          { path: "organisations", lazy: async () => ({ Component: (await import("./pages/organisations")).OrganisationsListPage }) },
          {
            path: "organisations/:orgId",
            lazy: async () => ({ Component: (await import("./pages/organisations")).OrganisationDetailLayout }),
            loader: ({ params }) => {
              if (!params.orgId) throw redirect("/organisations");
              return null;
            },
            children: [
              { index: true, lazy: async () => ({ Component: (await import("./pages/organisations")).OrgMembersTab }) },
              // Legacy alias: members lived at .../members before becoming the index.
              { path: "members", loader: ({ params }) => redirect(`/organisations/${params.orgId}`) },
              { path: "roles", lazy: async () => ({ Component: (await import("./pages/organisations")).OrgRolesTab }) },
              { path: "invitations", lazy: async () => ({ Component: (await import("./pages/organisations")).OrgInvitationsTab }) },
              { path: "activity", lazy: async () => ({ Component: (await import("./pages/organisations")).OrgActivityTab }) },
              { path: "evidences", lazy: async () => ({ Component: (await import("./pages/organisations")).OrgEvidencesTab }) },
              { path: "storage", lazy: async () => ({ Component: (await import("./pages/organisation-storage")).OrgStorageTab }) },
              { path: "options", lazy: async () => ({ Component: (await import("./pages/organisations")).OrgOptionsTab }) }
            ]
          },
          {
            path: "settings",
            lazy: async () => ({ Component: (await import("./pages/settings")).SettingsPage }),
            children: [
              { index: true, lazy: async () => ({ Component: (await import("./pages/settings")).SettingsOverviewPage }) },
              { path: "ai-tokens", lazy: async () => ({ Component: (await import("./pages/settings")).SettingsAiTokensPage }) },
              { path: "api-tokens", lazy: async () => ({ Component: (await import("./pages/settings")).SettingsApiTokensPage }) },
              { path: "migration", lazy: async () => ({ Component: (await import("./pages/settings")).SettingsMigrationPage }) },
              ...legacyTestCaseSettingsRoutes
            ]
          }
        ]
      },

      // Public / standalone routes.
      { path: "quick-view", lazy: async () => ({ Component: (await import("./pages/quick-view")).QuickViewPage }) },
      { path: "privacy", element: <PrivacyPage /> },
      { path: "join", element: <JoinPage /> },
      { path: "share/:shareToken", element: <SharedEvidencePage /> },
      { path: "desktop-auth", element: <DesktopAuthApprovalPage /> },
      { path: "extension-auth", element: <ExtensionAuthApprovalPage /> },
      { path: "integrations/slack/connect", lazy: async () => ({ Component: (await import("./pages/slack-connect")).SlackConnectPage }) },
      // Loaded by Slack inside a details pane; signed link, no Jittle Lamp session.
      { path: "embed/slack", lazy: async () => ({ Component: (await import("./pages/slack-embed")).SlackEmbedPage }) },
      { path: "home", loader: () => redirect("/") },

      { path: "*", element: <NotFoundPage /> }
    ]
  }
]);
