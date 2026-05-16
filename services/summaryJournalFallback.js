/** @typedef {{ id?: string, timestamp?: *, type?: string, [key: string]: unknown }} TripEventRow */

/** @param {unknown} err */
function isGeminiExhaustedError(err) {
  if (!err) return false
  const msg = `${err.message || ''} ${err.cause?.message || ''}`
  const blob = `${msg} ${JSON.stringify(err.errorDetails || err.details || []).toLowerCase()}`.toLowerCase()
  if (/\b429\b/.test(blob)) return true
  if (/resource.?exhausted|quota|credits?\s+(are\s+)?depleted|prepayment\b|billing\b/.test(blob)) return true
  const st = err.status ?? err.code ?? err.statusCode ?? err.response?.status
  if (st === 429) return true
  return false
}

/** @param {Record<string, any> | null | undefined} itinerary */
function plannedStopLabels(itinerary) {
  const names = []
  const days = Array.isArray(itinerary?.days) ? itinerary.days : []
  for (const d of days) {
    const stops = Array.isArray(d?.stops) ? d.stops : Array.isArray(d?.activities) ? d.activities : []
    for (const s of stops) {
      if (!s || typeof s !== 'object') continue
      const n =
        typeof s.name === 'string'
          ? s.name
          : typeof s.title === 'string'
            ? s.title
            : s.place?.name != null && typeof s.place.name === 'string'
              ? s.place.name
              : null
      const t = n != null && String(n).trim() ? String(n).trim() : null
      if (t && !names.includes(t)) names.push(t)
      if (names.length >= 56) break
    }
    if (names.length >= 56) break
  }
  return names
}

/** @param {TripEventRow[]} events */
function countAiTouches(events) {
  if (!Array.isArray(events)) return 0
  let n = 0
  for (const e of events) {
    const label = `${e?.type || ''} ${e?.trigger || ''} ${e?.topic || ''}`.toLowerCase()
    if (/(adapt|adjust|weather|gap|voice|assistant|notification|monitor|reroute|atlas)/i.test(label)) n += 1
  }
  return n
}

/**
 * @param {TripEventRow[]} events
 */
function aiDecisionStubRows(events, max = 8) {
  if (!Array.isArray(events) || events.length === 0) return []
  const slice = events.slice(-max)
  /** @type {{ timestamp: string, trigger: string, decision: string }[]} */
  const out = []
  for (const e of slice) {
    if (!e || typeof e !== 'object') continue
    const ts =
      e.timestamp && typeof e.timestamp === 'object' && typeof e.timestamp.toDate === 'function'
        ? e.timestamp.toDate().toISOString()
        : typeof e.timestamp === 'string'
          ? e.timestamp
          : typeof e.isoTime === 'string'
            ? e.isoTime
            : '—'
    const trig = typeof e.type === 'string' && e.type.trim() ? e.type : 'trip_event'
    let dec = ''
    if (typeof e.summary === 'string') dec = e.summary
    else if (typeof e.message === 'string') dec = e.message
    else if (typeof e.decision === 'string') dec = e.decision
    else dec = trig
    dec = dec.length > 200 ? `${dec.slice(0, 197)}…` : dec
    out.push({ timestamp: ts, trigger: trig, decision: dec || 'logged in Travio.' })
    if (out.length >= max) break
  }
  return out
}

/**
 * Synthesizes the same JSON shape as the Gemini summary when the API quota is depleted.
 *
 * @param {{
 *   tripId: string,
 *   itinerary: Record<string, any>,
 *   photoCount: number,
 *   journalContext: Record<string, any> | null,
 *   eventLog: TripEventRow[],
 * }} opts
 */
