const axios = require('axios');

const BASE = 'https://api.openweathermap.org/data/2.5';

async function getCurrentWeather(lat, lng) {
  const { data } = await axios.get(`${BASE}/weather`, {
    params: {
      lat,
      lon: lng,
      appid: process.env.OPENWEATHER_API_KEY,
      units: 'metric',
    },
  });

  return {
    temp_c: data.main.temp,
    feels_like_c: data.main.feels_like,
    humidity: data.main.humidity,
    description: data.weather[0].description,
    icon: data.weather[0].icon,
    wind_speed_ms: data.wind.speed,
    visibility_m: data.visibility,
    rain_1h_mm: data.rain?.['1h'] || 0,
  };
}

async function getForecast(lat, lng) {
  const { data } = await axios.get(`${BASE}/forecast`, {
    params: {
      lat,
      lon: lng,
      appid: process.env.OPENWEATHER_API_KEY,
      units: 'metric',
      cnt: 8, // next 24 hours in 3-hour slots
    },
  });

  return data.list.map((item) => ({
    time: item.dt_txt,
    temp_c: item.main.temp,
    description: item.weather[0].description,
    rain_probability: Math.round((item.pop || 0) * 100),
    rain_3h_mm: item.rain?.['3h'] || 0,
    wind_speed_ms: item.wind.speed,
  }));
}

function assessWeatherRisk(forecast) {
  const maxRainProb = Math.max(...forecast.map((f) => f.rain_probability));
  const maxRain = Math.max(...forecast.map((f) => f.rain_3h_mm));
  const maxWind = Math.max(...forecast.map((f) => f.wind_speed_ms));

  if (maxRainProb >= 80 || maxRain > 10 || maxWind > 15) {
    return { level: 'HIGH', reason: buildReason(maxRainProb, maxRain, maxWind) };
  }
  if (maxRainProb >= 50 || maxRain > 3 || maxWind > 10) {
    return { level: 'MODERATE', reason: buildReason(maxRainProb, maxRain, maxWind) };
  }
  return { level: 'LOW', reason: 'Weather looks good for the next 24 hours.' };
}

function buildReason(rainProb, rain, wind) {
  const parts = [];
  if (rainProb >= 50) parts.push(`${rainProb}% rain probability`);
  if (rain > 3) parts.push(`${rain.toFixed(1)}mm of rain expected`);
  if (wind > 10) parts.push(`wind speeds up to ${wind.toFixed(1)} m/s`);
  return parts.join(', ');
}

module.exports = { getCurrentWeather, getForecast, assessWeatherRisk };
