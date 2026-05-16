const WebSocket = require('ws');
const { ai } = require('../services/gemini');

const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-2.0-flash-live-001';

const OPENAI_REALTIME_MODEL =
  process.env.OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview';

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

function buildInstructions(tripCtx) {
  return tripCtx
    ? `${SYSTEM_PROMPT}\n\nCurrent trip context:\n${JSON.stringify(tripCtx, null, 2)}`
    : SYSTEM_PROMPT;
}

function normalizeProvider(raw) {
  const v = typeof raw === 'string' ? raw.toLowerCase().trim() : '';
  return v === 'openai' ? 'openai' : 'gemini';
}

function setupLiveProxy(server) {
  const wss = new WebSocket.Server({ server, path: '/ws/live' });

  wss.on('connection', (clientWs) => {
    console.log('[Live] Client connected');
    /** @type {any} */
    let geminiSession = null;
    /** @type {import('ws') | null} */
    let openAiWs = null;
    let tripContext = null;

    function closeUpstream() {
      if (geminiSession) {
        try {
          geminiSession.close();
        } catch (_) {}
        geminiSession = null;
      }
      if (openAiWs) {
        try {
          openAiWs.close();
        } catch (_) {}
        openAiWs = null;
      }
    }

    async function openGeminiSession() {
      const instructions = buildInstructions(tripContext);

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
          systemInstruction: { parts: [{ text: instructions }] },
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } },
          },
        },
      });
    }

    function openOpenAiRealtimeSession() {
      if (!process.env.OPENAI_API_KEY) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            message: 'OPENAI_API_KEY is not set. Add it to enable OpenAI realtime voice.',
          })
        );
        return;
      }

      const instructions = buildInstructions(tripContext);

      const url = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(OPENAI_REALTIME_MODEL)}`;

      openAiWs = new WebSocket(url, {
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
      });

      openAiWs.on('open', () => {
        console.log('[Live] OpenAI Realtime websocket opened');

        /** Client sends 24 kHz PCM for OpenAI (API minimum). Output matches Gemini path at 24 kHz. */
        openAiWs.send(
          JSON.stringify({
            type: 'session.update',
            session: {
              type: 'realtime',
              instructions,
              output_modalities: ['audio'],
              audio: {
                input: {
                  format: { type: 'audio/pcm', rate: 24000 },
                  turn_detection: { type: 'semantic_vad' },
                },
                output: {
                  format: { type: 'audio/pcm', rate: 24000 },
                  voice: 'marin',
                },
              },
            },
          })
        );

        clientWs.send(JSON.stringify({ type: 'session_ready' }));
      });

      openAiWs.on('message', (buf) => {
        let evt;
        try {
          evt = JSON.parse(buf.toString());
        } catch {
          return;
        }

        const t = evt.type;
        if (t === 'error') {
          const msgErr = evt.error?.message || evt.message || JSON.stringify(evt);
          console.error('[Live] OpenAI Realtime error:', msgErr);
          clientWs.send(JSON.stringify({ type: 'error', message: String(msgErr) }));
          return;
        }

        if (t === 'response.output_audio.delta') {
          const b64 = evt.delta ?? evt.audio;
          if (b64)
            clientWs.send(
              JSON.stringify({
                type: 'audio',
                data: b64,
                mimeType: 'audio/pcm;rate=24000',
              })
            );
          return;
        }

        if (t === 'response.output_audio_transcript.delta' && evt.delta) {
          clientWs.send(JSON.stringify({ type: 'text', text: evt.delta }));
          return;
        }

        if (t === 'response.done' || t === 'response.completed') {
          clientWs.send(JSON.stringify({ type: 'turn_complete' }));
        }
      });

      openAiWs.on('error', (err) => {
        console.error('[Live] OpenAI WS error:', err.message);
        clientWs.send(JSON.stringify({ type: 'error', message: 'OpenAI connection error: ' + err.message }));
      });

      openAiWs.on('close', () => {
        console.log('[Live] OpenAI Realtime closed');
        clientWs.send(JSON.stringify({ type: 'session_closed' }));
        openAiWs = null;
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
          closeUpstream();
          tripContext = msg.context || null;
          const provider = normalizeProvider(msg.provider || 'gemini');

          try {
            if (provider === 'openai') {
              openOpenAiRealtimeSession();
            } else {
              await openGeminiSession();
            }
          } catch (err) {
            console.error('[Live] Failed to open voice upstream:', err.message);
            clientWs.send(
              JSON.stringify({
                type: 'error',
                message: `Voice failed (${provider}): ${err.message}`,
              })
            );
          }
          break;
        }

        case 'audio': {
          const up = geminiSession || openAiWs;
          if (!up) {
            clientWs.send(JSON.stringify({ type: 'error', message: 'Session not started. Send { type: "start" } first.' }));
            return;
          }
          if (geminiSession) {
            try {
              geminiSession.sendRealtimeInput({
                audio: {
                  data: msg.data,
                  mimeType: msg.mimeType || 'audio/pcm;rate=16000',
                },
              });
            } catch (err) {
              console.error('[Live] Gemini send audio error:', err.message);
            }
            return;
          }
          try {
            if (openAiWs?.readyState === WebSocket.OPEN)
              openAiWs.send(
                JSON.stringify({
                  type: 'input_audio_buffer.append',
                  audio: msg.data,
                })
              );
          } catch (err) {
            console.error('[Live] OpenAI send audio error:', err.message);
          }
          break;
        }

        case 'text': {
          if (!geminiSession && !openAiWs) return;
          if (geminiSession) {
            try {
              geminiSession.sendClientContent({
                turns: [{ role: 'user', parts: [{ text: msg.text }] }],
                turnComplete: true,
              });
            } catch (err) {
              console.error('[Live] Gemini send text error:', err.message);
            }
            return;
          }
          try {
            if (openAiWs?.readyState === WebSocket.OPEN) {
              openAiWs.send(
                JSON.stringify({
                  type: 'conversation.item.create',
                  item: {
                    type: 'message',
                    role: 'user',
                    content: [{ type: 'input_text', text: msg.text }],
                  },
                })
              );
              openAiWs.send(JSON.stringify({ type: 'response.create' }));
            }
          } catch (err) {
            console.error('[Live] OpenAI send text error:', err.message);
          }
          break;
        }

        case 'update_context': {
          tripContext = msg.context;
          clientWs.send(JSON.stringify({ type: 'context_updated' }));
          break;
        }

        case 'stop':
          closeUpstream();
          break;
      }
    });

    clientWs.on('close', () => {
      console.log('[Live] Client disconnected');
      closeUpstream();
    });

    clientWs.on('error', (err) => {
      console.error('[Live] Client WS error:', err.message);
    });
  });

  console.log('[Live] WebSocket proxy ready at ws://localhost:PORT/ws/live');
  return wss;
}

module.exports = { setupLiveProxy };
