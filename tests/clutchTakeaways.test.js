import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAgentOutreachDraft,
  buildClutchTakeawaysInput,
  generateClutchTakeaways,
} from '../src/services/clutchTakeaways.js';

test('slices one player using close margin, late clock, and overtime state', () => {
  const result = buildClutchTakeawaysInput({
    events: [
      { playerId: 'target', timestamp: '2026-01-01T10:00:00Z', period: 1, scoreMargin: 5, action: '3PT_MADE' },
      { playerId: 'target', timestamp: '2026-01-01T10:01:00Z', period: 4, secondsRemainingInPeriod: 240, action: '2PT_MADE' },
      { actorId: 'target', timestamp: '2026-01-01T10:02:00Z', period: 'OT1', scoreMargin: 8, action: 'FT_MADE' },
      { playerId: 'target', timestamp: '2026-01-01T10:03:00Z', period: 2, scoreMargin: 8, secondsRemainingInPeriod: 300, action: 'TURNOVER' },
      { playerId: 'other', timestamp: '2026-01-01T10:04:00Z', period: 4, scoreMargin: 0, action: 'STEAL' },
    ],
  }, 'target');

  assert.deepEqual(result.clutchSlice, {
    eventCount: 3,
    points: 6,
    turnovers: 0,
    assists: 0,
    steals: 0,
  });
  assert.equal(result.nonClutchSlice.eventCount, 1);
  assert.equal(result.nonClutchSlice.turnovers, 1);
  assert.deepEqual(result.orderedClutchEvents.map(({ period }) => period), [1, 4, 'OT1']);
  assert.deepEqual(result.orderedClutchEvents.map(({ clutchReasons }) => clutchReasons), [
    ['CLOSE_MARGIN'],
    ['LATE_CLOCK'],
    ['OVERTIME'],
  ]);
});

test('uses the final 15 percent of timestamps when game-state fields are absent', () => {
  const result = buildClutchTakeawaysInput({
    events: [
      { playerId: 'p', timestamp: '2026-01-01T10:00:00Z', action: '2PT_MADE' },
      { playerId: 'p', timestamp: '2026-01-01T10:10:00Z', action: 'ASSIST' },
      { playerId: 'p', timestamp: '2026-01-01T10:20:00Z', action: 'STEAL' },
      { playerId: 'p', timestamp: '2026-01-01T10:30:00Z', action: 'FT_MADE' },
    ],
  }, 'p');

  assert.equal(result.clutchSlice.eventCount, 1);
  assert.equal(result.clutchSlice.points, 1);
  assert.equal(result.nonClutchSlice.eventCount, 3);
  assert.deepEqual(result.orderedClutchEvents[0], {
    timestamp: '2026-01-01T10:30:00Z',
    period: null,
    secondsRemainingInPeriod: null,
    inferredSecondsRemainingInPeriod: null,
    scoreMargin: null,
    action: 'FT_MADE',
    points: 1,
    isClutch: true,
    clutchReasons: ['LATE_WINDOW_FALLBACK'],
  });
});

test('handles one event without adding untracked shooting metrics', () => {
  const result = buildClutchTakeawaysInput({
    events: [
      null,
      { actorId: 'p', timestamp: '2026-01-01T10:00:00Z', action: 'FT_MADE' },
    ],
  }, 'p');

  assert.equal(result.clutchSlice.eventCount, 1);
  assert.equal(result.clutchSlice.points, 1);
  assert.equal(Object.hasOwn(result.clutchSlice, 'fga'), false);
  assert.equal(Object.hasOwn(result.clutchSlice, 'fgPct'), false);
  assert.equal(result.processedEvents[0].inferredSecondsRemainingInPeriod, null);
  assert.equal(result.processedEvents[0].scoreMargin, undefined);
  assert.deepEqual(result.processedEvents[0].clutchReasons, ['LATE_WINDOW_FALLBACK']);
});

test('recognizes numeric overtime periods supplied as strings', () => {
  const result = buildClutchTakeawaysInput({
    events: [
      { playerId: 'p', timestamp: '2026-01-01T10:00:00Z', period: '5', action: 'STEAL' },
      {
        playerId: 'p',
        timestamp: '2026-01-01T10:01:00Z',
        period: '4',
        scoreMargin: 10,
        secondsRemainingInPeriod: 300,
        action: 'ASSIST',
      },
    ],
  }, 'p');

  assert.equal(result.clutchSlice.eventCount, 1);
  assert.equal(result.clutchSlice.steals, 1);
  assert.equal(result.nonClutchSlice.assists, 1);
});

