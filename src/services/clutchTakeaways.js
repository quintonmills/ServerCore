const takeawayFields = [
  'clutchProduction',
  'trackedPlayContext',
  'leverageAngle',
];
const takeawayModel = 'gpt-4o-mini';
const takeawayEventFields = new Set([
  'period',
  'quarter',
  'action',
  'timestamp',
  'points',
  'gameClockSeconds',
  'elapsedSecondsInPeriod',
  'elapsedSeconds',
  'timerSeconds',
  'secondsElapsed',
  'secondsRemainingInPeriod',
  'clockSecondsRemaining',
  'periodDurationSeconds',
  'quarterDurationSeconds',
  'periodLengthSeconds',
  'periodDurationMinutes',
  'quarterDurationMinutes',
  'periodLengthMinutes',
  'periodStartedAt',
  'periodStartTimestamp',
]);
const numberWordValues = new Map([
  ['zero', 0],
  ['one', 1],
  ['two', 2],
  ['three', 3],
  ['four', 4],
  ['five', 5],
  ['six', 6],
  ['seven', 7],
  ['eight', 8],
  ['nine', 9],
  ['ten', 10],
  ['eleven', 11],
  ['twelve', 12],
  ['thirteen', 13],
  ['fourteen', 14],
  ['fifteen', 15],
  ['sixteen', 16],
  ['seventeen', 17],
  ['eighteen', 18],
  ['nineteen', 19],
  ['twenty', 20],
  ['thirty', 30],
  ['forty', 40],
  ['fifty', 50],
  ['sixty', 60],
  ['seventy', 70],
  ['eighty', 80],
  ['ninety', 90],
]);

function eventList(payload) {
  const events =
    payload.events ??
    payload.gameData?.events ??
    payload.gamePayload?.gameData?.events ??
    [];
  return events instanceof Map
    ? [...events.values()]
    : Array.isArray(events) ? events : Object.values(events || {});
}

function timestampValue(event) {
  if (event.timestamp === undefined || event.timestamp === null) return null;
  const value = new Date(event.timestamp).getTime();
  return Number.isFinite(value) ? value : null;
}

function isOvertime(period) {
  if (typeof period === 'string' && period.trim().toUpperCase().startsWith('OT')) {
    return true;
  }
  const number = periodNumber(period);
  return number !== null && number > 4;
}

function pointsForAction(action) {
  switch (String(action || '').trim().toUpperCase()) {
    case 'PTS_3':
    case '3PT_MADE':
      return 3;
    case 'PTS_2':
    case '2PT_MADE':
      return 2;
    case 'PTS_1':
    case 'FT_MADE':
      return 1;
    default:
      return 0;
  }
}

function summarizeSlice(events) {
  let points = 0;
  let turnovers = 0;
  let assists = 0;
  let steals = 0;

  for (const event of events) {
    const action = String(event.action || '').trim().toUpperCase();
    points += pointsForAction(action);
    if (action === 'TURNOVER' || action === 'TOV' || action === 'TO') turnovers += 1;
    if (action === 'ASSIST' || action === 'AST') assists += 1;
    if (action === 'STEAL' || action === 'STL') steals += 1;
  }

  return {
    eventCount: events.length,
    points,
    turnovers,
    assists,
    steals,
  };
}

const remainingClockFields = ['secondsRemainingInPeriod', 'clockSecondsRemaining'];
const elapsedClockFields = [
  'elapsedSecondsInPeriod',
  'elapsedSeconds',
  'timerSeconds',
  'secondsElapsed',
  'gameClockSeconds',
];
const durationFields = [
  'periodDurationSeconds',
  'quarterDurationSeconds',
  'periodLengthSeconds',
];
const durationMinuteFields = [
  'periodDurationMinutes',
  'quarterDurationMinutes',
  'periodLengthMinutes',
];

function firstFiniteNumber(objects, fields) {
  for (const object of objects) {
    for (const field of fields) {
      if (Number.isFinite(object?.[field])) return object[field];
    }
  }
  return null;
}

function firstTimestamp(objects, fields) {
  for (const object of objects) {
    for (const field of fields) {
      const timestamp = object?.[field];
      if (timestamp === undefined || timestamp === null) continue;
      const value = new Date(timestamp).getTime();
      if (Number.isFinite(value)) return value;
    }
  }
  return null;
}

