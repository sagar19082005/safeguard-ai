/**
 * Renders one remote LiveKit video track for a dashboard camera tile.
 */

import { useEffect, useRef } from "react";

export default function LiveKitVideoTile({
  track,
  onFrame,
  className = "h-full w-full object-cover",
  muted = true,
}) {
  const videoRef = useRef(null);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !track) return undefined;
    track.attach(el);
    let active = true;
    let frameCallbackId;
    let frameCheckTimer;

    if (typeof el.requestVideoFrameCallback === "function") {
      const reportFrame = () => {
        if (!active) return;
        onFrameRef.current?.(Date.now());
        frameCallbackId = el.requestVideoFrameCallback(reportFrame);
      };
      frameCallbackId = el.requestVideoFrameCallback(reportFrame);
    } else {
      let lastCurrentTime = -1;
      frameCheckTimer = setInterval(() => {
        if (el.readyState < 2 || el.currentTime === lastCurrentTime) return;
        lastCurrentTime = el.currentTime;
        onFrameRef.current?.(Date.now());
      }, 250);
    }

    return () => {
      active = false;
      if (frameCallbackId != null) el.cancelVideoFrameCallback?.(frameCallbackId);
      if (frameCheckTimer) clearInterval(frameCheckTimer);
      track.detach(el);
    };
  }, [track]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      className={className}
    />
  );
}
