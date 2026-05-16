/**
 * Weather proxy — browser calls same-origin API; server fetches Open-Meteo.
 * Avoids third-party CORS / tracking-protection blocks in the browser.
 */

const express = require('express');
const { fetchOpenMeteoCurrent } = require('../services/openMeteo');

const router = express.Router();

router.get('/current', async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon ?? req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ error: 'lat and lon (or lng) query parameters are required' });
  }

  try {
    const payload = await fetchOpenMeteoCurrent(lat, lon);
    res.json(payload);
  } catch (err) {
    console.error('[/weather/current]', err.message);
    res.status(502).json({ error: err.message || 'Weather upstream failed' });
  }
});

module.exports = router;