function periodValue(event) {
  return event.period ?? event.quarter ?? null;
}

function periodKey(period) {
  if (period === null) return 'unspecified';
  const number = periodNumber(period);
  return number === null ? String(period).trim().toUpperCase() : String(number);
}

function periodNumber(period) {
  if (typeof period === 'number' && Number.isFinite(period)) return period;
  if (typeof period !== 'string') return null;
  const normalizedPeriod = period.trim().toUpperCase();
  const overtime = normalizedPeriod.match(/^OT\s*(\d+)?/);
  if (overtime) return 4 + Number(overtime[1] || 1);
  const numberedPeriod = normalizedPeriod.match(/^(?:Q|QUARTER|PERIOD)?\s*(\d+)$/);
  return numberedPeriod ? Number(numberedPeriod[1]) : null;
}

function periodDuration(event, contextSources, observedDuration) {
  const eventDuration = firstFiniteNumber([event], durationFields);
  if (eventDuration !== null && eventDuration > 0) return eventDuration;
  const configuredDuration = firstFiniteNumber(contextSources, durationFields);
  if (configuredDuration !== null && configuredDuration > 0) return configuredDuration;

  const eventMinutes = firstFiniteNumber([event], durationMinuteFields);
  if (eventMinutes !== null && eventMinutes > 0) return eventMinutes * 60;
  const configuredMinutes = firstFiniteNumber(contextSources, durationMinuteFields);
  if (configuredMinutes !== null && configuredMinutes > 0) return configuredMinutes * 60;

  const period = periodValue(event);
  if (typeof period === 'string' && /^(?:Q|QUARTER)\s*\d+/i.test(period.trim())) {
    return 720;
  }
  return observedDuration > 0 ? observedDuration : null;
}

function timestampFallbackEvents(events) {
  const timestamps = events
    .map(({ timestamp }) => timestamp)
    .filter((timestamp) => timestamp !== null);
  const fallback = new Set();
  if (events.length < 2) {
    events.forEach(({ event }) => fallback.add(event));
  } else if (timestamps.length >= 2) {
    const first = Math.min(...timestamps);
    const last = Math.max(...timestamps);
    const finalWindowStart = last - (last - first) * 0.15;
    events.forEach(({ event, timestamp }) => {
      if (timestamp !== null && timestamp >= finalWindowStart) fallback.add(event);
    });
  }
  return fallback;
}

function makeTimingContext(payload) {
  const gamePayload = payload.gamePayload || payload;
  const sources = [gamePayload, payload].filter((source, index, list) =>
    source && list.indexOf(source) === index);
  const contextSources = sources.flatMap((source) => [
    source.timestamps,
    source.metadata,
    source,
  ]).filter(Boolean);
  const timestamps = sources.map((source) => source.timestamps).filter(Boolean);
  const metadata = sources.map((source) => source.metadata).filter(Boolean);
  const timerSources = [...timestamps, ...metadata, ...sources];
  return {
    contextSources,
    gameStartedAt: firstTimestamp(
      [...timestamps, ...metadata, ...sources],
      ['startedAt', 'gameStartedAt'],
    ),
    gameCompletedAt: firstTimestamp(
      [...timestamps, ...metadata, ...sources],
      ['completedAt', 'gameCompletedAt', 'endedAt'],
    ),
    periodStartedAt: firstTimestamp(
      [...timestamps, ...metadata],
      ['periodStartedAt', 'periodStartTimestamp'],
    ),
    timerUpdatedAt: firstTimestamp(
      [...timestamps, ...metadata],
      ['timerUpdatedAt', 'clockUpdatedAt', 'updatedAt'],
    ),
    globalPeriod: firstFiniteOrString(timerSources, ['period', 'quarter']),
    globalRemaining: firstFiniteNumber(timerSources, remainingClockFields),
    globalElapsed: firstFiniteNumber(timerSources, elapsedClockFields),
  };
}

function firstFiniteOrString(objects, fields) {
  for (const object of objects) {
    for (const field of fields) {
      const value = object?.[field];
      if ((typeof value === 'string' && value.trim()) ||
          (typeof value === 'number' && Number.isFinite(value))) {
        return value;
      }
    }
  }
  return null;
}

