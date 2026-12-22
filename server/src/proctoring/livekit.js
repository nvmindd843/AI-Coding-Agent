import {
  AccessToken,
  RoomServiceClient,
  EgressClient,
  WebhookReceiver,
  RoomEgress,
  AutoTrackEgress,
  S3Upload,
  TrackSource,
} from 'livekit-server-sdk';
import { config } from '../config.js';

/**
 * Everything that talks to the LiveKit media server lives here, behind a small
 * object so the rest of the app (and the tests) never touch the SDK.
 *
 * Token minting and webhook signature checks are local computation, so they
 * work with no network. Only the `net` methods call out, and tests replace
 * exactly those.
 *
 * Safety properties are fixed here, not left to callers:
 *   - A student token may publish camera + microphone and nothing else, and
 *     may NOT subscribe: a student can never see or hear another student.
 *   - A proctor token may subscribe and may NOT publish, and is `hidden`, so
 *     students do not see an observer in the room.
 *   - Recording is made by the student's browser, not by LiveKit.
 */

const HTTP_URL = (wsUrl) => wsUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');

export function createLiveKitProvider(cfg = config.proctor) {
  const httpUrl = HTTP_URL(cfg.livekitUrl);
  let rooms = null;
  let egress = null;
  const roomClient = () => (rooms ??= new RoomServiceClient(httpUrl, cfg.apiKey, cfg.apiSecret));
  const egressClient = () => (egress ??= new EgressClient(httpUrl, cfg.apiKey, cfg.apiSecret));
  const receiver = () => new WebhookReceiver(cfg.apiKey, cfg.apiSecret);

  const s3 = () =>
    new S3Upload({
      accessKey: cfg.storage.accessKey,
      secret: cfg.storage.secret,
      region: cfg.storage.region,
      endpoint: cfg.storage.endpoint,
      bucket: cfg.storage.bucket,
      forcePathStyle: cfg.storage.forcePathStyle,
    });

  /** Where LiveKit writes each track. Identity is in the path so a file maps back to a candidate. */
  const filepathTemplate = () =>
    `${cfg.storage.prefix}/{room_name}/{publisher_identity}/{track_source}-{time}`;

  return {
    url: cfg.livekitUrl,

    // ---- local (no network) ------------------------------------------------

    async studentToken({ roomName, identity, name, ttlSeconds }) {
      const at = new AccessToken(cfg.apiKey, cfg.apiSecret, { identity, name, ttl: ttlSeconds });
      at.addGrant({
        roomJoin: true,
        room: roomName,
        canPublish: true,
        canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE],
        canSubscribe: false,
        canPublishData: false,
      });
      return at.toJwt();
    },

    async proctorToken({ roomName, identity, name, ttlSeconds }) {
      const at = new AccessToken(cfg.apiKey, cfg.apiSecret, { identity, name, ttl: ttlSeconds });
      at.addGrant({
        roomJoin: true,
        room: roomName,
        canPublish: false,
        canSubscribe: true,
        canPublishData: false,
        hidden: true,
      });
      return at.toJwt();
    },

    /** Verify the signature LiveKit puts on every webhook and parse the body. */
    async receiveWebhook(rawBody, authHeader) {
      return receiver().receive(rawBody, authHeader);
    },

    // ---- network -----------------------------------------------------------

    net: {
      /** Idempotent: an existing room of that name is returned unchanged. */
      async createRoom({ roomName, record, maxParticipants }) {
        return roomClient().createRoom({
          name: roomName,
          // A long empty timeout so a student who drops and reconnects finds
          // the room (and its recording policy) still there.
          emptyTimeout: 60 * 60,
          departureTimeout: 5 * 60,
          maxParticipants,
          // No server-side egress: the student's browser records (see /segment).
        });
      },

      /** Closing the room disconnects everyone and lets LiveKit finalise the files. */
      async deleteRoom(roomName) {
        await roomClient().deleteRoom(roomName);
      },

      /**
       * What is actually being published by this candidate right now, straight
       * from the media server -- the one source a browser cannot forge.
       */
      async participantState(roomName, identity) {
        let p;
        try {
          p = await roomClient().getParticipant(roomName, identity);
        } catch {
          return { connected: false, camera: false, microphone: false };
        }
        const live = (src) => (p.tracks ?? []).some((t) => t.source === src && !t.muted);
        return {
          connected: true,
          camera: live(TrackSource.CAMERA),
          microphone: live(TrackSource.MICROPHONE),
        };
      },

      /** Disconnect one candidate (they finished). Their recordings are finalised by the media server. */
      async removeParticipant(roomName, identity) {
        await roomClient().removeParticipant(roomName, identity);
      },

      /** Recordings currently running in a room, for the "is it really recording" light. */
      async activeEgressCount(roomName) {
        const list = await egressClient().listEgress({ roomName, active: true });
        return list.length;
      },
    },
  };
}

let provider = null;

/** The process-wide provider, created on first use from config. */
export function getProvider() {
  provider ??= createLiveKitProvider();
  return provider;
}

/** Tests swap in a provider whose `net` methods are fakes. */
export function setProviderForTests(p) {
  provider = p;
}
