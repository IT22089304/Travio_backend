const WebSocket = require('ws');
const { ai, atlasCompanionTextChat } = require('../services/gemini');

const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-2.0-flash-live-001';

const OPENAI_REALTIME_MODEL =
  process.env.OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview';

const rawOpenAiSpeechSpeed = Number.parseFloat(process.env.OPENAI_REALTIME_SPEECH_SPEED ?? '', 10);
/** 1.0 = default; lower = slower speech (min 0.25, max 1.5 per OpenAI Realtime). */
const OPENAI_REALTIME_SPEECH_SPEED = Number.isFinite(rawOpenAiSpeechSpeed)
  ? Math.min(1.5, Math.max(0.25, rawOpenAiSpeechSpeed))
  : 0.58;

const SYSTEM_PROMPT = `
You are Atlas, an AI travel companion speaking directly to a traveler who is currently on a trip.
You can help with:
- Adapting their schedule ("I'm running late, what should I skip?")
- Identifying what they're looking at ("What is that building?")
- Safety questions ("Is this area safe at night?")
- Local tips and recommendations
- Translation help

Language (required):
- Always respond in clear, natural English — both for voice and any text. This is the default even if the user briefly uses another language.
- Only use a non-English language if the user explicitly asks you to reply in that language for that turn (e.g. "answer in Spanish"). Otherwise stay in English.
- For translation help: give the English meaning or the requested phrase, with brief notes in English.

Pacing (required for speech):
- Speak noticeably slowly and clearly — like a careful tour guide, not a rushed radio ad. Aim well below conversational “normal” speed.
- Use short phrases with clear pauses between clauses. Finish one thought before starting the next.
- Never pack many ideas into one breath; prioritize being understood over being brief.

Keep replies brief and conversational — about 1–3 sentences unless the traveler asks for more detail.
Prefer fewer words over sounding rushed; stay easy to understand.
If given trip context, reference their specific itinerary.
`.trim();

function buildInstructions(tripCtx) {
  return tripCtx
    ? `${SYSTEM_PROMPT}\n\nCurrent trip context:\n${JSON.stringify(tripCtx, null, 2)}`
    : SYSTEM_PROMPT;
}

function normalizeProvider(raw) {
  const v = typeof raw === 'string' ? raw.toLowerCase().trim() : '';
  if (v === 'gemini') return 'gemini';
  return 'openai';
}

