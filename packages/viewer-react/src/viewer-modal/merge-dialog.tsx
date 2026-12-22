import type * as React from "react";

import type { ViewerModalProps } from "./types";

/** Names a merged group of actions. */
export function MergeActionsDialog(props: ViewerModalProps): React.JSX.Element | null {
  const { mergeDialog } = props;
  if (!mergeDialog.open) return null;
  return (
    <div className="jl-vm-dialog-backdrop">
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Merge actions"
        className="jl-vm-dialog"
        onSubmit={(event) => {
          event.preventDefault();
          props.onMergeConfirm();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          props.onMergeCancel();
        }}
      >
        <h2>Merge {mergeDialog.selectedCount} actions</h2>
        <label>
          Name for the merged action
          <input className="jl-vm-input" autoFocus value={mergeDialog.value} onChange={(event) => props.onMergeValueChange(event.currentTarget.value)} />
        </label>
        {mergeDialog.error ? <p className="jl-vm-callout" data-severity="error" role="alert">{mergeDialog.error}</p> : null}
        <footer>
          <button type="button" className="jl-vm-btn" onClick={props.onMergeCancel}>Cancel</button>
          <button type="submit" className="jl-vm-btn" data-primary="true">Merge</button>
        </footer>
      </form>
    </div>
  );
}
