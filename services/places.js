const axios = require('axios');

const BASE = 'https://maps.googleapis.com/maps/api/place';

const GAP_TYPES = ['cafe', 'restaurant', 'tourist_attraction', 'park', 'museum', 'art_gallery', 'shopping_mall', 'bar'];

async function findNearbyPlaces(lat, lng, radiusMeters = 500, types = GAP_TYPES) {
  const results = [];

  for (const type of types.slice(0, 3)) {
    try {
      const { data } = await axios.get(`${BASE}/nearbysearch/json`, {
        params: {
          location: `${lat},${lng}`,
          radius: radiusMeters,
          type,
          opennow: true,
          key: process.env.GOOGLE_MAPS_API_KEY,
        },
      });

      if (data.results) {
        results.push(...data.results.slice(0, 3));
      }
    } catch (err) {
      console.error(`[Places] Error fetching ${type}:`, err.message);
    }
  }

  const seen = new Set();
  const unique = results.filter((p) => {
    if (seen.has(p.place_id)) return false;
    seen.add(p.place_id);
    return true;
  });

  return unique.map((p) => ({
    place_id: p.place_id,
    name: p.name,
    type: p.types?.[0] || 'place',
    rating: p.rating,
    price_level: p.price_level,
    address: p.vicinity,
    lat: p.geometry?.location?.lat,
    lng: p.geometry?.location?.lng,
    open_now: p.opening_hours?.open_now ?? true,
    distance_meters: haversineDistance(lat, lng, p.geometry?.location?.lat, p.geometry?.location?.lng),
    photo_reference: p.photos?.[0]?.photo_reference || null,
  }));
}

async function getPlaceDetails(placeId) {
  const { data } = await axios.get(`${BASE}/details/json`, {
    params: {
      place_id: placeId,
      fields: 'name,formatted_address,rating,opening_hours,website,formatted_phone_number',
      key: process.env.GOOGLE_MAPS_API_KEY,
    },
  });
  return data.result;
}

function haversineDistance(lat1, lng1, lat2, lng2) {
  if (!lat1 || !lat2) return 9999;
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

module.exports = { findNearbyPlaces, getPlaceDetails };
