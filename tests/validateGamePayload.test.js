import test from 'node:test';
import assert from 'node:assert/strict';
import { createRasterImageDataUrl } from './rasterImageFixtures.js';
import { validateGamePayload } from '../src/utils/validateGamePayload.js';

const validPayload = {
  gameId: 'game-101',
  location: 'Marietta Rec League',
  teamName: 'Red Team',
  players: [
    {
      id: 'p1',
      team: 'Team A',
      jersey: '3',
      name: 'Marcus',
      pts: 14,
      reb: 5,
      ast: 3,
      stl: 1,
      blk: 0,
      to: 2,
    },
  ],
};

const singlePlayerTakeawayPayload = {
  playerId: 'p1',
  playerName: 'Nuke',
  stats: { PTS: 5, REB: 0, AST: 1, STL: 0, BLK: 1, TOV: 0 },
  events: [
    {
      period: 'Q1',
      action: 'PTS_3',
      points: 3,
      timestamp: '2026-12-02T21:39:56.094Z',
      gameClockSeconds: 1,
    },
  ],
  timestamps: {
    startedAt: '2026-12-02T21:39:44.455Z',
    completedAt: '2026-12-02T21:50:08.957Z',
  },
};

test('accepts a single-player takeaway payload without game, team, or event IDs', () => {
  assert.deepEqual(validateGamePayload(singlePlayerTakeawayPayload), []);
});

test('rejects removed identifiers and outcome fields in the single-player contract', () => {
  const payload = structuredClone(singlePlayerTakeawayPayload);
  payload.gameId = 'game-101';
  payload.idempotencyKey = 'finalize-game-101';
  payload.teamName = 'Red Team';
  payload.events[0].playerId = 'p1';
  payload.events[0].resultingScore = { teamA: 3, teamB: 0 };
  payload.events[0].scoreMargin = 3;

  const errors = validateGamePayload(payload);
  assert.ok(errors.some((error) => error.includes('gameId is not allowed')));
  assert.ok(errors.some((error) => error.includes('idempotencyKey is not allowed')));
  assert.ok(errors.some((error) => error.includes('teamName is not allowed')));
  assert.ok(errors.some((error) => error.includes('events[0].playerId is not allowed')));
  assert.ok(errors.some((error) => error.includes('events[0].resultingScore is not allowed')));
  assert.ok(errors.some((error) => error.includes('events[0].scoreMargin is not allowed')));
});

test('rejects event point values that do not match the recorded action', () => {
  const payload = structuredClone(singlePlayerTakeawayPayload);
  payload.events[0].points = 2;

  assert.ok(
    validateGamePayload(payload).some((error) =>
      error.includes('events[0].points must match the value for events[0].action'),
    ),
  );
});

test('accepts the frontend game-finalization payload without quarter, clock, or date', () => {
  assert.deepEqual(validateGamePayload(validPayload), []);
});

test('accepts a bounded optional idempotency key', () => {
  const payload = structuredClone(validPayload);
  payload.idempotencyKey = 'finalize-request-101';
  assert.deepEqual(validateGamePayload(payload), []);

  payload.idempotencyKey = ' ';
  assert.ok(
    validateGamePayload(payload).some((error) =>
      error.includes('idempotencyKey must be a non-empty string'),
    ),
  );
});

test('continues accepting the previous two-team request shape', () => {
  const payload = structuredClone(validPayload);
  delete payload.teamName;
  payload.teamA = { name: 'Red Team', score: 24 };
  payload.teamB = { name: 'Blue Team', score: 18 };

  assert.deepEqual(validateGamePayload(payload), []);
});

test('accepts an optional boolean top-performer flag and rejects other types', () => {
  const payload = structuredClone(validPayload);
  payload.players[0].topPerformer = true;
  assert.deepEqual(validateGamePayload(payload), []);

  payload.players[0].topPerformer = 'true';
  assert.ok(
    validateGamePayload(payload).some((error) =>
      error.includes('players[0].topPerformer must be a boolean'),
    ),
  );
});

test('accepts game history fields and nested or flattened box-score metrics', () => {
  const payload = structuredClone(validPayload);
  payload.startedAt = '2026-10-26T12:00:00.000Z';
  payload.completedAt = '2026-10-26T13:00:00.000Z';
  payload.events = [{ type: 'shot_made', period: 1, playerId: 'p1' }];
  payload.teams = {
    home: { teamId: 'team-a', name: 'Red Team', score: 24 },
    away: { teamId: 'team-b', name: 'Blue Team', score: 18 },
  };
  payload.boxScore = [
    { playerId: 'p1', teamId: 'team-a', stats: { PTS: 14, PLUS_MINUS: -2 } },
    { playerId: 'p2', PTS: 8, REB: 4, AST: 2 },
  ];

  assert.deepEqual(validateGamePayload(payload), []);
});

