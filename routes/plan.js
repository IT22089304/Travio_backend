const express = require('express');
const router = express.Router();
const { generateItinerary } = require('../services/gemini');
const { generateItinerary: generateItineraryOpenAI } = require('../services/openaiPlan');
const { saveTrip, logEvent } = require('../services/firebase');

function resolvePlanProvider(body) {
  const raw = String(body?.provider ?? 'gemini').toLowerCase();
  return raw === 'openai' ? 'openai' : 'gemini';
}

/**
 * POST /plan
 * Body: { destination, startDate, endDate, durationDays, budget, groupSize, groupType,
 *         travelStyles[], travelStyle (legacy string), interests[], dietary,
 *         accessibility, transport, notes }
 * Returns: { tripId, itinerary }
 */
router.post('/', async (req, res) => {
  try {
    const rawBody = req.body || {};
    const provider = resolvePlanProvider(rawBody);
    const preferences = { ...rawBody };
    delete preferences.provider;

    if (!preferences.destination) {
      return res.status(400).json({ error: 'destination is required' });
    }
    if (!preferences.durationDays || preferences.durationDays < 1) {
      preferences.durationDays = 1;
    }
    if (!preferences.budget) {
      return res.status(400).json({ error: 'budget is required' });
    }

    console.log(`[/plan] Generating itinerary for: ${preferences.destination} (${provider})`);

    let itinerary;
    if (provider === 'openai') {
      if (!process.env.OPENAI_API_KEY) {
        return res.status(400).json({ error: 'OPENAI_API_KEY is not configured on the server' });
      }
      itinerary = await generateItineraryOpenAI(preferences);
    } else {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(400).json({ error: 'GEMINI_API_KEY is not configured on the server' });
      }
      itinerary = await generateItinerary(preferences);
    }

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
