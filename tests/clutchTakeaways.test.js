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
    fgm: 2,
    fga: 2,
    fgPct: 100,
    turnovers: 0,
    assists: 0,
    steals: 0,
  });
  assert.equal(result.nonClutchSlice.eventCount, 1);
  assert.equal(result.nonClutchSlice.turnovers, 1);
  assert.deepEqual(result.orderedClutchEvents.map(({ period }) => period), [1, 4, 'OT1']);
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
    scoreMargin: null,
    action: 'FT_MADE',
    points: 1,
  });
});

test('handles one event and zero field-goal attempts without inventing a percentage', () => {
  const result = buildClutchTakeawaysInput({
    events: [
      null,
      { actorId: 'p', timestamp: '2026-01-01T10:00:00Z', action: 'FT_MADE' },
    ],
  }, 'p');

  assert.equal(result.clutchSlice.eventCount, 1);
  assert.equal(result.clutchSlice.points, 1);
  assert.equal(result.clutchSlice.fga, 0);
  assert.equal(result.clutchSlice.fgPct, null);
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

test('counts missed field goals in attempts, excludes free throws, and rounds efficiency', () => {
  const result = buildClutchTakeawaysInput({
    events: [
      { playerId: 'p', timestamp: '2026-01-01T10:00:00Z', scoreMargin: 0, action: '3PT_MADE' },
      { playerId: 'p', timestamp: '2026-01-01T10:00:01Z', scoreMargin: 0, action: '2PT_MISSED' },
      { playerId: 'p', timestamp: '2026-01-01T10:00:02Z', scoreMargin: 0, action: '3PT_MISSED' },
      { playerId: 'p', timestamp: '2026-01-01T10:00:03Z', scoreMargin: 0, action: 'FT_MADE' },
    ],
  }, 'p');

  assert.equal(result.clutchSlice.points, 4);
  assert.equal(result.clutchSlice.fgm, 1);
  assert.equal(result.clutchSlice.fga, 3);
  assert.equal(result.clutchSlice.fgPct, 33.3);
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
              efficiencyAndDecisionMaking: '50% shooting efficiency.',
              leverageAngle: 'A verified 3PT_MADE supports a focused NIL discussion.',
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
    'efficiencyAndDecisionMaking',
    'leverageAngle',
  ]);
  assert.equal(requestBody.temperature, 0);
  assert.equal(requestBody.response_format.json_schema.strict, true);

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
                efficiencyAndDecisionMaking: null,
                leverageAngle: null,
              }),
            },
          }],
        }),
      }),
    }),
    /number not present in the input/,
  );
});

test('builds a preview draft with game details and never sends it', () => {
  const draft = buildAgentOutreachDraft({
    player: { id: 'p1', name: 'Jordan Example' },
    game: {
      location: 'North Arena',
      timestamps: { startedAt: '2026-01-02T03:04:05Z' },
    },
    takeaways: {
      clutchProduction: 'Scored 3 points late.',
      efficiencyAndDecisionMaking: 'Made 1 of 2 field goals.',
      leverageAngle: 'Supports a focused scouting discussion.',
    },
  });

  assert.match(draft.subject, /Jordan Example/);
  assert.match(draft.textBody, /North Arena on 2026-01-02/);
  assert.match(draft.textBody, /Clutch production: Scored 3 points late/);
  assert.deepEqual(draft.metadata, {
    mode: 'preview',
    status: 'draft',
    sent: false,
    playerId: 'p1',
    location: 'North Arena',
    date: '2026-01-02',
  });
});
