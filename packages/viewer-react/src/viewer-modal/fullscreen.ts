import { useCallback, useEffect, useState } from "react";
import type * as React from "react";

type WebkitFullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => void };
type WebkitFullscreenDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type WebkitFullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

function getFullscreenElement(): Element | null {
  const doc = document as WebkitFullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

/**
 * Fullscreens the wrapper that hosts both the video and the viewer's own controls (video.js's
 * player fullscreen would only take the <video> host, leaving the controls behind). Falls back to
 * the native video fullscreen on iOS Safari where element fullscreen is unavailable.
 */
function requestWrapperFullscreen(wrapper: HTMLElement, videoEl: HTMLVideoElement | null): void {
  if (typeof wrapper.requestFullscreen === "function") {
    void wrapper.requestFullscreen().catch(() => undefined);
    return;
  }
  const webkitWrapper = wrapper as WebkitFullscreenElement;
  if (typeof webkitWrapper.webkitRequestFullscreen === "function") {
    webkitWrapper.webkitRequestFullscreen();
    return;
  }
  (videoEl as WebkitFullscreenVideo | null)?.webkitEnterFullscreen?.();
}

function exitAnyFullscreen(): void {
  const doc = document as WebkitFullscreenDocument;
  if (typeof doc.exitFullscreen === "function") {
    void doc.exitFullscreen().catch(() => undefined);
    return;
  }
  doc.webkitExitFullscreen?.();
}

export function useFullscreen(wrapperRef: React.RefObject<HTMLElement | null>): { isFullscreen: boolean; toggleFullscreen: () => void } {
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const onChange = (): void => {
      const wrapper = wrapperRef.current;
      const element = getFullscreenElement();
      setIsFullscreen(Boolean(wrapper && element && (element === wrapper || wrapper.contains(element))));
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, [wrapperRef]);
  const toggleFullscreen = useCallback((): void => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    if (getFullscreenElement()) exitAnyFullscreen();
    else requestWrapperFullscreen(wrapper, wrapper.querySelector("video"));
  }, [wrapperRef]);
  return { isFullscreen, toggleFullscreen };
}
