const express = require('express');
const router = express.Router();
const { adaptPlan } = require('../services/gemini');
const { adaptPlan: adaptPlanOpenAI } = require('../services/openaiPlan');
const { getTrip, updateTrip, logEvent } = require('../services/firebase');
const { getCurrentWeather, getForecast, assessWeatherRisk } = require('../services/weather');

function resolveAdaptProvider(body) {
  const raw = String(body?.provider ?? 'gemini').toLowerCase();
  return raw === 'openai' ? 'openai' : 'gemini';
}

/**
 * POST /adapt
 * Body: { tripId, lat, lng, currentTime, trigger, dayNumber }
 * Returns: { message, changes[], updated_days[], weatherRisk }
 */
router.post('/', async (req, res) => {
  try {
    const provider = resolveAdaptProvider(req.body);
    const { tripId, lat, lng, currentTime, trigger, dayNumber } = req.body;

    if (!tripId) return res.status(400).json({ error: 'tripId is required' });
    if (!lat || !lng) return res.status(400).json({ error: 'lat and lng are required' });

    const trip = await getTrip(tripId);
    if (!trip) return res.status(404).json({ error: 'Trip not found' });

    let weatherSummary = 'Weather data unavailable';
    let weatherRisk = { level: 'UNKNOWN' };

    if (process.env.OPENWEATHER_API_KEY) {
      try {
        const [current, forecast] = await Promise.all([
          getCurrentWeather(lat, lng),
          getForecast(lat, lng),
        ]);
        weatherRisk = assessWeatherRisk(forecast);
        weatherSummary = `${current.description}, ${current.temp_c.toFixed(1)}°C. ` +
          `Next 24h: ${weatherRisk.reason || 'stable conditions'}. Risk: ${weatherRisk.level}`;
      } catch (e) {
        console.warn('[/adapt] Weather fetch failed:', e.message);
      }
    }

    const itinerary = trip.itinerary;
    const currentDay = itinerary.days?.find((d) => d.day === dayNumber) || itinerary.days?.[0];
    const now = currentTime ? new Date(`1970-01-01T${currentTime}`) : new Date();

    const remainingStops = currentDay?.stops?.filter((stop) => {
      const stopTime = new Date(`1970-01-01T${stop.arrival_time}`);
      return stopTime >= now;
    }) || [];

    const context = {
      lat,
      lng,
      currentTime: currentTime || new Date().toTimeString().slice(0, 5),
      dayNumber: dayNumber || 1,
      totalDays: itinerary.duration_days,
      weatherSummary,
      trigger: trigger || `Weather risk is ${weatherRisk.level}. ${weatherRisk.reason || ''}`,
      remainingStops,
      itinerary,
    };

    let adaptation;
    if (provider === 'openai') {
      if (!process.env.OPENAI_API_KEY) {
        return res.status(400).json({ error: 'OPENAI_API_KEY is not configured on the server' });
      }
      adaptation = await adaptPlanOpenAI(context);
    } else {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(400).json({ error: 'GEMINI_API_KEY is not configured on the server' });
      }
      adaptation = await adaptPlan(context);
    }

    if (adaptation.updated_days?.length > 0) {
      const updatedDays = itinerary.days.map((day) => {
        const updated = adaptation.updated_days.find((d) => d.day === day.day);
        return updated || day;
      });
      await updateTrip(tripId, { itinerary: { ...itinerary, days: updatedDays } });
    }

    await logEvent(tripId, {
      type: 'plan_adapted',
      data: {
        trigger: trigger || 'manual',
        changes: adaptation.changes,
        weather_risk: weatherRisk.level,
      },
      location: { lat, lng },
    });

    res.json({ ...adaptation, weatherRisk });
  } catch (err) {
    console.error('[/adapt] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
