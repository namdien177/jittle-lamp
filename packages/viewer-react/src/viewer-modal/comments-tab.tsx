import { useEffect, useRef, useState } from "react";
import type * as React from "react";
import { ArrowUp, Clock } from "lucide-react";

import { commentMoment, formatClock, formatCommentTime, splitCommentTimes } from "./format";
import type { ViewerDiscussionComment, ViewerModalProps } from "./types";

// Comments are about a moment. The composer offers the time under the playhead and holds it from
// the first keystroke; times written in a comment jump the video.

function initials(name: string): string {
  const words = name.trim().split(/[\s@._-]+/).filter(Boolean);
  return `${words[0]?.charAt(0) ?? "?"}${words[1]?.charAt(0) ?? ""}`.toUpperCase();
}

function CommentBody(props: { body: string; durationSeconds: number; onSeekTo: (seconds: number) => void }): React.JSX.Element {
  return (
    <p>
      {splitCommentTimes(props.body, props.durationSeconds).map((part, index) => {
        if (part.type === "text") return part.text;
        return (
          <button key={index} type="button" className="jl-vm-time-link jl-vm-num" aria-label={`Go to ${part.text}`} onClick={() => props.onSeekTo(part.seconds)}>
            {part.text}
          </button>
        );
      })}
    </p>
  );
}

function Comment(props: { comment: ViewerDiscussionComment; durationSeconds: number; onSeekTo: (seconds: number) => void }): React.JSX.Element {
  const { comment } = props;
  return (
    <article className="jl-vm-comment">
      <span className="jl-vm-avatar" aria-hidden>{initials(comment.authorLabel)}</span>
      <div>
        <header>
          <strong>{comment.authorLabel}</strong>
          <time dateTime={new Date(comment.createdAt).toISOString()}>{formatCommentTime(comment.createdAt)}</time>
        </header>
        <CommentBody body={comment.body} durationSeconds={props.durationSeconds} onSeekTo={props.onSeekTo} />
      </div>
    </article>
  );
}

/** The playhead in whole seconds, so the composer redraws once a second and not on every update. */
function usePlayheadSeconds(videoRef: ViewerModalProps["videoRef"]): number {
  const [seconds, setSeconds] = useState(() => Math.floor(videoRef.current?.currentTime ?? 0));
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const update = (): void => setSeconds(Math.floor(video.currentTime));
    update();
    video.addEventListener("timeupdate", update);
    video.addEventListener("seeked", update);
    return () => {
      video.removeEventListener("timeupdate", update);
      video.removeEventListener("seeked", update);
    };
  }, [videoRef]);
  return seconds;
}

function Composer(props: ViewerModalProps & { durationSeconds: number; focusRequest: number }): React.JSX.Element {
  const draft = props.commentDraft ?? "";
  const playhead = usePlayheadSeconds(props.videoRef);
  // The moment the comment is about once typing has started; the playhead may move on after that.
  const [heldAt, setHeldAt] = useState<number | null>(null);
  const [withTime, setWithTime] = useState(true);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const at = heldAt ?? playhead;

  useEffect(() => {
    if (props.focusRequest > 0) inputRef.current?.focus();
  }, [props.focusRequest]);
  // The host clears the draft once a comment is saved.
  useEffect(() => {
    if (draft === "") setHeldAt(null);
  }, [draft]);

  const change = (value: string): void => {
    if (draft === "" && value !== "") {
      setHeldAt(playhead);
      props.videoRef.current?.pause();
    }
    props.onCommentDraftChange?.(value);
  };
  const submit = (): void => {
    const body = draft.trim();
    if (!body || props.commentSaving) return;
    const hasOwnTime = commentMoment(body, props.durationSeconds) !== null;
    props.onSubmitComment?.(withTime && !hasOwnTime ? `${formatClock(at)} ${body}` : body);
  };

  return (
    <form
      className="jl-vm-composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {props.commentNotice ? <p className="jl-vm-callout" data-severity="error" role="alert">{props.commentNotice}</p> : null}
      <textarea
        ref={inputRef}
        rows={2}
        placeholder="Leave a comment"
        aria-label="Leave a comment"
        value={draft}
        onChange={(event) => change(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="jl-vm-composer-bar">
        <button
          type="button"
          className="jl-vm-toggle jl-vm-num"
          aria-pressed={withTime}
          aria-label={`Link the comment to ${formatClock(at)}`}
          data-tip={withTime ? "Linked to this moment" : "About the whole recording"}
          data-tip-side="top"
          onClick={() => setWithTime(!withTime)}
        >
          <Clock aria-hidden size={13} /> {formatClock(at)}
        </button>
        <button type="submit" className="jl-vm-send" aria-label="Send comment" disabled={!draft.trim() || props.commentSaving}>
          <ArrowUp aria-hidden size={16} strokeWidth={2.25} />
        </button>
      </div>
    </form>
  );
}

export function CommentsTab(props: ViewerModalProps & { durationSeconds: number; focusRequest: number; onSeekTo: (seconds: number) => void }): React.JSX.Element {
  const comments = props.comments ?? [];
  const endRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [comments.length]);
  return (
    <div className="jl-vm-comments">
      <div className="jl-vm-comment-list">
        {comments.length === 0 ? <p className="jl-vm-empty">{props.commentsLoading ? "Loading comments…" : "No comments yet. A comment can point at a moment in the video."}</p> : null}
        {comments.map((comment) => (
          <Comment key={comment.id} comment={comment} durationSeconds={props.durationSeconds} onSeekTo={props.onSeekTo} />
        ))}
        <div ref={endRef} />
      </div>
      <Composer {...props} />
    </div>
  );
}
