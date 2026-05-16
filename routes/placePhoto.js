const express = require('express');
const axios = require('axios');

const router = express.Router();

/**
 * Proxies Google Place Photos so the Maps API key is not embedded in frontend img URLs.
 * GET /place-photo?ref=<photo_reference>
 */
router.get('/', async (req, res) => {
  const ref = req.query.ref;
  if (!ref || !process.env.GOOGLE_MAPS_API_KEY) {
    return res.status(400).json({ error: 'Missing photo reference or maps key' });
  }

  try {
    const { data, headers, status } = await axios.get('https://maps.googleapis.com/maps/api/place/photo', {
      params: {
        maxwidth: 800,
        photo_reference: ref,
        key: process.env.GOOGLE_MAPS_API_KEY,
      },
      responseType: 'arraybuffer',
      validateStatus: () => true,
    });

    if (status >= 400) {
      return res.status(502).json({ error: 'Could not load place photo' });
    }

    const ct = headers['content-type'] || 'image/jpeg';
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(Buffer.from(data));
  } catch (err) {
    console.error('[/place-photo]', err.message);
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
