/**
 * Renders one remote LiveKit video track for a dashboard camera tile.
 */

import { useEffect, useRef } from "react";

export default function LiveKitVideoTile({
  track,
  className = "h-full w-full object-cover",
  muted = true,
}) {
  const videoRef = useRef(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !track) return undefined;
    track.attach(el);
    return () => {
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
