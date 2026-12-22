import React from "react";
import { Outlet } from "react-router";

import { SettingsLayout } from "../../components/page";

/** Settings of the test cases, for everyone in the organisation. The sidebar lists the pages. */
export function TestingSettingsLayout(): React.JSX.Element {
  return (
    <SettingsLayout>
      <Outlet />
    </SettingsLayout>
  );
}
