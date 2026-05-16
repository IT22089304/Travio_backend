const admin = require('firebase-admin');

let db;

function initFirebase() {
  if (admin.apps.length > 0) return;

  const privateKey = process.env.FIREBASE_PRIVATE_KEY
    ? process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
    : undefined;

  if (!process.env.FIREBASE_PROJECT_ID || !privateKey || !process.env.FIREBASE_CLIENT_EMAIL) {
    console.warn('[Firebase] Missing credentials — Firestore disabled. Set FIREBASE_* env vars to enable.');
    return;
  }

  const looksPlaceholder =
    /\byour_/i.test(process.env.FIREBASE_PROJECT_ID || '') ||
    /\byour_/i.test(process.env.FIREBASE_CLIENT_EMAIL || '') ||
    /\bYOUR_KEY_HERE\b/.test(privateKey || '');
  if (looksPlaceholder) {
    console.warn('[Firebase] Placeholder credentials detected — Firestore disabled. Replace FIREBASE_* in .env with real keys.');
    return;
  }

  try {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        privateKey,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      }),
    });

    db = admin.firestore();
    console.log('[Firebase] Firestore connected');
  } catch (err) {
    console.warn('[Firebase] Failed to initialize — Firestore disabled:', err.message);
  }
}

function getDb() {
  return db;
}

function isFirestoreReady() {
  return !!db;
}

async function saveTrip(tripData) {
  if (!db) return { id: 'offline-' + Date.now() };
  const ref = await db.collection('trips').add({
    ...tripData,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    status: 'planning',
  });
  return { id: ref.id };
}

async function getTrip(tripId) {
  if (!db) return null;
  const doc = await db.collection('trips').doc(tripId).get();
  if (!doc.exists) return null;
  return { id: doc.id, ...doc.data() };
}

async function updateTrip(tripId, updates) {
  if (!db) return;
  await db.collection('trips').doc(tripId).update({
    ...updates,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

async function logEvent(tripId, event) {
  if (!db) return { id: 'offline-' + Date.now() };
  const ref = await db
    .collection('trips')
    .doc(tripId)
    .collection('events')
    .add({
      ...event,
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
    });
  return { id: ref.id };
}

async function getTripEvents(tripId) {
  if (!db) return [];
  const snapshot = await db
    .collection('trips')
    .doc(tripId)
    .collection('events')
    .orderBy('timestamp', 'asc')
    .get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

module.exports = {
  initFirebase,
  getDb,
  isFirestoreReady,
  saveTrip,
  getTrip,
  updateTrip,
  logEvent,
  getTripEvents,
};
