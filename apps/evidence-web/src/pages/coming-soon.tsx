import React from "react";
import { FileText } from "lucide-react";
import { Link } from "react-router";

import { PageHeader } from "../components/page";
import { buttonVariants } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty";

export function DocumentsPage(): React.JSX.Element {
  return (
    <>
      <PageHeader title="Documents" />
      <EmptyState
        className="my-auto border-0"
        icon={<FileText aria-hidden />}
        title="Documents are coming"
        description="Test plans, specs and QA reports will live here, next to the recordings they describe."
        action={
          <Link to="/evidence" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Go to recordings
          </Link>
        }
      />
    </>
  );
}
