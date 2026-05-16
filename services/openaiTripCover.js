const OpenAI = require('openai');
const { buildDestinationPhotoCollage } = require('./tripCoverCollage');

/** Requested via env first; gateway may not expose `dall-e-3`. */
const FALLBACK_MODELS = ['gpt-image-1-mini', 'gpt-image-1', 'gpt-image-1.5', 'gpt-image-2', 'dall-e-2'];

function client() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }
  return new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

/**
 * Compact highlights for the image prompt (destination + itinerary flavor).
 */
function buildHighlights(destination, preferences, itinerary) {
  const dest = String(destination || '').trim() || 'the destination';

  /** @type {string[]} */
  const bits = [];
  const styles =
    preferences && typeof preferences === 'object' && Array.isArray(preferences.travelStyles)
      ? preferences.travelStyles.filter(Boolean).map(String).slice(0, 6)
      : [];
  if (styles.length) bits.push(`Travel vibe: ${styles.join(', ')}.`);

  const days = itinerary && typeof itinerary === 'object' && Array.isArray(itinerary.days) ? itinerary.days : [];
  const stopNames = new Set();
  for (let i = 0; i < Math.min(days.length, 8); i += 1) {
    const d = days[i];
    const theme = typeof d?.theme === 'string' && d.theme.trim() ? d.theme.trim() : '';
    if (theme) {
      bits.push(`Day ${d.day}: ${theme.slice(0, 120)}`);
      continue;
    }
    const stops = Array.isArray(d?.stops) ? d.stops : [];
    for (const s of stops.slice(0, 2)) {
      const nm = typeof s?.name === 'string' && s.name.trim() ? s.name.trim() : '';
      if (nm && !stopNames.has(nm)) {
        stopNames.add(nm);
        bits.push(nm);
      }
      if (stopNames.size >= 10) break;
    }
  }

  const combined = `${dest}. ${bits.join(' ')}`.slice(0, 3200);
  return combined;
}

/**
 * Stop names only — used when prompting AI fallback for a postcard collage vibe.
 */
function collectStopLabelsForPrompt(itinerary, maxNames = 16) {
  if (!itinerary?.days?.length) return [];
  const sorted = [...itinerary.days].sort((a, b) => (Number(a.day) || 0) - (Number(b.day) || 0));
  /** @type {string[]} */
  const names = [];
  const seen = new Set();
  for (const d of sorted) {
    for (const s of d.stops || []) {
      const nm = typeof s?.name === 'string' && s.name.trim() ? s.name.trim() : '';
      if (!nm || seen.has(nm)) continue;
      seen.add(nm);
      names.push(nm);
      if (names.length >= maxNames) return names;
    }
  }
  return names;
}

/** @returns {boolean} */
function looksLikeUnsupportedModelError(message) {
  const m = String(message || '').toLowerCase();
  return (
    m.includes('does not exist') ||
    m.includes('unknown model') ||
    m.includes('model not found') ||
    m.includes('invalid model')
  );
}

/**
 * GPT Image docs: `{ model, prompt }` (+ n) is enough. Extra fields have caused 400s on some gateways.
 * DALL·E 2 typically needs explicit `size`.
 * @returns {Promise<{ b64: string, mimeType: string, modelUsed: string }>}
 */
async function generateOnce(openai, model, promptFull) {
  const m = String(model || '').trim();
  const isGpt = /^gpt-image/i.test(m);

  /** @type {Record<string, unknown>} */
  const params = {
    model: m,
    prompt: promptFull,
    n: 1,
    stream: false,
  };

  if (!isGpt && /^dall-e-2$/i.test(m)) {
    params.size = '1024x1024';
  }

  const resp = await openai.images.generate(/** @type {any} */ (params));

  const list = Array.isArray(resp.data) ? resp.data : [];
  const first = list[0];
  if (!first) throw new Error('OpenAI returned no image row');

  let b64 = first.b64_json;
  let mimeType = isGpt ? 'image/png' : 'image/png';

  if (!b64 && first.url) {
    const axios = require('axios');
    const bin = await axios.get(first.url, { responseType: 'arraybuffer', timeout: 60000 });
    b64 = Buffer.from(bin.data).toString('base64');
    mimeType = 'image/png';
  }

  if (!b64) throw new Error('OpenAI returned no image data');

  return { b64, mimeType, modelUsed: m };
}

function buildPromptMaxLength(model) {
  return /^gpt-image/i.test(model) ? 30800 : 3950;
}

/**
 * Ordered list of models to try (env first if set).
 * @returns {string[]}
 */
function resolutionOrder() {
  const configured = process.env.OPENAI_IMAGE_MODEL && String(process.env.OPENAI_IMAGE_MODEL).trim();
  /** @type {string[]} */
  const ordered = [];
  if (configured) ordered.push(configured);
  for (const m of FALLBACK_MODELS) {
    if (m && !ordered.includes(m)) ordered.push(m);
  }
  return ordered;
}

/**
 * @param {{ destination?: string, preferences?: object, itinerary?: object }} input
 * @returns {Promise<{ b64: string, mimeType: string, modelUsed: string }>}
 */
async function generateTripCoverImage(input) {
  const itinerary = input?.itinerary;
  const dest = String(input?.destination || '').trim() || String(itinerary?.destination || '').trim() || 'A memorable trip';

  try {
    const collage = await buildDestinationPhotoCollage(itinerary, dest || input?.destination);
    if (collage) return collage;
  } catch (e) {
    console.warn('[trip-cover] Destination collage unavailable:', /** @type {any} */ (e)?.message || e);
  }

  const highlights = buildHighlights(dest, input?.preferences, itinerary);
  const stopLabels = collectStopLabelsForPrompt(itinerary, 14);

  let collageCue = '';
  if (stopLabels.length > 0) {
    collageCue = `\nPoster-style photo collage/grid evoking exactly these stops (do not spell text): ${stopLabels.slice(0, 12).join(' · ')}.`;
  }

  const bodyTemplate = `
Premium travel editorial illustration capturing the mood of this trip (${highlights}).${collageCue}
Cinematic golden-hour atmosphere, evocative landscape or city silhouette, wanderlust emotion.
Sophisticated color story with deep teal and warm amber accents, soft paper-grain poster texture,
generous whitespace. NO text, NO letters, NO words, NO watermarks, NO logos — purely pictorial scene.
Inspired by boutique travel magazines, family-friendly tasteful imagery.
Unified composition that feels like a curated collection of iconic views from one journey.
`.trim();

  const openai = client();
  const models = resolutionOrder();
  /** @type {Error|null} */
  let lastErr = null;

  for (const model of models) {
    const maxLen = buildPromptMaxLength(model);
    const prompt = bodyTemplate.slice(0, maxLen);
    try {
      const result = await generateOnce(openai, model, prompt);
      if (models.length > 1)
        console.log(`[trip-cover] OK (${result.modelUsed}) — ${dest.slice(0, 60)}…`);
      return result;
    } catch (e) {
      const msg = e?.error?.message || e?.message || String(e);
      lastErr = e instanceof Error ? e : new Error(String(e));
      if (looksLikeUnsupportedModelError(msg)) {
        console.warn(`[trip-cover] Skip model '${model}': ${msg}`);
        continue;
      }
      throw lastErr;
    }
  }

  throw lastErr || new Error('No usable image models for this organization');
}

module.exports = { generateTripCoverImage };
