require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const http = require('http');

const { initFirebase } = require('./services/firebase');
const { setupLiveProxy } = require('./live/liveProxy');
const { startLoop: startTripMonitor } = require('./services/tripMonitor');

const planRoute = require('./routes/plan');
const adaptRoute = require('./routes/adapt');
const gapActivitiesRoute = require('./routes/gapActivities');
const placePhotoRoute = require('./routes/placePhoto');
const visionRoute = require('./routes/vision');
const summaryRoute = require('./routes/summary');
const tripCoverRoute = require('./routes/tripCover');
const liveRoute = require('./routes/live');
const weatherRoute = require('./routes/weather');

initFirebase();
startTripMonitor();

const app = express();
const server = http.createServer(app);

// CORS: never use Allow-Origin: * with credentialed requests (cookies / fetch credentials).
// Unset FRONTEND_URL → reflect the request Origin (handy for Vite on :5173, :4173, etc.).
// Set FRONTEND_URL to one origin or comma-separated list in production.
const _fe = String(process.env.FRONTEND_URL || '').trim();
const corsOptions = {
  credentials: true,
  origin:
    _fe && _fe !== '*'
      ? _fe.split(',').map((s) => s.trim()).filter(Boolean)
      : true,
};
app.use(cors(corsOptions));
app.use(morgan('dev'));
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    env: {
      gemini: !!process.env.GEMINI_API_KEY,
      openai: !!process.env.OPENAI_API_KEY,
      firebase: !!process.env.FIREBASE_PROJECT_ID,
      openweather: !!process.env.OPENWEATHER_API_KEY,
      maps: !!process.env.GOOGLE_MAPS_API_KEY,
    },
  });
});

app.use('/live', liveRoute);
app.use('/weather', weatherRoute);
app.use('/plan', planRoute);
app.use('/adapt', adaptRoute);
app.use('/gap-activities', gapActivitiesRoute);
app.use('/place-photo', placePhotoRoute);
app.use('/vision', visionRoute);
app.use('/summary', summaryRoute);
app.use('/trip-cover', tripCoverRoute);

app.use((err, req, res, _next) => {
  console.error('[Server] Unhandled error:', err.message);
  res.status(500).json({ error: err.message });
});

setupLiveProxy(server);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`\n🗺  Atlas backend running on http://localhost:${PORT}`);
  console.log(`   Health:  GET  http://localhost:${PORT}/health`);
  console.log(`   Plan:    POST http://localhost:${PORT}/plan`);
  console.log(`   Adapt:   POST http://localhost:${PORT}/adapt`);
  console.log(`   Gap:     POST http://localhost:${PORT}/gap-activities`);
  console.log(`   Photo:   GET  http://localhost:${PORT}/place-photo?ref=…`);
  console.log(`   Vision:  POST http://localhost:${PORT}/vision/smart`);
  console.log(`            POST http://localhost:${PORT}/vision/identify`);
  console.log(`            POST http://localhost:${PORT}/vision/safety`);
  console.log(`            POST http://localhost:${PORT}/vision/environment`);
  console.log(`   Summary: POST http://localhost:${PORT}/summary`);
  console.log(`   Cover:   POST http://localhost:${PORT}/trip-cover`);
  console.log(`   Voice:   WS   ws://localhost:${PORT}/ws/live`);
  console.log(`   Live:    POST http://localhost:${PORT}/live/ping`);
  console.log(`            GET  http://localhost:${PORT}/live/stream/:uid`);
  console.log(`   Weather: GET  http://localhost:${PORT}/weather/current?lat=&lon=\n`);
});