function inferEventClocks(entries, context) {
  const elapsedByPeriod = new Map();
  for (const entry of entries) {
    const elapsed = firstFiniteNumber([entry.event], elapsedClockFields);
    if (elapsed !== null && elapsed >= 0) {
      const key = periodKey(entry.period);
      elapsedByPeriod.set(key, Math.max(elapsedByPeriod.get(key) || 0, elapsed));
    }
  }

  const latestByPeriod = new Map();
  let latestOverall = null;
  for (const entry of entries) {
    const key = periodKey(entry.period);
    const latest = latestByPeriod.get(key);
    if (
      !latest ||
      (entry.timestamp !== null && (latest.timestamp === null || entry.timestamp > latest.timestamp)) ||
      (entry.timestamp === latest.timestamp && entry.index > latest.index)
    ) {
      latestByPeriod.set(key, entry);
    }
    if (
      !latestOverall ||
      (entry.timestamp !== null &&
        (latestOverall.timestamp === null || entry.timestamp > latestOverall.timestamp)) ||
      (entry.timestamp === latestOverall.timestamp && entry.index > latestOverall.index)
    ) {
      latestOverall = entry;
    }
  }

  const globalPeriodKey = context.globalPeriod === null
    ? periodKey(latestOverall?.period ?? null)
    : periodKey(context.globalPeriod);
  const globalTimerEntry = latestByPeriod.get(globalPeriodKey);
  const timerAnchor = context.timerUpdatedAt ??
    globalTimerEntry?.timestamp ??
    null;
  const globalElapsedEvents = new Map();
  const globalRemainingEvents = new Map();

  if (globalTimerEntry && timerAnchor !== null) {
    for (const entry of entries) {
      if (periodKey(entry.period) !== globalPeriodKey) continue;
      const secondsSinceEvent = entry.timestamp === null
        ? null
        : (timerAnchor - entry.timestamp) / 1000;
      if (context.globalElapsed !== null) {
        const elapsed = secondsSinceEvent === null
          ? entry === globalTimerEntry ? context.globalElapsed : null
          : context.globalElapsed - secondsSinceEvent;
        if (elapsed !== null && elapsed >= 0) globalElapsedEvents.set(entry, elapsed);
      } else if (context.globalRemaining !== null) {
        const remaining = secondsSinceEvent === null
          ? entry === globalTimerEntry ? context.globalRemaining : null
          : context.globalRemaining + secondsSinceEvent;
        if (remaining !== null) globalRemainingEvents.set(entry, Math.max(0, remaining));
      }
    }
  }

  for (const entry of entries) {
    const elapsed = firstFiniteNumber([entry.event], elapsedClockFields)
      ?? globalElapsedEvents.get(entry);
    if (elapsed !== null && elapsed !== undefined && elapsed >= 0) {
      const key = periodKey(entry.period);
      elapsedByPeriod.set(key, Math.max(elapsedByPeriod.get(key) || 0, elapsed));
    }
  }

  const periodMaxNumbers = entries.reduce((max, entry) => {
    const number = periodNumber(entry.period);
    return number === null ? max : Math.max(max, number);
  }, 0);

  return entries.map((entry) => {
    const directClock = firstFiniteNumber([entry.event], remainingClockFields);
    if (directClock !== null) return { ...entry, inferredSecondsRemainingInPeriod: directClock };
    const globalClock = globalRemainingEvents.get(entry);
    if (globalClock !== undefined) return { ...entry, inferredSecondsRemainingInPeriod: globalClock };

    const eventElapsed = firstFiniteNumber([entry.event], elapsedClockFields);
    const elapsed = eventElapsed !== null
      ? eventElapsed
      : globalElapsedEvents.get(entry) ?? null;
    const duration = periodDuration(
      entry.event,
      context.contextSources,
      elapsedByPeriod.get(periodKey(entry.period)) || 0,
    );
    if (elapsed !== null && duration !== null) {
      return {
        ...entry,
        inferredSecondsRemainingInPeriod: Math.max(0, duration - elapsed),
      };
    }

    const periodStart = firstTimestamp(
      [entry.event, ...context.contextSources],
      ['periodStartedAt', 'periodStartTimestamp'],
    ) ?? context.periodStartedAt;
    let elapsedFromAnchor = null;
    if (entry.timestamp !== null && periodStart !== null && entry.timestamp >= periodStart) {
      elapsedFromAnchor = (entry.timestamp - periodStart) / 1000;
    } else if (
      entry.timestamp !== null &&
      context.gameStartedAt !== null &&
      duration !== null
    ) {
      const number = periodNumber(entry.period);
      const totalElapsed = (entry.timestamp - context.gameStartedAt) / 1000;
      if (number !== null && totalElapsed >= 0) {
        elapsedFromAnchor = totalElapsed - Math.max(0, number - 1) * duration;
      }
    }
    if (elapsedFromAnchor !== null && duration !== null && elapsedFromAnchor >= 0) {
      return {
        ...entry,
        inferredSecondsRemainingInPeriod: Math.max(0, duration - elapsedFromAnchor),
      };
    }

    if (
      entry.timestamp !== null &&
      context.gameCompletedAt !== null &&
      periodNumber(entry.period) === periodMaxNumbers
    ) {
      return {
        ...entry,
        inferredSecondsRemainingInPeriod: Math.max(
          0,
          (context.gameCompletedAt - entry.timestamp) / 1000,
        ),
      };
    }
    return { ...entry, inferredSecondsRemainingInPeriod: null };
  });
}

