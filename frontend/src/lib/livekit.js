/**
 * LiveKit helpers for AI-Safeguard multi-mobile camera streaming.
 * Tokens always come from the FastAPI backend — never embed LIVEKIT_API_SECRET here.
 */

import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  createLocalVideoTrack,
} from "livekit-client";
import { api } from "./api";

export const cameraIdentity = (cameraId) => `cam-${cameraId}`;

export const parseCameraIdFromIdentity = (identity) => {
  if (!identity || !identity.startsWith("cam-")) return null;
  const value = Number(identity.slice(4));
  return Number.isFinite(value) ? value : null;
};

export async function fetchLiveKitStatus() {
  try {
    return await api("/livekit/status");
  } catch {
    return { configured: false };
  }
}

export async function fetchViewerSession() {
  return api("/livekit/viewer-token", { method: "POST", body: {} });
}

export async function fetchPublisherSessionFromPairing(pairingToken) {
  return api(`/livekit/publisher-token/${pairingToken}`);
}

/**
 * Connect the dashboard as a subscribe-only viewer for the organization room.
 */
export async function connectViewerRoom({ onTrack, onParticipant, onConnection }) {
  const session = await fetchViewerSession();
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
    disconnectOnPageLeave: true,
  });

  const emitConnection = () => {
    onConnection?.(room.state, room);
  };

  room.on(RoomEvent.ConnectionStateChanged, emitConnection);
  room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
    if (track.kind !== Track.Kind.Video) return;
    onTrack?.({
      track,
      publication,
      participant,
      cameraId: parseCameraIdFromIdentity(participant.identity),
      attached: true,
    });
  });
  room.on(RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
    if (track.kind !== Track.Kind.Video) return;
    onTrack?.({
      track,
      publication,
      participant,
      cameraId: parseCameraIdFromIdentity(participant.identity),
      attached: false,
    });
  });
  room.on(RoomEvent.ParticipantConnected, (participant) => {
    onParticipant?.(participant, true);
  });
  room.on(RoomEvent.ParticipantDisconnected, (participant) => {
    onParticipant?.(participant, false);
  });

  await room.connect(session.url, session.token);
  emitConnection();

  // Attach already-published tracks (phone joined before the dashboard).
  for (const participant of room.remoteParticipants.values()) {
    onParticipant?.(participant, true);
    for (const publication of participant.trackPublications.values()) {
      if (publication.kind === Track.Kind.Video && publication.track) {
        onTrack?.({
          track: publication.track,
          publication,
          participant,
          cameraId: parseCameraIdFromIdentity(participant.identity),
          attached: true,
        });
      }
    }
  }

  return { room, session };
}

/**
 * Publish the phone camera into LiveKit with bandwidth-friendly constraints.
 */
export async function connectPublisherRoom({
  url,
  token,
  mediaStream,
  cameraName,
}) {
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
    disconnectOnPageLeave: true,
    publishDefaults: {
      videoCodec: "h264",
      videoEncoding: VideoPresets.h540.encoding,
      simulcast: true,
    },
  });

  await room.connect(url, token);

  const existingTrack = mediaStream?.getVideoTracks?.()?.[0];
  const videoTrack =
    existingTrack ||
    (await createLocalVideoTrack({
      facingMode: "environment",
      resolution: VideoPresets.h540.resolution,
    }));

  // Reuse the getUserMedia track when present so the camera is not opened twice.
  await room.localParticipant.publishTrack(videoTrack, {
    name: cameraName || "mobile-camera",
    source: Track.Source.Camera,
    simulcast: true,
    videoEncoding: VideoPresets.h540.encoding,
  });

  return { room, videoTrack };
}

export { ConnectionState, Room, RoomEvent, Track, VideoPresets };
