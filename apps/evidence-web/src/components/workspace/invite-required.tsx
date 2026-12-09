import React from "react";
import { useNavigate } from "react-router";

import { ApiError } from "../../api";
import { useAuth } from "../../auth";
import { StatusScreen } from "../status-screen";
import { Button } from "../ui/button";

/** The backend refused a signed-in person who has not registered and holds no invitation. */
export function isInviteRequiredError(error: unknown): boolean {
  return error instanceof ApiError && error.code === "AUTH_INVITE_REQUIRED";
}

export function InviteRequiredScreen(): React.JSX.Element {
  const navigate = useNavigate();
  const auth = useAuth();
  return (
    <StatusScreen
      tone="error"
      title="You need an invitation"
      detail="Jittle Lamp is invite-only. Open the invitation link you were sent, or enter the invitation code an organisation owner gave you."
    >
      <Button
        onClick={() => {
          const here = window.location.pathname + window.location.search;
          navigate(`/join?redirect=${encodeURIComponent(here)}`);
        }}
      >
        I have a code
      </Button>
      <Button variant="ghost" onClick={() => void auth.signOut()}>
        Sign out
      </Button>
    </StatusScreen>
  );
}
