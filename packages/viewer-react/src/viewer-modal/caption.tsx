import { useLayoutEffect, useRef } from "react";
import type * as React from "react";
import type { VoiceLine } from "@jittle-lamp/shared";

// CSS makes a box around text on two rows as wide as it may be, not as wide as the rows are.
function fitToText(box: HTMLElement, text: HTMLElement): void {
  box.style.width = "";
  const words = document.createRange();
  words.selectNodeContents(text);
  const { width } = words.getBoundingClientRect();
  // In em, because the size of the text follows the video.
  if (width > 0) box.style.width = `${Math.ceil((width / Number.parseFloat(getComputedStyle(box).fontSize)) * 100) / 100 + 0.02}em`;
}

/** The line being said, over the video. */
export function Caption(props: { line: VoiceLine; language: string | null }): React.JSX.Element {
  const boxRef = useRef<HTMLParagraphElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const { text } = props.line;
  useLayoutEffect(() => {
    if (boxRef.current && textRef.current) fitToText(boxRef.current, textRef.current);
  }, [text]);
  return (
    <div className="jl-vm-caption">
      <p ref={boxRef} lang={props.language ?? undefined}><span ref={textRef}>{text}</span></p>
    </div>
  );
}
