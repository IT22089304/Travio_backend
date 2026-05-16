const axios = require('axios');

function describeWmoWeatherCode(code) {
  const c = Number(code);
  if (!Number.isFinite(c)) return 'Unknown';
  if (c === 0) return 'Clear sky';
  if (c === 1) return 'Mainly clear';
  if (c === 2) return 'Partly cloudy';
  if (c === 3) return 'Overcast';
  if (c === 45 || c === 48) return 'Fog';
  if (c >= 51 && c <= 57) return 'Drizzle';
  if ((c >= 61 && c <= 67) || c === 80 || c === 81 || c === 82) return 'Rain';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'Snow';
  if (c === 95) return 'Thunderstorm';
  if (c === 96 || c === 99) return 'Thunderstorm with hail';
  if (c === 56 || c === 57) return 'Freezing drizzle';
  if (c === 66 || c === 67) return 'Freezing rain';
  return `Weather code ${c}`;
}

function emojiForCode(code) {
  const c = Number(code);
  if (!Number.isFinite(c)) return '🌤';
  if (c === 0) return '☀️';
  if (c <= 3) return '⛅';
  if (c === 45 || c === 48) return '🌫️';
  if (c >= 51 && c <= 57) return '🌦️';
  if ((c >= 61 && c <= 67) || c === 80 || c === 81 || c === 82) return '🌧️';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return '🌨️';
  if (c >= 95) return '⛈️';
  return '🌤';
}

/**
 * @param {number} lat
 * @param {number} lon
 */
async function fetchOpenMeteoCurrent(lat, lon) {
  const { data, status } = await axios.get('https://api.open-meteo.com/v1/forecast', {
    params: {
      latitude: lat,
      longitude: lon,
      current:
        'temperature_2m,relative_humidity_2m,weather_code,apparent_temperature,wind_speed_10m',
      wind_speed_unit: 'ms',
    },
    timeout: 20_000,
  });

  if (status < 200 || status >= 300) {
    throw new Error(`Open-Meteo HTTP ${status}`);
  }

  const cur = data?.current;
  const units = data?.current_units;
  if (!cur || typeof cur.temperature_2m !== 'number') {
    throw new Error('Invalid weather response');
  }

  const code = cur.weather_code;

  return {
    description: describeWmoWeatherCode(code),
    emoji: emojiForCode(code),
    temperature_2m: cur.temperature_2m,
    humidity: cur.relative_humidity_2m,
    temperatureUnit: units?.temperature_2m ?? '°C',
    apparent_temperature:
      typeof cur.apparent_temperature === 'number' ? cur.apparent_temperature : undefined,
    apparentUnit: units?.apparent_temperature,
    wind_speed_10m: typeof cur.wind_speed_10m === 'number' ? cur.wind_speed_10m : undefined,
    windUnit: units?.wind_speed_10m,
  };
}

module.exports = { fetchOpenMeteoCurrent };
