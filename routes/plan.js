const express = require('express');
const router = express.Router();
const { generateItinerary, generateDualRouteOptions, generateEnrichedSchedule } = require('../services/gemini');
const {
  generateItinerary: generateItineraryOpenAI,
  generateDualRouteOptions: generateDualRouteOptionsOpenAI,
  generateEnrichedSchedule: generateEnrichedScheduleOpenAI,
} = require('../services/openaiPlan');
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

/**
 * POST /plan/route-options
 * Body: {
 *   provider?: 'gemini' | 'openai',
 *   preferences: object (budget, vibes, dietary, dates, durationDays …),
 *   startingPlace: string (required),
 *   places?: [{ id, name, lat?, lng?, … }],
 *   itineraryShell?: { destination, duration_days, days[{ day, date, theme }] },
 * }
 * Returns { routing_summary, option_a_title, option_b_title, option_a, option_b }
 */
router.post('/route-options', async (req, res) => {
  try {
    const rawBody = req.body || {}
    const provider = resolvePlanProvider(rawBody)
    const { startingPlace } = rawBody

    if (!startingPlace || !String(startingPlace).trim()) {
      return res.status(400).json({ error: 'startingPlace is required' })
    }

    const places = Array.isArray(rawBody.places) ? rawBody.places : []
    if (places.length < 1) {
      return res.status(400).json({ error: 'places must contain at least one stop' })
    }

    console.log(`[/plan/route-options] Dual routes (${places.length} places · ${provider})`)

    const preferences = typeof rawBody.preferences === 'object' && rawBody.preferences !== null ? { ...rawBody.preferences } : {}
    delete preferences.provider
    const itineraryShell =
      typeof rawBody.itineraryShell === 'object' && rawBody.itineraryShell !== null ? rawBody.itineraryShell : {}

    const routePayload = {
      preferences,
      startingPlace: String(startingPlace).trim(),
      places,
      itineraryShell,
    }

    let result
    if (provider === 'openai') {
      if (!process.env.OPENAI_API_KEY) {
        return res.status(400).json({ error: 'OPENAI_API_KEY is not configured on the server' })
      }
      result = await generateDualRouteOptionsOpenAI(routePayload)
    } else {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(400).json({ error: 'GEMINI_API_KEY is not configured on the server' })
      }
      result = await generateDualRouteOptions(routePayload)
    }

    res.json(result)
  } catch (err) {
    console.error('[/plan/route-options] Error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

/**
 * POST /plan/enrich-schedule
 * Body: { provider?, preferences, itinerary, startingPlace? }
 * Returns enriched itinerary matching standard schema (new meal/restaurant/tea lodging stops as real timeline rows).
 */
router.post('/enrich-schedule', async (req, res) => {
  try {
    const rawBody = req.body || {}
    const provider = resolvePlanProvider(rawBody)
    const preferences = typeof rawBody.preferences === 'object' && rawBody.preferences !== null ? { ...rawBody.preferences } : {}
    delete preferences.provider
    const itinerary = typeof rawBody.itinerary === 'object' && rawBody.itinerary !== null ? rawBody.itinerary : null
    if (!itinerary?.days?.length) {
      return res.status(400).json({ error: 'itinerary with days is required' })
    }

    const startingPlaceRaw = rawBody.startingPlace
    const startingPlace =
      typeof startingPlaceRaw === 'string' && startingPlaceRaw.trim() ? startingPlaceRaw.trim() : ''

    console.log(`[/plan/enrich-schedule] Meals + lodging enrichment (${provider})`)

    let result
    if (provider === 'openai') {
      if (!process.env.OPENAI_API_KEY) {
        return res.status(400).json({ error: 'OPENAI_API_KEY is not configured on the server' })
      }
      result = await generateEnrichedScheduleOpenAI({ preferences, itinerary, startingPlace })
    } else {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(400).json({ error: 'GEMINI_API_KEY is not configured on the server' })
      }
      result = await generateEnrichedSchedule({ preferences, itinerary, startingPlace })
    }

    res.json({ itinerary: result })
  } catch (err) {
    console.error('[/plan/enrich-schedule] Error:', err.message)
    res.status(500).json({ error: err.message })
  }
})

module.exports = router;
