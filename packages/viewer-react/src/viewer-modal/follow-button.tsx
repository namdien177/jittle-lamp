import type * as React from "react";
import { ArrowDownToLine } from "lucide-react";

/** Brings back a list that was scrolled away from where the video is. */
export function FollowButton(props: { onFollow: () => void }): React.JSX.Element {
  return (
    <button type="button" className="jl-vm-follow" onClick={props.onFollow}>
      <ArrowDownToLine aria-hidden size={14} strokeWidth={2} /> Follow video
    </button>
  );
}