test('summarizes only tracked event action counts, not untracked metrics', () => {
  const result = buildClutchTakeawaysInput({
    events: [
      { playerId: 'p', scoreMargin: 0, action: 'PTS_3' },
      { playerId: 'p', scoreMargin: 0, action: 'PTS_2' },
      { playerId: 'p', scoreMargin: 0, action: 'TO' },
      { playerId: 'p', scoreMargin: 0, action: 'AST' },
      { playerId: 'p', scoreMargin: 0, action: 'STL' },
    ],
  }, 'p');

  assert.deepEqual(result.clutchSlice, {
    eventCount: 5,
    points: 5,
    turnovers: 1,
    assists: 1,
    steals: 1,
  });
  assert.equal(Object.hasOwn(result.clutchSlice, 'fgm'), false);
  assert.equal(Object.hasOwn(result.clutchSlice, 'fga'), false);
  assert.equal(Object.hasOwn(result.clutchSlice, 'fgPct'), false);
});

test('interprets ScoreKings stat actions and elapsed game clock fields', () => {
  const result = buildClutchTakeawaysInput({
    events: [
      {
        playerId: 'p',
        timestamp: '2026-01-01T10:00:00Z',
        period: 'Q1',
        gameClockSeconds: 700,
        action: 'PTS_2',
      },
      {
        playerId: 'p',
        timestamp: '2026-01-01T10:00:01Z',
        period: 'Q1',
        scoreMargin: 0,
        action: 'PTS_3',
      },
      { playerId: 'p', scoreMargin: 0, action: 'AST' },
      { playerId: 'p', scoreMargin: 0, action: 'STL' },
      { playerId: 'p', scoreMargin: 0, action: 'TO' },
    ],
  }, 'p');

  assert.equal(result.clutchSlice.points, 5);
  assert.equal(result.clutchSlice.assists, 1);
  assert.equal(result.clutchSlice.steals, 1);
  assert.equal(result.clutchSlice.turnovers, 1);
  assert.equal(Object.hasOwn(result.clutchSlice, 'fgPct'), false);
  assert.equal(
    result.orderedClutchEvents.find(({ action }) => action === 'PTS_2')
      .inferredSecondsRemainingInPeriod,
    20,
  );
});

test('infers remaining clock from advancing elapsed seconds and period duration', () => {
  const result = buildClutchTakeawaysInput({
    metadata: { periodDurationSeconds: 720 },
    events: [
      { playerId: 'p', period: 4, elapsedSeconds: 300, action: '2PT_MADE' },
      { playerId: 'p', period: 4, elapsedSeconds: 500, action: 'ASSIST' },
      { playerId: 'p', period: 4, elapsedSeconds: 600, action: 'STEAL' },
    ],
  }, 'p');

  assert.deepEqual(
    result.processedEvents.map(({ inferredSecondsRemainingInPeriod }) =>
      inferredSecondsRemainingInPeriod),
    [420, 220, 120],
  );
  assert.deepEqual(
    result.orderedClutchEvents.map(({ clutchReasons }) => clutchReasons),
    [['LATE_CLOCK'], ['LATE_CLOCK']],
  );
  assert.equal(result.clutchSlice.eventCount, 2);
  assert.equal(result.nonClutchSlice.eventCount, 1);
});

test('uses maximum observed period elapsed time when no duration is supplied', () => {
  const result = buildClutchTakeawaysInput({
    events: [
      { playerId: 'p', period: 2, elapsedSeconds: 300, action: 'ASSIST' },
      { playerId: 'p', period: 2, elapsedSeconds: 590, action: 'STEAL' },
    ],
  }, 'p');

  assert.equal(result.processedEvents[0].inferredSecondsRemainingInPeriod, 290);
  assert.equal(result.processedEvents[1].inferredSecondsRemainingInPeriod, 0);
  assert.deepEqual(result.orderedClutchEvents[0].clutchReasons, ['LATE_CLOCK']);
});

test('normalizes event clock aliases and global timer metadata', () => {
  const direct = buildClutchTakeawaysInput({
    events: [
      { playerId: 'p', period: 'Q4', clockSecondsRemaining: 150, action: 'STEAL' },
    ],
  }, 'p');
  assert.equal(direct.orderedClutchEvents[0].secondsRemainingInPeriod, 150);
  assert.equal(direct.orderedClutchEvents[0].inferredSecondsRemainingInPeriod, 150);
  assert.deepEqual(direct.orderedClutchEvents[0].clutchReasons, ['LATE_CLOCK']);

  const global = buildClutchTakeawaysInput({
    timestamps: { updatedAt: '2026-01-01T10:02:00Z' },
    metadata: {
      quarter: 'Q4',
      periodDurationSeconds: 720,
      timerSeconds: 500,
    },
    events: [
      { playerId: 'p', period: 'Q4', timestamp: '2026-01-01T10:01:00Z', action: 'ASSIST' },
      { playerId: 'p', period: 'Q4', timestamp: '2026-01-01T10:02:00Z', action: 'STEAL' },
    ],
  }, 'p');
  assert.equal(global.processedEvents[0].inferredSecondsRemainingInPeriod, 280);
  assert.equal(global.processedEvents[1].inferredSecondsRemainingInPeriod, 220);
  assert.deepEqual(global.orderedClutchEvents.map(({ clutchReasons }) => clutchReasons), [
    ['LATE_CLOCK'],
  ]);
});

