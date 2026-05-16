const express = require('express');
const { generateTripCoverImage } = require('../services/openaiTripCover');

const router = express.Router();

/**
 * POST /trip-cover
 * Body JSON: { destination?, preferences?, itinerary? }
 * Returns: { mimeType, imageBase64 }
 */
router.post('/', async (req, res) => {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return res.status(400).json({ error: 'OPENAI_API_KEY is not configured on the server' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { destination, preferences, itinerary } = body;

    console.log('[trip-cover] Generating cover —', String(destination || '').slice(0, 80));

    const { b64, mimeType, modelUsed } = await generateTripCoverImage({
      destination,
      preferences,
      itinerary,
    });

    res.json({ mimeType, imageBase64: b64, modelUsed });
  } catch (err) {
    const openaiMsg = err?.error?.message || err?.message;
    console.error('[trip-cover] Error:', openaiMsg || err);
    res.status(500).json({ error: openaiMsg || err?.message || 'Image generation failed' });
  }
});

module.exports = router;
