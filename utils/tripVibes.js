/** Slugs ↔ planner labels (keep in sync with PlanPage TRIP_VIBES). */
const TRIP_VIBE_LABELS = {
  balanced: 'Mix of everything (Balanced)',
  peaceful: 'Relaxed & Slow (Peaceful)',
  action: 'Adventure & Thrill (Action)',
  hidden_gems: 'Hidden Gems (Non-touristy)',
  aesthetic: 'Instagrammable (Aesthetic)',
  social: 'Food & Nightlife (Social)',
  learning: 'Museums & Culture (Learning)',
  nomad: 'Work-Friendly (Nomad)',
  sustainable: 'Eco-Friendly (Sustainable)',
}

const LEGACY_TRAVEL_STYLE = {
  balanced: 'balanced',
  budget: 'balanced',
  luxury: 'aesthetic',
  adventure: 'action',
  cultural: 'learning',
  'food-focused': 'social',
}

function normalizeVibeId(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  return LEGACY_TRAVEL_STYLE[s] || s
}

/**
 * Human-readable trip vibe line for LLM prompts. Accepts travelStyles[]
 * or legacy travelStyle string; tolerates comma/semicolon-separated strings.
 */
function formatTripVibesForPrompt(preferences) {
  const primary = preferences?.travelStyles ?? preferences?.travelStyle
  let ids = []
  if (Array.isArray(primary)) {
    ids = primary.map((x) => normalizeVibeId(x)).filter(Boolean)
  } else if (typeof primary === 'string' && primary.trim()) {
    ids = primary
      .split(/[,;]/)
      .map((p) => normalizeVibeId(p))
      .filter(Boolean)
  }
  if (!ids.length) ids = ['balanced']
  const labels = ids.map((id) => TRIP_VIBE_LABELS[id] || id)
  return labels.join('; ')
}

module.exports = { TRIP_VIBE_LABELS, formatTripVibesForPrompt }