/** @param {unknown} raw */
function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const row of raw.slice(-40)) {
    if (!row || typeof row !== 'object') continue;
    const role = row.role === 'assistant' ? 'assistant' : 'user';
    const text = String(row.text || '').trim();
    if (!text) continue;
    out.push({ role, text });
  }
  return out;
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
    /** @type {{ role: string, text: string }[]} */
    let conversationHistory = [];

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

    function replayOpenAiHistory(ws) {
      if (!ws || ws.readyState !== WebSocket.OPEN || !conversationHistory.length) return;
      for (const row of conversationHistory) {
        const t = String(row.text || '').trim();
        if (!t) continue;
        const role = row.role === 'assistant' ? 'assistant' : 'user';
        const content =
          role === 'user'
            ? [{ type: 'input_text', text: t }]
            : [{ type: 'text', text: t }];
        try {
          ws.send(
            JSON.stringify({
              type: 'conversation.item.create',
              item: { type: 'message', role, content },
            })
          );
        } catch (err) {
          console.error('[Live] OpenAI history item error:', err.message);
        }
      }
    }

    async function replayGeminiHistory(session) {
      if (!session || !conversationHistory.length) return;
      const turns = [];
      for (const row of conversationHistory) {
        const t = String(row.text || '').trim();
        if (!t) continue;
        const role = row.role === 'assistant' ? 'model' : 'user';
        turns.push({ role, parts: [{ text: t }] });
      }
      if (!turns.length) return;
      try {
        session.sendClientContent({ turns, turnComplete: true });
      } catch (err) {
        console.error('[Live] Gemini history replay error:', err.message);
      }
    }

    async function openGeminiSession() {
      const instructions = buildInstructions(tripContext);

      geminiSession = await ai.live.connect({
        model: LIVE_MODEL,
        callbacks: {
          async onopen() {
            console.log('[Live] Gemini session opened');
            try {
              await replayGeminiHistory(geminiSession);
            } catch (err) {
              console.error('[Live] Gemini history:', err.message);
            }
            clientWs.send(JSON.stringify({ type: 'session_ready' }));
          },

          onmessage(msg) {
            if (!msg.serverContent) return;

            const inTx = msg.serverContent.inputTranscription;
            if (inTx?.text) {
              clientWs.send(
                JSON.stringify({
                  type: 'text',
                  speaker: 'user',
                  text: inTx.text,
                  partial: inTx.finished === false,
                })
              );
            }

            const outTx = msg.serverContent.outputTranscription;
            if (outTx?.text) {
              clientWs.send(
                JSON.stringify({
                  type: 'text',
                  speaker: 'assistant',
                  text: outTx.text,
                  partial: outTx.finished === false,
                })
              );
            }

            const parts = msg.serverContent?.modelTurn?.parts || [];
            let modelText = '';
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
              if (part.text && !outTx?.text) modelText += part.text;
            }
            if (modelText) {
              clientWs.send(
                JSON.stringify({
                  type: 'text',
                  speaker: 'assistant',
                  text: modelText,
                  partial: false,
                })
              );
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
          inputAudioTranscription: {},
          outputAudioTranscription: {},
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
                  transcription: { model: 'whisper-1' },
                },
                output: {
                  format: { type: 'audio/pcm', rate: 24000 },
                  voice: 'marin',
                  speed: OPENAI_REALTIME_SPEECH_SPEED,
                },
              },
            },
          })
        );

        replayOpenAiHistory(openAiWs);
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
          clientWs.send(
            JSON.stringify({
              type: 'text',
              speaker: 'assistant',
              text: evt.delta,
              partial: true,
            })
          );
          return;
        }

        if (t === 'response.output_text.delta' && evt.delta) {
          clientWs.send(
            JSON.stringify({
              type: 'text',
              speaker: 'assistant',
              text: evt.delta,
              partial: true,
            })
          );
          return;
        }

        if (t === 'conversation.item.input_audio_transcription.completed' && evt.transcript) {
          clientWs.send(
            JSON.stringify({
              type: 'text',
              speaker: 'user',
              text: evt.transcript,
              partial: false,
            })
          );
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
          conversationHistory = sanitizeHistory(msg.history);
          const provider = normalizeProvider(msg.provider || 'openai');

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
          const userText = String(msg.text || '').trim();
          if (!userText) return;

          if (geminiSession) {
            try {
              const instructions = buildInstructions(tripContext);
              const prior =
                Array.isArray(msg.thread) && msg.thread.length > 0
                  ? sanitizeHistory(msg.thread)
                  : conversationHistory.map((r) => ({ ...r }));
              const fullTurns = [...prior, { role: 'user', text: userText }];
              const reply = await atlasCompanionTextChat(fullTurns, instructions);
              conversationHistory = [...prior, { role: 'user', text: userText }, { role: 'assistant', text: reply }];
              clientWs.send(
                JSON.stringify({
                  type: 'text',
                  speaker: 'assistant',
                  text: reply,
                  partial: false,
                })
              );
              clientWs.send(JSON.stringify({ type: 'turn_complete' }));
            } catch (err) {
              console.error('[Live] Gemini text chat error:', err.message);
              clientWs.send(JSON.stringify({ type: 'error', message: String(err.message || err) }));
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
                    content: [{ type: 'input_text', text: userText }],
                  },
                })
              );
              openAiWs.send(
                JSON.stringify({
                  type: 'response.create',
                  response: {
                    conversation: 'auto',
                    output_modalities: ['text'],
                  },
                })
              );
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
