const express = require('express');
const router = express.Router();
const { rankGapActivities } = require('../services/gemini');
const { findNearbyPlaces } = require('../services/places');
const { logEvent } = require('../services/firebase');

/**
 * POST /gap-activities
 * Body: { lat, lng, gapMinutes, userProfile, tripId? }
 * Returns: { gap_duration_minutes, suggestions[] }
 */
router.post('/', async (req, res) => {
  try {
    const { lat, lng, gapMinutes, userProfile, tripId } = req.body;

    if (!lat || !lng) return res.status(400).json({ error: 'lat and lng are required' });
    if (!gapMinutes || gapMinutes < 5) return res.status(400).json({ error: 'gapMinutes must be at least 5' });

    const radiusMeters = Math.min(gapMinutes * 80, 1000);

    let places = [];
    if (process.env.GOOGLE_MAPS_API_KEY) {
      places = await findNearbyPlaces(lat, lng, radiusMeters);
    }

    if (places.length === 0) {
      return res.json({
        gap_duration_minutes: gapMinutes,
        suggestions: [],
        note: 'No nearby places found. Try a wider radius.',
      });
    }

    const ranked = await rankGapActivities(places, userProfile || {}, gapMinutes);

    const byPlaceId = new Map(places.map((p) => [p.place_id, p]));
    const suggestions = (ranked.suggestions || []).map((s) => {
      let src = s.place_id ? byPlaceId.get(s.place_id) : null;
      if (!src && s.name) {
        const needle = String(s.name).trim().toLowerCase();
        src = places.find((p) => p.name?.trim().toLowerCase() === needle) || null;
      }
      const photo_ref = src?.photo_reference || null;
      return { ...s, photo_ref };
    });

    if (tripId) {
      await logEvent(tripId, {
        type: 'gap_activity_search',
        data: { gapMinutes, suggestionsCount: ranked.suggestions?.length || 0 },
        location: { lat, lng },
      }).catch(() => {});
    }

    res.json({ ...ranked, suggestions });
  } catch (err) {
    console.error('[/gap-activities] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