test('validates structured play-by-play events and licensing metadata', () => {
  const payload = structuredClone(validPayload);
  payload.events = [
    {
      period: 'Q1',
      playerId: 'p1',
      action: 'PTS_2',
      timestamp: '2026-10-26T12:00:00.000Z',
      resultingScore: { teamA: 2, teamB: 0 },
    },
  ];
  payload.metadata = {
    testMode: false,
    verifiedForLicensing: true,
    quarter: 'Q4',
    timerSeconds: 540,
    periodDurationSeconds: 600,
  };
  assert.deepEqual(validateGamePayload(payload), []);

  payload.events[0].resultingScore.teamA = -1;
  payload.metadata.verifiedForLicensing = 'yes';
  payload.metadata.timerSeconds = 'running';
  const errors = validateGamePayload(payload);
  assert.ok(errors.some((error) => error.includes('resultingScore.teamA')));
  assert.ok(errors.some((error) => error.includes('metadata.verifiedForLicensing')));
  assert.ok(errors.some((error) => error.includes('metadata.timerSeconds')));

  payload.status = 'COMPLETED';
  assert.ok(validateGamePayload(payload).some((error) => error.includes('status is not allowed')));
});

test('rejects malformed play-by-play entries, timestamps, and box-score metrics', () => {
  const payload = structuredClone(validPayload);
  payload.startedAt = 'not-a-date';
  payload.events = ['shot made'];
  payload.boxScore = [{ playerId: 'p1', PTS: -1 }];

  const errors = validateGamePayload(payload);
  assert.ok(errors.some((error) => error.includes('startedAt')));
  assert.ok(errors.some((error) => error.includes('events[0]')));
  assert.ok(errors.some((error) => error.includes('boxScore[0].PTS')));
});

test('reports invalid types, negative stats, invalid teams, and extra path fields', () => {
  const payload = structuredClone(validPayload);
  payload.teamName = 24;
  payload.players[0].pts = -1;
  payload.players[0].team = 'Team C';
  payload.outputPath = '/tmp/card.jpg';

  const errors = validateGamePayload(payload);
  assert.ok(errors.some((error) => error.includes('teamName must be')));
  assert.ok(errors.some((error) => error.includes('players[0].pts')));
  assert.ok(errors.some((error) => error.includes('players[0].team')));
  assert.ok(errors.some((error) => error.includes('outputPath is not allowed')));
});

test('rejects duplicate player IDs and non-object request bodies', () => {
  const payload = structuredClone(validPayload);
  payload.players.push({ ...payload.players[0] });

  assert.ok(validateGamePayload(payload).some((error) => error.includes('must be unique')));
  assert.deepEqual(validateGamePayload(null), ['Request body must be a JSON object']);
});

test('validates uploaded image data URLs and image-generation options', () => {
  const payload = structuredClone(validPayload);
  payload.players[0].photo = 'https://example.com/player.png';
  payload.teamLogo = 'data:image/gif;base64,aGVsbG8=';
  payload.imageGeneration = { size: '500x500', quality: 'ultra', extra: true };

  const errors = validateGamePayload(payload);
  assert.ok(errors.some((error) => error.includes('players[0].photo')));
  assert.ok(errors.some((error) => error.includes('teamLogo')));
  assert.ok(errors.some((error) => error.includes('imageGeneration.size')));
  assert.ok(errors.some((error) => error.includes('imageGeneration.quality')));
  assert.ok(errors.some((error) => error.includes('imageGeneration.extra')));
});

test('accepts one to three player reference photos and rejects empty or oversized arrays', () => {
  const payload = structuredClone(validPayload);
  payload.players[0].photos = [createRasterImageDataUrl('png'), createRasterImageDataUrl('jpeg')];
  assert.deepEqual(validateGamePayload(payload), []);

  payload.players[0].photos = [];
  assert.ok(validateGamePayload(payload).some((error) => error.includes('between one and three')));
  payload.players[0].photos = [
    createRasterImageDataUrl('png'),
    createRasterImageDataUrl('jpeg'),
    createRasterImageDataUrl('webp'),
    createRasterImageDataUrl('png'),
  ];
  assert.ok(validateGamePayload(payload).some((error) => error.includes('between one and three')));
});

test('rejects malformed base64, unsupported MIME types, and MIME/signature mismatches', async () => {
  const payload = structuredClone(validPayload);
  const jpeg = createRasterImageDataUrl('jpeg');
  payload.players[0].photo = 'data:image/png;base64,not-base64!';
  payload.teamLogo = jpeg.replace('image/jpeg', 'image/png');

  const errors = validateGamePayload(payload);
  assert.ok(errors.some((error) => error.includes('players[0].photo')));
  assert.ok(errors.some((error) => error.includes('teamLogo contents do not match')));
});
