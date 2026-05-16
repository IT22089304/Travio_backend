const express = require('express');
const router = express.Router();
const { generateItinerary } = require('../services/gemini');
const { saveTrip, logEvent } = require('../services/firebase');

/**
 * POST /plan
 * Body: { destination, startDate, endDate, durationDays, budget, groupSize, groupType,
 *         travelStyle, interests[], dietary, accessibility, transport, notes }
 * Returns: { tripId, itinerary }
 */
router.post('/', async (req, res) => {
  try {
    const preferences = req.body;

    if (!preferences.destination) {
      return res.status(400).json({ error: 'destination is required' });
    }
    if (!preferences.durationDays || preferences.durationDays < 1) {
      preferences.durationDays = 1;
    }
    if (!preferences.budget) {
      return res.status(400).json({ error: 'budget is required' });
    }

    console.log(`[/plan] Generating itinerary for: ${preferences.destination}`);

    const itinerary = await generateItinerary(preferences);

    const { id: tripId } = await saveTrip({
      preferences,
      itinerary,
      destination: preferences.destination,
      durationDays: preferences.durationDays,
    });

    await logEvent(tripId, {
      type: 'trip_created',
      data: { destination: preferences.destination, durationDays: preferences.durationDays },
    });

    res.json({ tripId, itinerary });
  } catch (err) {
    console.error('[/plan] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