test('infers a period clock from event timestamps and game start when duration is clear', () => {
  const result = buildClutchTakeawaysInput({
    timestamps: { startedAt: '2026-01-01T10:00:00Z' },
    events: [{
      playerId: 'p',
      period: 'Q1',
      timestamp: '2026-01-01T10:11:00Z',
      action: '3PT_MADE',
    }],
  }, 'p');

  assert.equal(result.orderedClutchEvents[0].inferredSecondsRemainingInPeriod, 60);
  assert.deepEqual(result.orderedClutchEvents[0].clutchReasons, ['LATE_CLOCK']);
});

test('generates exactly three grounded takeaways and rejects invented numeric claims', async () => {
  const input = {
    clutchSlice: { eventCount: 2, points: 3, fgPct: 50 },
    nonClutchSlice: { eventCount: 1 },
    orderedClutchEvents: [{ action: '3PT_MADE', points: 3 }],
  };
  let requestBody;
  const fetchImplementation = async (_url, request) => {
    requestBody = JSON.parse(request.body);
    return {
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              clutchProduction: '3 points across 2 clutch events.',
              trackedPlayContext: 'Tracked actions include PTS_3 and STEAL.',
              leverageAngle: 'null',
            }),
          },
        }],
      }),
    };
  };

  const takeaways = await generateClutchTakeaways(input, {
    apiKey: 'test-key',
    fetchImplementation,
  });
  assert.deepEqual(Object.keys(takeaways), [
    'clutchProduction',
    'trackedPlayContext',
    'leverageAngle',
  ]);
  assert.equal(requestBody.temperature, 0);
  assert.equal(requestBody.response_format.json_schema.strict, true);
  assert.equal(takeaways.leverageAngle, null);
  assert.match(requestBody.messages[0].content, /For trackedPlayContext, describe only recorded event actions and counts/);
  assert.match(requestBody.messages[0].content, /Do not mention percentages or describe shot attempts/);

  await assert.rejects(
    generateClutchTakeaways(input, {
      apiKey: 'test-key',
      fetchImplementation: async () => ({
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                clutchProduction: '4 points.',
                trackedPlayContext: null,
                leverageAngle: null,
              }),
            },
          }],
        }),
      }),
    }),
    /number not present in the input/,
  );

  for (const unsupportedClaim of ['50% shooting.', 'Shooting appeared effective.']) {
    await assert.rejects(
      generateClutchTakeaways(input, {
        apiKey: 'test-key',
        fetchImplementation: async () => ({
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  clutchProduction: null,
                  trackedPlayContext: unsupportedClaim,
                  leverageAngle: null,
                }),
              },
            }],
          }),
        }),
      }),
      /unsupported shooting-result claim/,
    );
  }
});

test('returns null takeaways without calling the model when no clutch events were tracked', async () => {
  const takeaways = await generateClutchTakeaways({
    clutchSlice: { eventCount: 0 },
    nonClutchSlice: { eventCount: 3, points: 5, assists: 1 },
    orderedClutchEvents: [],
  }, {
    fetchImplementation: async () => {
      assert.fail('The model should not be called for an empty clutch slice');
    },
  });

  assert.deepEqual(takeaways, {
    clutchProduction: null,
    trackedPlayContext: null,
    leverageAngle: null,
  });
});

test('builds a preview draft with game details and never sends it', () => {
  const draft = buildAgentOutreachDraft({
    player: { id: 'p1', name: 'Jordan Example' },
    game: {
      location: 'North Arena',
      timestamps: { startedAt: '2026-01-02T03:04:05Z' },
    },
    takeaways: {
      clutchProduction: null,
      trackedPlayContext: '  ',
      leverageAngle: 'null',
    },
  });

  assert.match(draft.subject, /Jordan Example/);
  assert.match(draft.textBody, /North Arena on 2026-01-02/);
  assert.match(draft.textBody, /Clutch production: No clutch-window events logged/);
  assert.match(draft.textBody, /Tracked play context: Not enough verified data for this angle/);
  assert.match(draft.textBody, /NIL\/scouting angle: Not enough verified data for this angle/);
  assert.doesNotMatch(draft.textBody, /\bnull\b/i);
  assert.deepEqual(draft.metadata, {
    mode: 'preview',
    status: 'draft',
    sent: false,
    playerId: 'p1',
    location: 'North Arena',
    date: '2026-01-02',
  });
});
