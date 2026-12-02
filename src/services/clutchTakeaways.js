const takeawayFields = [
  'clutchProduction',
  'efficiencyAndDecisionMaking',
  'leverageAngle',
];
const takeawayModel = 'gpt-4o-mini';

function eventList(payload) {
  const events =
    payload.events ??
    payload.gameData?.events ??
    payload.gamePayload?.gameData?.events ??
    [];
  return Array.isArray(events) ? events : Object.values(events || {});
}

function timestampValue(event) {
  if (event.timestamp === undefined || event.timestamp === null) return null;
  const value = new Date(event.timestamp).getTime();
  return Number.isFinite(value) ? value : null;
}

function isOvertime(period) {
  if (typeof period === 'number') return period > 4;
  if (typeof period !== 'string') return false;
  const normalizedPeriod = period.trim().toUpperCase();
  return normalizedPeriod.startsWith('OT') ||
    (normalizedPeriod !== '' &&
      Number.isFinite(Number(normalizedPeriod)) &&
      Number(normalizedPeriod) > 4);
}

function pointsForAction(action) {
  switch (String(action || '').trim().toUpperCase()) {
    case '3PT_MADE':
      return 3;
    case '2PT_MADE':
      return 2;
    case 'FT_MADE':
      return 1;
    default:
      return 0;
  }
}

function isFieldGoalAttempt(action) {
  return /^(?:2PT|3PT)_(?:MADE|MISS|MISSED)$/.test(
    String(action || '').trim().toUpperCase(),
  );
}

function summarizeSlice(events) {
  let points = 0;
  let fgm = 0;
  let fga = 0;
  let turnovers = 0;
  let assists = 0;
  let steals = 0;

  for (const event of events) {
    const action = String(event.action || '').trim().toUpperCase();
    points += pointsForAction(action);
    if (action === '2PT_MADE' || action === '3PT_MADE') fgm += 1;
    if (isFieldGoalAttempt(action)) fga += 1;
    if (action === 'TURNOVER' || action === 'TOV') turnovers += 1;
    if (action === 'ASSIST') assists += 1;
    if (action === 'STEAL') steals += 1;
  }

  return {
    eventCount: events.length,
    points,
    fgm,
    fga,
    fgPct: fga === 0 ? null : Math.round((fgm / fga) * 1000) / 10,
    turnovers,
    assists,
    steals,
  };
}

function hasNumericGameState(event) {
  return typeof event.scoreMargin === 'number' ||
    typeof event.secondsRemainingInPeriod === 'number';
}

function isClutchEvent(event, timestampFallback, {
  clutchMarginThreshold,
  finalMinutesWindowSec,
}) {
  if (isOvertime(event.period)) return true;
  if (
    typeof event.scoreMargin === 'number' &&
    Math.abs(event.scoreMargin) <= clutchMarginThreshold
  ) {
    return true;
  }
  if (
    typeof event.secondsRemainingInPeriod === 'number' &&
    event.secondsRemainingInPeriod <= finalMinutesWindowSec
  ) {
    return true;
  }
  return !hasNumericGameState(event) && timestampFallback.has(event);
}

export function buildClutchTakeawaysInput(payload, targetPlayerId, options = {}) {
  const {
    clutchMarginThreshold = 5,
    finalMinutesWindowSec = 240,
  } = options;
  const playerEvents = eventList(payload)
    .filter((event) => event && typeof event === 'object' && !Array.isArray(event))
    .map((event, index) => ({ event, index, timestamp: timestampValue(event) }))
    .filter(({ event }) => (event.playerId || event.actorId) === targetPlayerId)
    .sort((left, right) => {
      if (left.timestamp === null) return right.timestamp === null
        ? left.index - right.index
        : 1;
      if (right.timestamp === null) return -1;
      return left.timestamp - right.timestamp || left.index - right.index;
    });

  const timestamps = playerEvents
    .map(({ timestamp }) => timestamp)
    .filter((timestamp) => timestamp !== null);
  const timestampFallback = new Set();
  if (playerEvents.length < 2) {
    playerEvents.forEach(({ event }) => timestampFallback.add(event));
  } else if (timestamps.length >= 2) {
    const first = Math.min(...timestamps);
    const last = Math.max(...timestamps);
    const finalWindowStart = last - (last - first) * 0.15;
    playerEvents.forEach(({ event, timestamp }) => {
      if (timestamp !== null && timestamp >= finalWindowStart) timestampFallback.add(event);
    });
  }

  const clutchEvents = [];
  const nonClutchEvents = [];
  for (const { event } of playerEvents) {
    (isClutchEvent(event, timestampFallback, {
      clutchMarginThreshold,
      finalMinutesWindowSec,
    }) ? clutchEvents : nonClutchEvents).push(event);
  }

  return {
    targetPlayerId,
    clutchSlice: summarizeSlice(clutchEvents),
    nonClutchSlice: summarizeSlice(nonClutchEvents),
    orderedClutchEvents: clutchEvents.map((event) => ({
      timestamp: event.timestamp ?? null,
      period: event.period ?? null,
      secondsRemainingInPeriod: event.secondsRemainingInPeriod ?? null,
      scoreMargin: event.scoreMargin ?? null,
      action: event.action ?? null,
      points: pointsForAction(event.action),
    })),
  };
}

