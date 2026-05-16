const express = require('express');
const router = express.Router();
const multer = require('multer');
const { generateSummary } = require('../services/gemini');
const { isGeminiExhaustedError, buildLocalTripJournal } = require('../services/summaryJournalFallback');
const { getTrip, getTripEvents, isFirestoreReady } = require('../services/firebase');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const MAX_MODEL_IMAGES = 10;

/** @param {string} url */
async function fetchImageAsPhoto(url) {
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  try {
    const controller = new AbortController();
    const kill = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    clearTimeout(kill);
    if (!res.ok) return null;
    const mimeType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    if (!mimeType.startsWith('image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 18 * 1024 * 1024) return null;
    return { data: buf.toString('base64'), mimeType };
  } catch {
    return null;
  }
}

/** Omit bulky / duplicate fields from model text (itinerary is passed separately to generateSummary). */
function journalContextForModelText(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const {
    visionImageUrls: _v,
    tripCoverImageUrl: _c,
    clientItinerary: _ci,
    ...rest
  } = raw;
  return rest;
}

/**
 * POST /summary
 * Multipart: tripId (field) + optional journalContext (JSON string) + optional photo files
 * Returns: { narrative, highlights[], stats{}, photo_captions[], ai_decision_log[] }
 */
router.post('/', upload.array('photos', 20), async (req, res) => {
  try {
    const tripId = req.body.tripId;
    if (!tripId) return res.status(400).json({ error: 'tripId is required' });

    let journalContext = null;
    if (req.body.journalContext) {
      try {
        journalContext =
          typeof req.body.journalContext === 'string'
            ? JSON.parse(req.body.journalContext)
            : req.body.journalContext;
      } catch {
        journalContext = null;
      }
    }

    const offlineEligible =
      journalContext &&
      journalContext.offlineJournal === true &&
      journalContext.clientItinerary &&
      typeof journalContext.clientItinerary === 'object' &&
      String(tripId).startsWith('offline-');

    if (!offlineEligible && !isFirestoreReady()) {
      return res.status(503).json({
        error:
          'Journal for server-backed trips needs Firestore on the API. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY in backend .env, or use Generate journal from the app for offline plans (id starting with offline-).',
      });
    }

    /** @type {unknown[]} */
    let events = [];
    /** @type {Record<string, any> | null} */
    let itinerary = null;

    if (offlineEligible) {
      itinerary = { ...journalContext.clientItinerary };
      const title = typeof journalContext.tripTitle === 'string' ? journalContext.tripTitle.trim() : '';
      if (title && !itinerary.destination) itinerary.destination = title;
    } else {
      if (String(tripId).startsWith('offline-')) {
        return res.status(400).json({
          error:
            'Offline trip ids must be generated from the Journal page so itinerary data is included. Do not paste an offline- id in manual mode without that payload.',
        });
      }
      const trip = await getTrip(tripId);
      if (!trip) {
        return res.status(404).json({
          error:
            'Trip not found in Firestore. Use the trip id from Plan (after the server saves the plan), ensure the backend is running on port 3001 with Firestore enabled, and that the id matches documents in collection "trips".',
        });
      }
      events = await getTripEvents(tripId);
      itinerary = trip.itinerary;
    }

    if (!itinerary) {
      return res.status(400).json({ error: 'No itinerary available for this journal request.' });
    }

    const uploaded = (req.files || []).map((f) => ({
      data: f.buffer.toString('base64'),
      mimeType: f.mimetype,
    }));

    const remotePhotos = [];
    if (journalContext && typeof journalContext === 'object') {
      const cover = journalContext.tripCoverImageUrl;
      if (typeof cover === 'string') {
        const p = await fetchImageAsPhoto(cover);
        if (p) remotePhotos.push(p);
      }
      const visionUrls = Array.isArray(journalContext.visionImageUrls) ? journalContext.visionImageUrls : [];
      for (const u of visionUrls.slice(0, 5)) {
        if (remotePhotos.length >= 6) break;
        if (typeof u !== 'string') continue;
        const p = await fetchImageAsPhoto(u);
        if (p) remotePhotos.push(p);
      }
    }

    const combined = [...remotePhotos, ...uploaded].slice(0, MAX_MODEL_IMAGES);

    console.log(
      `[/summary] trip ${tripId} mode=${offlineEligible ? 'offline-client' : 'firestore'} events=${events.length} photos=${combined.length} (remote=${remotePhotos.length} upload=${uploaded.length}) journal=${journalContext ? 'yes' : 'no'}`
    );

    const jcText = journalContextForModelText(journalContext);

    /** @type {Record<string, any>} */
    let summary;

    try {
      const summaryText = await generateSummary(events, itinerary, combined, jcText);

      try {
        const jsonMatch = summaryText.match(/\{[\s\S]*\}/);
        summary = jsonMatch ? JSON.parse(jsonMatch[0]) : { narrative: summaryText };
      } catch {
        summary = { narrative: summaryText };
      }
    } catch (err) {
      if (!isGeminiExhaustedError(err)) throw err;

      console.warn('[/summary] Gemini quota/error — synthesized local journal:', err.message?.slice?.(0, 200));

      summary = buildLocalTripJournal({
        tripId,
        eventLog: events,
        itinerary,
        photoCount: combined.length,
        journalContext: jcText,
      });
    }

    res.json({ tripId, ...summary });
  } catch (err) {
    console.error('[/summary] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