function buildLocalTripJournal(opts) {
  const { itinerary = {}, photoCount = 0, journalContext = null, eventLog = [] } = opts
  const jc = journalContext && typeof journalContext === 'object' ? journalContext : {}

  const dest =
    typeof itinerary.destination === 'string' && itinerary.destination.trim()
      ? itinerary.destination.trim()
      : typeof jc.tripTitle === 'string' && jc.tripTitle.trim()
        ? jc.tripTitle.trim()
        : 'your destination'

  const duration =
    typeof itinerary.duration_days === 'number' && itinerary.duration_days > 0
      ? itinerary.duration_days
      : Array.isArray(itinerary.days)
        ? itinerary.days.length
        : 0

  const planned = plannedStopLabels(itinerary)

  /** @type {{ name?: string }[]} */
  const visited = Array.isArray(jc.placesVisited) ? jc.placesVisited : []
  const visitedNames = visited
    .map((v) => (v && typeof v.name === 'string' ? v.name.trim() : ''))
    .filter(Boolean)

  const uniqVisited = [...new Set(visitedNames)]
  const displayStops =
    uniqVisited.length > 0 ? uniqVisited.slice(0, 8) : planned.slice(0, 8)

  const opener = uniqVisited.length
    ? `${dest} unfolded stop by stop. You crossed off ${uniqVisited.length} planned moment${uniqVisited.length === 1 ? '' : 's'} — Atlas kept the thread warm while you focused on ${uniqVisited.length > 5 ? 'the highlights' : 'each beat'}.`
    : `${dest} was yours to roam. Across ${duration > 0 ? `${duration} day${duration === 1 ? '' : 's'}` : 'your dates'}, Travio stitched your plan together so you could move without second-guessing the map.`

  const middleStops =
    displayStops.length > 0
      ? displayStops.length <= 5
        ? `Along the arc: ${displayStops.join(', ')}.`
        : `Your route leaned on checkpoints like ${displayStops.slice(0, 4).join(', ')}, plus a few bends that only locals seem to clock.`
      : ''
  /** @type {{ role?: string, text?: string }[]} */
  const voice = Array.isArray(jc.voiceTranscript)
    ? jc.voiceTranscript
    : jc.voiceTranscript && typeof jc.voiceTranscript === 'object' && Array.isArray(jc.voiceTranscript.lines)
      ? jc.voiceTranscript.lines
      : []
  const travelerAsk = voice.find((row) => row && typeof row.text === 'string' && row.text.trim() && row.role !== 'atlas')

  /** @type {{ identify?: { name?: string } } | undefined}[] */
  const visionHl = Array.isArray(jc.visionHighlights) ? jc.visionHighlights : []
  let visionCue = ''
  const vcap = visionHl.find((h) => h && h.identify && typeof h.identify.name === 'string')
  if (vcap?.identify?.name) visionCue = `Through the lens you pinned ${vcap.identify.name} — Travio tucked that curiosity into your trail.`

  const voiceCue =
    travelerAsk?.text?.trim()
      ? `What you voiced on the road still rings: "${travelerAsk.text.trim().slice(0, 180)}${travelerAsk.text.trim().length > 180 ? '…' : ''}"`
      : ''

  const body2 = voiceCue ? `Between stops, Atlas heard you aloud. ${voiceCue}` : `When cues arrived — weather pings, tweaks, reminders — Travio surfaced them quietly so curiosity could stay louder than chores.`

  const body3 =
    visionCue ||
    `The photos you slid into this journal tighten the souvenir loop: snapshots now read like chapter markers rather than orphaned files.`

  const narrative = [
    `You wandered ${dest.replace(/\.$/, '')}${duration > 1 ? `. This ${duration}-day weave` : '. This sprint'} threaded planning with living room for surprise.`,
    opener,
    middleStops,
    body2,
    body3,
    `Whenever you reopened Atlas, we meant for it to feel like a desk lamp on the trip — steady, unobtrusive — not a narrator shouting over memory. Carry this recap as scaffolding; what really happened stays in motion and color only you witnessed.`,
  ]
    .filter(Boolean)
    .join('\n\n')

  /** @type {string[]} */
  const highlights = []
  for (const n of uniqVisited.slice(0, 3)) highlights.push(`${n}: checked off the plan.`)
  if (uniqVisited.length > 3) highlights.push(`…and ${uniqVisited.length - 3} more waypoint${uniqVisited.length - 3 === 1 ? '' : 's'} along the itinerary.`)
  if (planned.length === 0 && uniqVisited.length === 0 && duration > 0)
    highlights.push(`Day-lined route through ${duration} day${duration === 1 ? '' : 's'} — distilled from your saved Atlas plan.`)

  if (voiceCue) highlights.push('Voice Atlas left a conversational breadcrumb beside the pavement.')
  if (visionHl.length > 0) highlights.push(`${visionHl.length} vision captures folded into context for this recap.`)

  const fillerStops = [...planned]
  while (highlights.length < 3 && fillerStops.length) {
    const n = fillerStops.shift()
    if (n) highlights.push(`${n}: pencilled in before wheels turned.`)
  }
  while (highlights.length < 3)
    highlights.push('You kept Travio beside you instead of juggling loose tabs.')

  const est =
    typeof itinerary.estimated_total_cost_usd === 'number' && itinerary.estimated_total_cost_usd > 0
      ? Math.round(itinerary.estimated_total_cost_usd)
      : typeof jc.clientPreferences?.budgetUsd === 'number'
        ? Math.round(Number(jc.clientPreferences.budgetUsd))
        : 0

  const stats = {
    total_stops_visited:
      jc.completedStopCount != null ? Number(jc.completedStopCount) || uniqVisited.length || 0 : uniqVisited.length || 0,
    total_spent_usd: est,
    ai_interventions: Math.max(0, countAiTouches(eventLog)),
  }

  /** @type {{ photo_index: number, caption: string }[]} */
  const photo_captions = []
  for (let i = 0; i < Math.max(0, Math.min(photoCount, 20)); i += 1) {
    photo_captions.push({
      photo_index: i,
      caption: `Moment ${i + 1} from ${dest.length > 32 ? `${dest.slice(0, 30)}…` : dest} — saved with your Travio journal bundle.`,
    })
  }

  const ai_decision_log = aiDecisionStubRows(eventLog, 10)

  return {
    narrative,
    highlights,
    stats,
    photo_captions,
    ai_decision_log,
    generatedWithoutAi: true,
    generationNote:
      'Google Gemini quota depleted — Travio synthesized this recap from your itinerary, completions, uploads, voice, and Vision notes without AI.',
  }
}

module.exports = { isGeminiExhaustedError, buildLocalTripJournal }
