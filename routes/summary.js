const express = require('express');
const router = express.Router();
const multer = require('multer');
const { generateSummary } = require('../services/gemini');
const { getTrip, getTripEvents } = require('../services/firebase');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

/**
 * POST /summary
 * Multipart: tripId (field) + optional photo files
 * Returns: { narrative, highlights[], stats{}, photo_captions[], ai_decision_log[] }
 */
router.post('/', upload.array('photos', 20), async (req, res) => {
  try {
    const tripId = req.body.tripId;
    if (!tripId) return res.status(400).json({ error: 'tripId is required' });

    const trip = await getTrip(tripId);
    if (!trip) return res.status(404).json({ error: 'Trip not found' });

    const events = await getTripEvents(tripId);

    const photos = (req.files || []).map((f) => ({
      data: f.buffer.toString('base64'),
      mimeType: f.mimetype,
    }));

    console.log(`[/summary] Generating summary for trip ${tripId}, ${events.length} events, ${photos.length} photos`);

    const summaryText = await generateSummary(events, trip.itinerary, photos);

    let summary;
    try {
      const jsonMatch = summaryText.match(/\{[\s\S]*\}/);
      summary = jsonMatch ? JSON.parse(jsonMatch[0]) : { narrative: summaryText };
    } catch {
      summary = { narrative: summaryText };
    }

    res.json({ tripId, ...summary });
  } catch (err) {
    console.error('[/summary] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
