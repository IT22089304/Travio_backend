/**
 * Builds one trip banner image by compositing Place / stop photos into a grid collage.
 * Falls back silently (returns null) if there aren't enough usable images — caller uses OpenAI.
 */

const axios = require('axios');
const sharp = require('sharp');

const TILE = 416;
/** Minimum distinct photo tiles needed for collage (collection of destinations → one sheet). */
const MIN_TILES = 2;

/**
 * Chronological flatten: ascending day, preserve intra-day stop order (mirrors frontend tripItinerary).
 */
function flattenStopsInOrder(itinerary) {
  if (!itinerary?.days?.length) return [];
  const sorted = [...itinerary.days].sort((a, b) => (Number(a.day) || 0) - (Number(b.day) || 0));
  /** @type {Array<{ stop: Record<string, any> }>} */
  const list = [];
  for (const d of sorted) {
    const stops = d.stops || [];
    stops.forEach((stop) => list.push({ stop }));
  }
  return list;
}

/** @returns {Promise<Buffer|null>} */
async function fetchGooglePhotoBuffer(photoRef) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key || !photoRef) return null;
  try {
    const { data, status } = await axios.get('https://maps.googleapis.com/maps/api/place/photo', {
      params: {
        maxwidth: 960,
        photo_reference: photoRef,
        key,
      },
      responseType: 'arraybuffer',
      validateStatus: () => true,
      timeout: 20000,
    });
    if (status >= 400 || !data || !(data.byteLength > 800)) return null;
    return Buffer.from(data);
  } catch {
    return null;
  }
}

/** @returns {Promise<string|null>} */
async function lookupPlacePhotoReference(stop, destinationLabel) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  const name = String(stop?.name || '').trim();
  if (!key || !name) return null;
  const tail = typeof destinationLabel === 'string' && destinationLabel.trim() ? ` ${destinationLabel.trim()}` : '';
  const input = `${name}${tail}`.slice(0, 200);
  /** @type {Record<string, string>} */
  const params = {
    input,
    inputtype: 'textquery',
    fields: 'photos,place_id',
    key,
  };
  const lat = Number(stop.lat);
  const lng = Number(stop.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng))
    params.locationbias = `circle:80000@${lat},${lng}`;

  try {
    const { data } = await axios.get('https://maps.googleapis.com/maps/api/place/findplacefromtext/json', {
      params,
      timeout: 15000,
    });
    if (data.status && data.status !== 'OK') return null;
    return data.candidates?.[0]?.photos?.[0]?.photo_reference || null;
  } catch {
    return null;
  }
}

/** @returns {Promise<Buffer|null>} */
async function fetchRemoteImage(url) {
  try {
    const { data, status } = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 15000,
      validateStatus: () => true,
      maxRedirects: 3,
    });
    if (status >= 400 || !data || data.byteLength < 500) return null;
    return Buffer.from(data);
  } catch {
    return null;
  }
}

/**
 * Normalize several image formats → RGB buffer safe for collage.
 * @returns {Promise<Buffer|null>}
 */
async function resizeTile(raw) {
  try {
    return await sharp(raw)
      .rotate()
      .resize(TILE, TILE, { fit: 'cover', position: 'entropy' })
      .jpeg({ quality: 86 })
      .toBuffer();
  } catch {
    return null;
  }
}

/**
 * @param {Record<string, any>|null|undefined} itinerary
 * @param {string} [destinationHint] — Main trip destination for Place text search bias
 * @returns {Promise<{ b64: string; mimeType: string; modelUsed: string } | null>}
 */
async function buildDestinationPhotoCollage(itinerary, destinationHint) {
  const dest =
    typeof destinationHint === 'string' && destinationHint.trim()
      ? destinationHint.trim()
      : String(itinerary?.destination || '').trim();

  const flat = flattenStopsInOrder(itinerary).slice(0, 24);

  /** @type {Buffer[]} */
  const tiles = [];
  const seenPhotoRefs = new Set();
  /** @type {Set<string>} */
  const seenImageUrls = new Set();

  // eslint-disable-next-line no-restricted-syntax
  for (const { stop } of flat) {
    if (!stop || tiles.length >= 9) break;
    /** @type {Buffer|null} */
    let raw = null;

    const gRef = typeof stop.photo_ref === 'string' ? stop.photo_ref : stop.photo_reference;
    if (typeof gRef === 'string' && gRef && !seenPhotoRefs.has(gRef)) {
      raw = await fetchGooglePhotoBuffer(gRef);
      if (raw) seenPhotoRefs.add(gRef);
    }

    if (
      !raw &&
      typeof stop.image_url === 'string' &&
      /^https?:\/\//i.test(stop.image_url)
    ) {
      const uk = stop.image_url.split('?')[0];
      if (!seenImageUrls.has(uk)) {
        raw = await fetchRemoteImage(stop.image_url);
        if (raw) seenImageUrls.add(uk);
      }
    }

    if (!raw) {
      const looked = await lookupPlacePhotoReference(stop, dest || itinerary?.destination);
      if (typeof looked === 'string' && looked && !seenPhotoRefs.has(looked)) {
        raw = await fetchGooglePhotoBuffer(looked);
        if (raw) seenPhotoRefs.add(looked);
      }
    }

    if (!raw) continue;
    const tile = await resizeTile(raw);
    if (!tile) continue;
    tiles.push(tile);
  }

  if (tiles.length < MIN_TILES) return null;

  const cols = tiles.length <= 4 ? 2 : 3;
  const rows = Math.ceil(tiles.length / cols);
  const width = cols * TILE;
  const height = rows * TILE;

  const composites = tiles.map((input, i) => ({
    input,
    left: (i % cols) * TILE,
    top: Math.floor(i / cols) * TILE,
  }));

  const base = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 254, g: 253, b: 251 },
    },
  });

  const out = await base
    .composite(composites)
    .jpeg({
      quality: 82,
      mozjpeg: true,
    })
    .toBuffer();

  console.log('[trip-cover] Built destination collage', { tiles: tiles.length, cols, rows, destPreview: dest.slice(0, 40) });

  return {
    b64: out.toString('base64'),
    mimeType: 'image/jpeg',
    modelUsed: 'destination-collage',
  };
}

module.exports = { buildDestinationPhotoCollage, flattenStopsInOrder };
