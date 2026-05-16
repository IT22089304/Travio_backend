/**
 * Smoke-test OpenAI image generation (loads .env from backend root).
 * Run: npm run test-cover --prefix backend
 *   or: cd backend && node scripts/test-trip-cover.js
 */
require('dotenv').config();
const { generateTripCoverImage } = require('../services/openaiTripCover');

async function main() {
  if (!process.env.OPENAI_API_KEY) {
    console.error('Missing OPENAI_API_KEY in backend/.env');
    process.exit(1);
  }
  const payload = {
    destination: 'Kandy, Sri Lanka',
    preferences: { travelStyles: ['Nature', 'Tea country'] },
    itinerary: {
      destination: 'Kandy',
      days: [{ day: 1, theme: 'Temples and viewpoints', stops: [{ name: 'Temple of the Sacred Tooth Relic' }] }],
    },
  };
  console.log('Calling generateTripCoverImage…');
  const out = await generateTripCoverImage(payload);
  console.log('OK:', {
    modelUsed: out.modelUsed,
    mimeType: out.mimeType,
    b64chars: String(out.b64 || '').length,
  });
}

main().catch((e) => {
  console.error('FAILED:', e?.message || e);
  process.exit(1);
});
