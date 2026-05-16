const WebSocket = require('ws');
const { ai } = require('../services/gemini');

const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-2.0-flash-live-001';

const SYSTEM_PROMPT = `
You are Atlas, an AI travel companion speaking directly to a traveler who is currently on a trip.
You can help with:
- Adapting their schedule ("I'm running late, what should I skip?")
- Identifying what they're looking at ("What is that building?")
- Safety questions ("Is this area safe at night?")
- Local tips and recommendations
- Translation help

Keep responses short and conversational — 1–3 sentences max unless asked for detail.
The traveler is on the move so be quick and direct.
If given trip context, reference their specific itinerary.
`.trim();

function setupLiveProxy(server) {
  const wss = new WebSocket.Server({ server, path: '/ws/live' });

  wss.on('connection', (clientWs) => {
    console.log('[Live] Client connected');
    let geminiSession = null;
    let tripContext = null;

    async function openGeminiSession() {
      const systemInstruction = tripContext
        ? `${SYSTEM_PROMPT}\n\nCurrent trip context:\n${JSON.stringify(tripContext, null, 2)}`
        : SYSTEM_PROMPT;

      geminiSession = await ai.live.connect({
        model: LIVE_MODEL,
        callbacks: {
          onopen() {
            console.log('[Live] Gemini session opened');
            clientWs.send(JSON.stringify({ type: 'session_ready' }));
          },

          onmessage(msg) {
            if (!msg.serverContent) return;

            const parts = msg.serverContent?.modelTurn?.parts || [];
            for (const part of parts) {
              if (part.inlineData?.data) {
                clientWs.send(
                  JSON.stringify({
                    type: 'audio',
                    data: part.inlineData.data,
                    mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                  })
                );
              }
              if (part.text) {
                clientWs.send(JSON.stringify({ type: 'text', text: part.text }));
              }
            }

            if (msg.serverContent?.turnComplete) {
              clientWs.send(JSON.stringify({ type: 'turn_complete' }));
            }
          },

          onerror(e) {
            console.error('[Live] Gemini error:', e.message || e);
            clientWs.send(JSON.stringify({ type: 'error', message: String(e.message || e) }));
          },

          onclose(e) {
            console.log('[Live] Gemini session closed', e?.code);
            clientWs.send(JSON.stringify({ type: 'session_closed' }));
          },
        },
        config: {
          responseModalities: ['AUDIO'],
          systemInstruction: { parts: [{ text: systemInstruction }] },
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } },
          },
        },
      });
    }

    clientWs.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      switch (msg.type) {
        case 'start': {
          tripContext = msg.context || null;
          try {
            await openGeminiSession();
          } catch (err) {
            console.error('[Live] Failed to open Gemini session:', err.message);
            clientWs.send(JSON.stringify({ type: 'error', message: 'Failed to connect to Gemini Live: ' + err.message }));
          }
          break;
        }

        case 'audio': {
          if (!geminiSession) {
            clientWs.send(JSON.stringify({ type: 'error', message: 'Session not started. Send { type: "start" } first.' }));
            return;
          }
          try {
            geminiSession.sendRealtimeInput({
              audio: {
                data: msg.data,
                mimeType: msg.mimeType || 'audio/pcm;rate=16000',
              },
            });
          } catch (err) {
            console.error('[Live] Send audio error:', err.message);
          }
          break;
        }

        case 'text': {
          if (!geminiSession) return;
          try {
            geminiSession.sendClientContent({
              turns: [{ role: 'user', parts: [{ text: msg.text }] }],
              turnComplete: true,
            });
          } catch (err) {
            console.error('[Live] Send text error:', err.message);
          }
          break;
        }

        case 'update_context': {
          tripContext = msg.context;
          clientWs.send(JSON.stringify({ type: 'context_updated' }));
          break;
        }

        case 'stop': {
          if (geminiSession) {
            try { geminiSession.close(); } catch {}
            geminiSession = null;
          }
          break;
        }
      }
    });

    clientWs.on('close', () => {
      console.log('[Live] Client disconnected');
      if (geminiSession) {
        try { geminiSession.close(); } catch {}
        geminiSession = null;
      }
    });

    clientWs.on('error', (err) => {
      console.error('[Live] Client WS error:', err.message);
    });
  });

  console.log('[Live] WebSocket proxy ready at ws://localhost:PORT/ws/live');
  return wss;
}

module.exports = { setupLiveProxy };
