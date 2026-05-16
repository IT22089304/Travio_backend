/**
 * Live trip pipeline routes.
 *
 * POST /live/ping
 *   Body: { uid, tripId, lat, lng, itinerary }
 *   Registers the user's latest location + itinerary with tripMonitor.
 *   Returns immediately — notifications arrive via SSE stream.
 *
 * DELETE /live/ping
 *   Body: { uid }
 *   Deregisters session (called on tab unload).
 *
 * GET /live/stream/:uid
 *   Server-Sent Events stream.  Keep this connection open; notifications
 *   are pushed here by tripMonitor whenever a stop is due soon.
 */

const express = require('express');
const router = express.Router();
const { registerPing, registerStream, deregisterSession } = require('../services/tripMonitor');

// POST /live/ping
router.post('/ping', (req, res) => {
  const { uid, tripId, lat, lng, itinerary, completedStopIds } = req.body;
  if (!uid) return res.status(400).json({ error: 'uid is required' });
  if (!tripId) return res.status(400).json({ error: 'tripId is required' });

  const parsedLat = parseFloat(lat);
  const parsedLng = parseFloat(lng);
  if (!isFinite(parsedLat) || !isFinite(parsedLng)) {
    return res.status(400).json({ error: 'lat and lng must be valid numbers' });
  }

  registerPing({
    uid,
    tripId,
    lat: parsedLat,
    lng: parsedLng,
    itinerary: itinerary || null,
    completedStopIds: Array.isArray(completedStopIds) ? completedStopIds : [],
  });
  return res.json({ ok: true, ts: Date.now() });
});

// DELETE /live/ping  (tab unload)
router.delete('/ping', (req, res) => {
  const { uid } = req.body;
  if (uid) deregisterSession(uid);
  return res.json({ ok: true });
});

// GET /live/stream/:uid  — SSE
router.get('/stream/:uid', (req, res) => {
  const { uid } = req.params;
  if (!uid) return res.status(400).json({ error: 'uid is required' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // disable nginx buffering if proxied
  res.flushHeaders();

  registerStream(uid, res);

  // Keep-alive comment every 30 s so the connection survives idle proxies
  const heartbeat = setInterval(() => {
    if (res.writableEnded) { clearInterval(heartbeat); return; }
    try { res.write(': ping\n\n'); } catch (_) { clearInterval(heartbeat); }
  }, 30_000);

  req.on('close', () => clearInterval(heartbeat));
});

module.exports = router;
