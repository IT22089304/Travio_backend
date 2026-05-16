/**
 * Trip Monitor — backend loop that runs every 5 minutes.
 *
 * Flow:
 *  1. Frontend (LivePage) calls POST /live/ping  every ~90s with { uid, tripId, lat, lng, itinerary }.
 *  2. We store the latest ping per user in memory.
 *  3. Every 5 minutes we iterate all registered sessions, find stops whose
 *     arrival_time falls in the next [0, WINDOW_MIN] minutes, and check whether
 *     the traveller is far from that stop.  If so we emit an SSE event to that
 *     user's open stream.
 *
 * Notifications are deduplicated per (uid + stopId + "window") so the same
 * nudge is not sent more than once per trip session.
 */

const LOOP_MS      = 5 * 60 * 1000;   // how often the job runs
const WINDOW_MIN   = 5;                // warn when stop starts within this many minutes
const NEAR_KM      = 1.5;             // consider traveller "on track" if within this km
const STALE_MS     = 15 * 60 * 1000;  // ignore location older than 15 minutes

/** uid → { tripId, lat, lng, itinerary, updatedAt } */
const sessions = new Map();

/** uid → SSE Response object */
const streams = new Map();

/** uid → Set of dedup keys already sent */
const sent = new Map();

// ---------------------------------------------------------------------------
// Haversine distance (returns km)
// ---------------------------------------------------------------------------
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ---------------------------------------------------------------------------
// Parse "HH:MM" or "HH:MM:SS" or ISO string → minutes since midnight (local)
// ---------------------------------------------------------------------------
function toMinutes(t) {
  if (!t) return null;
  const s = String(t);
  if (s.includes('T')) {
    const d = new Date(s);
    if (!isNaN(d)) return d.getHours() * 60 + d.getMinutes();
  }
  const parts = s.split(':').map(Number);
  if (parts.length >= 2 && parts.every((n) => !isNaN(n))) return parts[0] * 60 + parts[1];
  return null;
}

// ---------------------------------------------------------------------------
// Send one SSE event to a uid's stream
// ---------------------------------------------------------------------------
function emitToUser(uid, event) {
  const res = streams.get(uid);
  if (!res || res.writableEnded) {
    streams.delete(uid);
    return;
  }
  try {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  } catch (_) {
    streams.delete(uid);
  }
}

// ---------------------------------------------------------------------------
// Core check — called by the loop and also immediately on each fresh ping
// ---------------------------------------------------------------------------
function checkSession(uid, session) {
  const { tripId, lat, lng, itinerary, updatedAt, completedStopIds = new Set() } = session;
  if (!itinerary?.days) return;

  // Skip stale location
  const locationAge = Date.now() - updatedAt;
  const locationKnown = locationAge < STALE_MS;

  const nowMins = new Date().getHours() * 60 + new Date().getMinutes();

  for (const day of itinerary.days) {
    for (const stop of day.stops || []) {
      // Skip stops the traveller already marked as done
      if (stop.id && completedStopIds.has(String(stop.id))) continue;

      const stopMins = toMinutes(stop.arrival_time);
      if (stopMins == null) continue;

      const minsUntil = stopMins - nowMins;
      if (minsUntil < 0 || minsUntil > WINDOW_MIN) continue;

      // This stop is due within WINDOW_MIN minutes
      const dedupeKey = `${tripId}|${stop.id ?? stop.name}|${Math.floor(nowMins / WINDOW_MIN)}`;
      const userSent = sent.get(uid) ?? new Set();
      if (userSent.has(dedupeKey)) continue;

      // Build notification payload
      let notification;
      if (!locationKnown) {
        // No fresh GPS — time-based reminder only
        notification = {
          type: 'upcoming_stop',
          stopName: stop.name,
          stopType: stop.type,
          minsUntil: Math.round(minsUntil),
          message: `"${stop.name}" starts in ~${Math.round(minsUntil)} min`,
          icon: stopIcon(stop.type),
          locationKnown: false,
        };
      } else {
        const stopLat = Number(stop.lat);
        const stopLng = Number(stop.lng);
        const hasCoords = isFinite(stopLat) && isFinite(stopLng);
        const distKm = hasCoords ? haversineKm(lat, lng, stopLat, stopLng) : null;
        const onTrack = distKm != null ? distKm <= NEAR_KM : null;

        notification = {
          type: 'upcoming_stop',
          stopName: stop.name,
          stopType: stop.type,
          minsUntil: Math.round(minsUntil),
          distKm: distKm != null ? +distKm.toFixed(2) : null,
          onTrack,
          locationKnown: true,
          message: buildMessage(stop, minsUntil, distKm, onTrack),
          icon: stopIcon(stop.type),
        };
      }

      emitToUser(uid, notification);
      userSent.add(dedupeKey);
      sent.set(uid, userSent);

      console.log(`[TripMonitor] ▶ uid=${uid} stop="${stop.name}" in ${Math.round(minsUntil)}min`);
    }
  }
}

function buildMessage(stop, minsUntil, distKm, onTrack) {
  const time = `~${Math.round(minsUntil)} min`;
  if (onTrack === null) return `"${stop.name}" starts in ${time}`;
  if (onTrack) return `"${stop.name}" starts in ${time} — you're on track 📍`;
  return `"${stop.name}" starts in ${time} — you're ${distKm?.toFixed(1)} km away, head over now!`;
}

function stopIcon(type) {
  const map = {
    restaurant: '🍽️', meal: '🍽️',
    hotel: '🏨', accommodation: '🏨',
    attraction: '🏛️', activity: '🎯',
    transport: '🚆', transit: '🚌',
  };
  return map[String(type).toLowerCase()] ?? '📍';
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Called from POST /live/ping */
function registerPing({ uid, tripId, lat, lng, itinerary, completedStopIds = [] }) {
  sessions.set(uid, { tripId, lat, lng, itinerary, completedStopIds: new Set(completedStopIds.map(String)), updatedAt: Date.now() });
  // Run an immediate lightweight check so the user gets feedback right away
  checkSession(uid, sessions.get(uid));
}

/** Called from GET /live/stream/:uid */
function registerStream(uid, res) {
  streams.set(uid, res);
  // Clean up when the client disconnects
  res.on('close', () => {
    if (streams.get(uid) === res) streams.delete(uid);
    console.log(`[TripMonitor] SSE stream closed uid=${uid}`);
  });
  // Send a heartbeat immediately so the browser confirms the connection
  try {
    res.write(`data: ${JSON.stringify({ type: 'connected', uid })}\n\n`);
  } catch (_) {}
}

/** Called from POST /live/ping when tab unmounts */
function deregisterSession(uid) {
  sessions.delete(uid);
  sent.delete(uid);
}

// ---------------------------------------------------------------------------
// 5-minute loop
// ---------------------------------------------------------------------------
function startLoop() {
  setInterval(() => {
    if (sessions.size === 0) return;
    console.log(`[TripMonitor] 5-min check — ${sessions.size} active session(s)`);
    for (const [uid, session] of sessions) {
      try {
        checkSession(uid, session);
      } catch (err) {
        console.error(`[TripMonitor] Error checking uid=${uid}:`, err.message);
      }
    }
  }, LOOP_MS);
  console.log('[TripMonitor] Loop started — checking every 5 minutes');
}

module.exports = { startLoop, registerPing, registerStream, deregisterSession };
