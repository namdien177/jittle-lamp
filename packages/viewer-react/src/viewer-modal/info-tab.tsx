import { useEffect, useRef, useState } from "react";
import type * as React from "react";
import { Check, Plus } from "lucide-react";

import { describeRecorder } from "./recorder";
import type { ViewerEvidenceTag, ViewerModalProps, ViewerRecordingFact } from "./types";

function Facts(props: { rows: readonly ViewerRecordingFact[] }): React.JSX.Element {
  return (
    <dl className="jl-vm-facts">
      {props.rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{row.href ? <a href={row.href} target="_blank" rel="noreferrer">{row.value}</a> : row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Tag(props: { tag: ViewerEvidenceTag }): React.JSX.Element {
  return (
    <span className="jl-vm-tag">
      <span className="jl-vm-tag-dot" style={{ background: props.tag.color }} aria-hidden />
      {props.tag.name}
    </span>
  );
}

function TagPicker(props: { tags: ViewerEvidenceTag[]; available: ViewerEvidenceTag[]; saving: boolean; onChange: (tagIds: string[]) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Shown at once; the saved tags replace it when they come back.
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(props.tags.map((tag) => tag.id)));
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => setSelected(new Set(props.tags.map((tag) => tag.id))), [props.tags]);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const toggle = (tagId: string): void => {
    const next = new Set(selected);
    if (!next.delete(tagId)) next.add(tagId);
    setSelected(next);
    props.onChange([...next]);
  };
  const visible = props.available.filter((tag) => tag.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="jl-vm-menu" ref={rootRef}>
      <button ref={buttonRef} type="button" className="jl-vm-text-btn" aria-expanded={open} disabled={props.saving && !open} onClick={() => setOpen(!open)}>
        <Plus aria-hidden size={13} /> Add tag
      </button>
      {open ? (
        <div
          className="jl-vm-menu-list jl-vm-tag-menu"
          role="dialog"
          aria-label="Choose tags"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            setOpen(false);
            buttonRef.current?.focus();
          }}
        >
          <input className="jl-vm-input" autoFocus value={query} placeholder="Find a tag" aria-label="Find a tag" onChange={(event) => setQuery(event.currentTarget.value)} />
          <div className="jl-vm-tag-options">
            {visible.length === 0 ? <p className="jl-vm-none">No tags found.</p> : null}
            {visible.map((tag) => (
              <button key={tag.id} type="button" className="jl-vm-menu-item" role="checkbox" aria-checked={selected.has(tag.id)} onClick={() => toggle(tag.id)}>
                <span className="jl-vm-tag-dot" style={{ background: tag.color }} aria-hidden />
                <span>{tag.name}</span>
                {selected.has(tag.id) ? <Check aria-hidden size={14} strokeWidth={2.4} /> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Tags(props: ViewerModalProps): React.JSX.Element | null {
  const tags = props.evidenceTags ?? [];
  const canEdit = props.canUpdateEvidenceTags === true;
  if (tags.length === 0 && !canEdit) return null;
  return (
    <section className="jl-vm-section">
      <h3>Tags</h3>
      <div className="jl-vm-tags">
        {tags.map((tag) => <Tag key={tag.id} tag={tag} />)}
        {canEdit ? (
          <TagPicker tags={tags} available={props.availableEvidenceTags ?? []} saving={props.evidenceTagsSaving === true} onChange={props.onEvidenceTagsChange ?? (() => undefined)} />
        ) : null}
      </div>
    </section>
  );
}

function Recording(props: ViewerModalProps): React.JSX.Element {
  const recorder = describeRecorder(props.aboutEvidence);
  const people = props.recordedBy ? [{ label: "Recorded by", value: props.recordedBy.displayName }] : [];
  // A name that already is the address does not need the address again.
  const email = props.recordedBy?.email && props.recordedBy.email !== props.recordedBy.displayName ? [{ label: "Email", value: props.recordedBy.email }] : [];
  return (
    <>
      <section className="jl-vm-section">
        <h3>Recording</h3>
        <Facts rows={[...people, ...email, ...(props.recordingFacts ?? [])]} />
      </section>
      <section className="jl-vm-section">
        <h3>{recorder.title}</h3>
        <Facts rows={recorder.rows.map(([label, value]) => ({ label, value }))} />
      </section>
    </>
  );
}

export function InfoTab(props: ViewerModalProps): React.JSX.Element {
  return (
    <div className="jl-vm-info">
      {props.infoPanel ?? null}
      <Tags {...props} />
      {props.infoPanel ? null : <Recording {...props} />}
    </div>
  );
}
