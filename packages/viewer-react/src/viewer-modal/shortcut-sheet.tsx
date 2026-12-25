import { useEffect, useRef } from "react";
import type * as React from "react";
import { X } from "lucide-react";

type ShortcutGroup = { title: string; rows: ReadonlyArray<{ keys: readonly string[]; label: string }> };

function shortcutGroups(options: { comments: boolean; neighbours: boolean; tabCount: number; skipGaps: boolean; voice: boolean; subtitles: boolean }): ShortcutGroup[] {
  return [
    {
      title: "Find the problem",
      rows: [
        { keys: ["E"], label: "Next problem" },
        { keys: ["⇧", "E"], label: "Previous problem" },
        { keys: ["↑", "↓"], label: "Previous or next event" },
        { keys: ["/"], label: "Search" },
        { keys: Array.from({ length: options.tabCount }, (_, index) => String(index + 1)), label: "Switch tab" },
        ...(options.comments ? [{ keys: ["C"], label: "Comment on this moment" }] : []),
        ...(options.neighbours ? [{ keys: ["[", "]"], label: "Previous or next recording" }] : [])
      ]
    },
    {
      title: "Play",
      rows: [
        { keys: ["Space"], label: "Play or pause" },
        { keys: ["←", "→"], label: "Back or forward 5 seconds" },
        { keys: ["<", ">"], label: "Slower or faster" },
        ...(options.skipGaps ? [{ keys: ["S"], label: "Skip idle gaps" }] : []),
        { keys: ["M"], label: "Mute" },
        ...(options.voice ? [{ keys: ["V"], label: "Voice on or off" }] : []),
        ...(options.subtitles ? [{ keys: ["T"], label: "Subtitles on or off" }] : []),
        { keys: ["F"], label: "Full screen" }
      ]
    }
  ];
}

export function ShortcutSheet(props: {
  enabled: boolean;
  comments: boolean;
  neighbours: boolean;
  skipGaps: boolean;
  voice: boolean;
  subtitles: boolean;
  tabCount: number;
  onEnabledChange: (enabled: boolean) => void;
  onClose: () => void;
}): React.JSX.Element {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const before = document.activeElement;
    // A native modal dialog keeps focus inside and returns Escape to us.
    dialogRef.current?.showModal();
    closeRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialogRef}
      className="jl-vm-sheet"
      aria-label="Keyboard shortcuts"
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div className="jl-vm-sheet-body">
        <header>
          <h2>Keyboard shortcuts</h2>
          <button ref={closeRef} type="button" className="jl-vm-icon" aria-label="Close" onClick={props.onClose}><X aria-hidden size={16} /></button>
        </header>
        <div className="jl-vm-sheet-groups">
          {shortcutGroups(props).map((group) => (
            <section key={group.title}>
              <h3>{group.title}</h3>
              <dl>
                {group.rows.map((row) => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>{row.keys.map((key) => <kbd key={key}>{key}</kbd>)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <label className="jl-vm-sheet-switch">
          <input type="checkbox" checked={props.enabled} onChange={(event) => props.onEnabledChange(event.currentTarget.checked)} />
          Use single-key shortcuts on this device
        </label>
      </div>
    </dialog>
  );
}