function clutchReasons(entry, timestampFallback, { finalMinutesWindowSec }) {
  const reasons = [];
  if (isOvertime(entry.period)) reasons.push('OVERTIME');
  if (
    entry.inferredSecondsRemainingInPeriod !== null &&
    entry.inferredSecondsRemainingInPeriod <= finalMinutesWindowSec
  ) {
    reasons.push('LATE_CLOCK');
  }
  if (
    reasons.length === 0 &&
    entry.inferredSecondsRemainingInPeriod === null &&
    timestampFallback.has(entry.event)
  ) {
    reasons.push('LATE_WINDOW_FALLBACK');
  }
  return reasons;
}

export function buildClutchTakeawaysInput(payload, targetPlayerId, options = {}) {
  const {
    finalMinutesWindowSec = 240,
  } = options;
  const resolvedPlayerId = targetPlayerId || payload.playerId;
  const allEvents = eventList(payload)
    .filter((event) => event && typeof event === 'object' && !Array.isArray(event))
    .map((event, index) => ({
      event,
      index,
      timestamp: timestampValue(event),
      period: periodValue(event),
    }))
    .sort((left, right) => {
      if (left.timestamp === null) return right.timestamp === null
        ? left.index - right.index
        : 1;
      if (right.timestamp === null) return -1;
      return left.timestamp - right.timestamp || left.index - right.index;
    });
  const timingContext = makeTimingContext(payload);
  const timedEvents = inferEventClocks(allEvents, timingContext);
  const playerEvents = timedEvents
    .filter(({ event }) => {
      const eventPlayerId = event.playerId || event.actorId;
      return eventPlayerId === undefined || eventPlayerId === null
        ? !Array.isArray(payload.players)
        : eventPlayerId === resolvedPlayerId;
    });
  const timestampFallback = timestampFallbackEvents(playerEvents);
  const processedEvents = playerEvents.map((entry) => {
    const reasons = clutchReasons(entry, timestampFallback, {
      finalMinutesWindowSec,
    });
    const explicitClock = firstFiniteNumber([entry.event], remainingClockFields);
    const eventFacts = Object.fromEntries(
      Object.entries(entry.event).filter(([field]) => takeawayEventFields.has(field)),
    );
    return {
      ...eventFacts,
      period: periodValue(entry.event),
      points: pointsForAction(entry.event.action),
      ...(explicitClock !== null ? { secondsRemainingInPeriod: explicitClock } : {}),
      inferredSecondsRemainingInPeriod: entry.inferredSecondsRemainingInPeriod,
      isClutch: reasons.length > 0,
      clutchReasons: reasons,
    };
  });
  const clutchEvents = processedEvents.filter((event) => event.isClutch);
  const nonClutchEvents = processedEvents.filter((event) => !event.isClutch);

  return {
    targetPlayerId: resolvedPlayerId,
    clutchSlice: summarizeSlice(clutchEvents),
    nonClutchSlice: summarizeSlice(nonClutchEvents),
    processedEvents,
    orderedClutchEvents: clutchEvents.map((event) => ({
      timestamp: event.timestamp ?? null,
      period: event.period ?? null,
      secondsRemainingInPeriod: event.secondsRemainingInPeriod ?? null,
      inferredSecondsRemainingInPeriod: event.inferredSecondsRemainingInPeriod,
      action: event.action ?? null,
      points: event.points,
      isClutch: event.isClutch,
      clutchReasons: event.clutchReasons,
    })),
  };
}