function numericFacts(value, facts = new Set()) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    facts.add(value);
  } else if (Array.isArray(value)) {
    value.forEach((entry) => numericFacts(entry, facts));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach((entry) => numericFacts(entry, facts));
  }
  return facts;
}

function validateTakeaways(value, input) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('The takeaway model returned an invalid response object.');
  }
  const keys = Object.keys(value);
  if (
    keys.length !== takeawayFields.length ||
    takeawayFields.some((field) => !Object.hasOwn(value, field))
  ) {
    throw new Error('The takeaway model must return exactly three named takeaways.');
  }

  const allowedNumbers = numericFacts(input);
  for (const field of takeawayFields) {
    const takeaway = value[field];
    if (takeaway !== null && (typeof takeaway !== 'string' || !takeaway.trim())) {
      throw new Error(`The takeaway model returned an invalid ${field} value.`);
    }
    if (takeaway === null) continue;
    const numbers = takeaway.match(/-?\d+(?:\.\d+)?%?/g) || [];
    for (const number of numbers) {
      if (!allowedNumbers.has(Number(number.replace(/%$/, '')))) {
        throw new Error(`The ${field} takeaway contains a number not present in the input.`);
      }
    }
  }
  return Object.fromEntries(takeawayFields.map((field) => [field, value[field]]));
}

function responseSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: Object.fromEntries(
      takeawayFields.map((field) => [field, { type: ['string', 'null'] }]),
    ),
    required: takeawayFields,
  };
}

export async function generateClutchTakeaways(input, {
  apiKey = process.env.OPENAI_API_KEY,
  fetchImplementation = fetch,
  model = takeawayModel,
} = {}) {
  if (!apiKey) {
    throw new Error('Clutch takeaway generation is not configured on the server.');
  }

  const response = await fetchImplementation('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'clutch_takeaways',
          strict: true,
          schema: responseSchema(),
        },
      },
      messages: [
        {
          role: 'system',
          content: [
            'Write exactly three concise, evidence-based takeaways for NIL agent outreach or negotiation.',
            'Use clutchProduction for late-game/close-margin performance; efficiencyAndDecisionMaking for shooting efficiency, ball security, and supported momentum/play context; leverageAngle for verified NIL positioning or scouting evaluation.',
            'Use only facts, numbers, time windows, and actions present in the supplied JSON. Do not infer opponents, outcomes, causes, rankings, or performance claims. Never invent missing metrics; return null when a takeaway cannot be supported.',
            'Do not make an unsupported volume claim. Do not add a heading, introduction, or fields beyond the required JSON schema.',
          ].join(' '),
        },
        { role: 'user', content: JSON.stringify(input) },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`The takeaway model returned HTTP ${response.status}.`);
  }

  const result = await response.json();
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new Error('The takeaway model returned no structured content.');
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('The takeaway model returned malformed JSON.');
  }
  return validateTakeaways(parsed, input);
}

function gameDate(game) {
  const timestamp = game?.timestamps?.startedAt
    || game?.startedAt
    || game?.timestamps?.completedAt
    || game?.completedAt;
  if (!timestamp) return 'Date not provided';
  const parsed = new Date(timestamp);
  return Number.isNaN(parsed.getTime()) ? 'Date not provided' : parsed.toISOString().slice(0, 10);
}

export function buildAgentOutreachDraft({ player, game, takeaways }) {
  if (!player?.name) throw new Error('A player name is required to build the outreach draft.');
  const location = game?.location || 'game';
  const date = gameDate(game);
  const lines = [
    `Hi,`,
    '',
    `I wanted to share ${player.name}'s verified showing at ${location} on ${date}.`,
    '',
    `Clutch production: ${takeaways?.clutchProduction || 'Not available from the supplied game data.'}`,
    `Efficiency & decision-making: ${takeaways?.efficiencyAndDecisionMaking || 'Not available from the supplied game data.'}`,
    `NIL/scouting angle: ${takeaways?.leverageAngle || 'Not available from the supplied game data.'}`,
    '',
    "Would you be open to discussing how this performance could support the player's NIL positioning?",
  ];

  return {
    subject: `${player.name} | verified game takeaways`,
    textBody: lines.join('\n'),
    metadata: {
      mode: 'preview',
      status: 'draft',
      sent: false,
      playerId: player.id ?? null,
      location,
      date,
    },
  };
}
