const express = require('express');
const router = express.Router();
const multer = require('multer');
const { analyzeImage, analyzeImageSmart } = require('../services/gemini');
const { analyzeVisionOpenAI, analyzeVisionOpenAISmart } = require('../services/openaiVision');
const { logEvent } = require('../services/firebase');

function normalizeProvider(raw) {
  const v = typeof raw === 'string' ? raw.toLowerCase().trim() : '';
  return v === 'openai' ? 'openai' : 'gemini';
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
});

function handleVision(analysisType) {
  return async (req, res) => {
    try {
      let imageBase64, mimeType;

      if (req.file) {
        imageBase64 = req.file.buffer.toString('base64');
        mimeType = req.file.mimetype;
      } else if (req.body.image) {
        imageBase64 = req.body.image;
        mimeType = req.body.mimeType || 'image/jpeg';
      } else {
        return res.status(400).json({ error: 'No image provided. Send as multipart file or base64 in body.image' });
      }

      console.log(`[/vision/${analysisType}] Analyzing ${mimeType}, ${imageBase64.length} chars`);

      const provider = normalizeProvider(req.body?.provider ?? req.query?.provider);

      const result =
        provider === 'openai'
          ? await analyzeVisionOpenAI(imageBase64, mimeType, analysisType)
          : await analyzeImage(imageBase64, mimeType, analysisType);

      const tripId = req.body.tripId || req.query.tripId;
      if (tripId) {
        await logEvent(tripId, {
          type: `vision_${analysisType}`,
          data: {
            analysisType,
            result: analysisType === 'safety' ? { risk_level: result.risk_level } : { name: result.name },
          },
        }).catch(() => {});
      }

      res.json(result);
    } catch (err) {
      console.error(`[/vision/${analysisType}] Error:`, err.message);
      res.status(500).json({ error: err.message });
    }
  };
}

function handleVisionSmart() {
  return async (req, res) => {
    try {
      let imageBase64, mimeType;

      if (req.file) {
        imageBase64 = req.file.buffer.toString('base64');
        mimeType = req.file.mimetype;
      } else if (req.body.image) {
        imageBase64 = req.body.image;
        mimeType = req.body.mimeType || 'image/jpeg';
      } else {
        return res.status(400).json({ error: 'No image provided. Send as multipart file or base64 in body.image' });
      }

      console.log(`[/vision/smart] Analyzing ${mimeType}, ${imageBase64.length} chars`);

      const provider = normalizeProvider(req.body?.provider ?? req.query?.provider);

      const result =
        provider === 'openai'
          ? await analyzeVisionOpenAISmart(imageBase64, mimeType)
          : await analyzeImageSmart(imageBase64, mimeType);

      const tripId = req.body.tripId || req.query.tripId;
      if (tripId) {
        await logEvent(tripId, {
          type: 'vision_smart',
          data: {
            included_sections: result.included_sections,
          },
        }).catch(() => {});
      }

      res.json(result);
    } catch (err) {
      console.error('[/vision/smart] Error:', err.message);
      res.status(500).json({ error: err.message });
    }
  };
}

/**
 * POST /vision/identify
 * Multipart: file=<image>  OR  JSON: { image: base64, mimeType, tripId? }
 */
router.post('/identify', upload.single('file'), handleVision('identify'));

/**
 * POST /vision/safety
 * Multipart: file=<image/video>  OR  JSON: { image: base64, mimeType, tripId? }
 */
router.post('/safety', upload.single('file'), handleVision('safety'));

/**
 * POST /vision/environment
 * Multipart: file=<image>  OR  JSON: { image: base64, mimeType, tripId? }
 */
router.post('/environment', upload.single('file'), handleVision('environment'));

/**
 * POST /vision/smart — one-shot analysis; model picks identify / safety / environment sections
 */
router.post('/smart', upload.single('file'), handleVisionSmart());

module.exports = router;