function supportedNumbers(input) {
  const numbers = new Set();
  const visit = (value, key = '') => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      numbers.add(String(value));
      return;
    }
    if (typeof value === 'string') {
      if (key === 'action' || key === 'period') {
        for (const match of value.matchAll(/\d+(?:\.\d+)?/g)) numbers.add(match[0]);
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [field, item] of Object.entries(value)) {
      if ([
        'timestamp',
        'timestamps',
        'startedAt',
        'completedAt',
        'gameStartedAt',
        'gameCompletedAt',
        'periodStartedAt',
        'periodStartTimestamp',
        'playerId',
        'targetPlayerId',
        'id',
      ].includes(field)) continue;
      visit(item, field);
    }
  };
  visit(input.player?.stats || input.player);
  visit(input.stats);
  visit(input.clutchSlice);
  visit(input.nonClutchSlice);
  visit(input.processedEvents);
  visit(input.orderedClutchEvents);
  return numbers;
}

function validateTakeawayGrounding(takeaways, input) {
  const text = Object.values(takeaways).filter((value) => typeof value === 'string').join(' ');
  if (/%|\bpercent(?:age)?\b|\bper cent\b/i.test(text)) {
    throw new Error('The takeaway model returned an unsupported percentage claim.');
  }
  if (/\b(?:score|margin|win|wins|winning|winner|winners|won|lose|loses|losing|lost|loss|losses|victory|victories|defeat|defeated|beat|beats|tie|ties|tied|draw|final score|game result)\b/i.test(text)) {
    throw new Error('The takeaway model returned an unsupported game-outcome claim.');
  }

  const allowedNumbers = supportedNumbers(input);
  const unsupportedNumber = text.match(/(?<![A-Za-z])\d+(?:\.\d+)?/g)
    ?.find((number) => !allowedNumbers.has(String(Number(number))));
  if (unsupportedNumber) {
    throw new Error('The takeaway model returned a numerical claim not supported by the supplied stats or events.');
  }
  const unsupportedNumberWord = text.match(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b/gi)
    ?.find((word) => !allowedNumbers.has(String(numberWordValues.get(word.toLowerCase()))));
  if (unsupportedNumberWord) {
    throw new Error('The takeaway model returned a numerical claim not supported by the supplied stats or events.');
  }
  const statValues = input.stats || input.player?.stats || input.player || {};
  const supportedMetrics = {
    points: [statValues.PTS, statValues.pts, input.clutchSlice?.points, input.nonClutchSlice?.points],
    rebounds: [statValues.REB, statValues.reb],
    assists: [statValues.AST, statValues.ast, input.clutchSlice?.assists, input.nonClutchSlice?.assists],
    steals: [statValues.STL, statValues.stl, input.clutchSlice?.steals, input.nonClutchSlice?.steals],
    blocks: [statValues.BLK, statValues.blk],
    turnovers: [
      statValues.TOV,
      statValues.TO,
      statValues.to,
      input.clutchSlice?.turnovers,
      input.nonClutchSlice?.turnovers,
    ],
    events: [input.clutchSlice?.eventCount, input.nonClutchSlice?.eventCount],
  };
  const count = '(\\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)';
  const metricPatterns = [
    ['points', new RegExp(`\\b${count}\\s+(clutch\\s+)?points?\\b`, 'gi')],
    ['rebounds', new RegExp(`\\b${count}\\s+rebounds?\\b`, 'gi')],
    ['assists', new RegExp(`\\b${count}\\s+assists?\\b`, 'gi')],
    ['steals', new RegExp(`\\b${count}\\s+steals?\\b`, 'gi')],
    ['blocks', new RegExp(`\\b${count}\\s+blocks?\\b`, 'gi')],
    ['turnovers', new RegExp(`\\b${count}\\s+(?:turnovers?|tos)\\b`, 'gi')],
    ['events', new RegExp(`\\b${count}\\s+(?:clutch\\s+)?events?\\b`, 'gi')],
  ];
  for (const [metric, pattern] of metricPatterns) {
    for (const match of text.matchAll(pattern)) {
      const countValue = Number.isFinite(Number(match[1]))
        ? Number(match[1])
        : numberWordValues.get(match[1].toLowerCase());
      const metricEvidence = metric === 'points' && match[2]
        ? [input.clutchSlice?.points]
        : supportedMetrics[metric];
      if (!metricEvidence.includes(countValue)) {
        throw new Error(`The takeaway model returned a numerical ${metric} claim not supported by the supplied stats or events.`);
      }
    }
  }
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

  const normalizedTakeaways = {};
  for (const field of takeawayFields) {
    let takeaway = value[field];
    if (
      typeof takeaway === 'string' &&
      (!takeaway.trim() || /^null$/i.test(takeaway.trim()))
    ) {
      takeaway = null;
    }
    if (takeaway !== null && typeof takeaway !== 'string') {
      throw new Error(`The takeaway model returned an invalid ${field} value.`);
    }
    normalizedTakeaways[field] = takeaway === null ? null : takeaway.trim();
  }
  validateTakeawayGrounding(normalizedTakeaways, input);
  return normalizedTakeaways;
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
  if (input.clutchSlice?.eventCount === 0) {
    const nonClutchSlice = input.nonClutchSlice || {};
    const trackedFacts = [
      Number.isFinite(nonClutchSlice.eventCount) && nonClutchSlice.eventCount > 0
        ? `${nonClutchSlice.eventCount} logged event${nonClutchSlice.eventCount === 1 ? '' : 's'}`
        : null,
      Number.isFinite(nonClutchSlice.points) && nonClutchSlice.points > 0
        ? `${nonClutchSlice.points} point${nonClutchSlice.points === 1 ? '' : 's'}`
        : null,
      ...['turnovers', 'assists', 'steals'].flatMap((stat) => {
        const count = nonClutchSlice[stat];
        if (!Number.isFinite(count) || count === 0) return [];
        return [`${count} ${stat.slice(0, -1)}${count === 1 ? '' : 's'}`];
      }),
    ].filter(Boolean);
    return {
      clutchProduction: 'No clutch-window events were logged.',
      trackedPlayContext: trackedFacts.length > 0
        ? `Outside the clutch window: ${trackedFacts.join(', ')}.`
        : 'No player events were logged.',
      leverageAngle: trackedFacts.length > 0
        ? 'These recorded actions provide a factual basis for scouting review.'
        : 'Not enough recorded game data for a scouting angle.',
    };
  }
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
            'Write exactly three short NIL outreach/scouting takeaways using the supplied player stats and event data.',
            'Use clutchProduction for logged production in late-clock, overtime, or timestamp-fallback events. Use trackedPlayContext for logged action counts and their period, timestamp, or clock context. Use leverageAngle for a brief scouting or NIL angle based on those logged facts.',
            'Do not discuss untracked shooting statistics, shot quality, decision-making, percentages, score margins, winners, losses, or game outcomes. Do not invent actions, counts, numerical claims, or player details. Return JSON null when the supplied data does not support a takeaway.',
            'Keep the language direct and avoid unnecessary qualifications. Do not add a heading, introduction, or fields beyond the required JSON schema.',
            'Do not add a heading, introduction, or fields beyond the required JSON schema.',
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

function formatTakeaway(value, fallback) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    /^null$/i.test(value.trim())
  ) {
    return fallback;
  }
  return value.trim();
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
    `Clutch production: ${formatTakeaway(
      takeaways?.clutchProduction,
      'No clutch-window events logged.',
    )}`,
    `Tracked play context: ${formatTakeaway(
      takeaways?.trackedPlayContext,
      'Not enough verified data for this angle.',
    )}`,
    `NIL/scouting angle: ${formatTakeaway(
      takeaways?.leverageAngle,
      'Not enough verified data for this angle.',
    )}`,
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