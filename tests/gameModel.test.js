import test from 'node:test';
import assert from 'node:assert/strict';
import Game from '../src/models/Game.js';
import Player from '../src/models/Player.js';
import Team from '../src/models/Team.js';
import { omitStoredImages } from '../src/services/gamePersistence.js';

test('game responses omit location, status, metadata, and media fields', () => {
  const game = omitStoredImages({
    location: 'legacy-location',
    status: 'COMPLETED',
    metadata: { verifiedForLicensing: true },
    generatedMedia: [],
    teamLogo: 'legacy-logo',
    imageGeneration: { prompt: 'legacy prompt' },
    gameData: {
      players: {
        Marcus: {
          id: 'p1',
          photo: 'legacy-photo',
          photos: ['legacy-photo-2'],
          PTS: 14,
        },
      },
    },
    media: {
      players: [{ playerId: 'p1', photos: ['legacy-photo'] }],
      team: { logo: 'legacy-logo' },
      generatedMedia: [],
    },
  });

  assert.equal(game.teamLogo, undefined);
  assert.equal(game.imageGeneration, undefined);
  assert.equal(game.location, undefined);
  assert.equal(game.status, undefined);
  assert.equal(game.metadata, undefined);
  assert.equal(game.generatedMedia, undefined);
  assert.equal(game.media, undefined);
  assert.deepEqual(game.gameData.players, [{ id: 'p1', PTS: 14 }]);
});

test('game schema omits location, status, metadata, and media', () => {
  const game = new Game({
    gameId: 'game-101',
    location: 'Marietta Rec League',
    timestamps: {
      createdAt: '2026-10-26T12:00:00.000Z',
      updatedAt: '2026-10-26T12:00:00.000Z',
    },
    gameData: {
      teamName: 'Red Team',
      players: {
        Marcus: {
          id: 'p1',
          teamId: 'red-team',
          team: 'Team A',
          jersey: '3',
          name: 'Marcus',
          PTS: 14,
          REB: 5,
          AST: 3,
          STL: 1,
          BLK: 0,
          TOV: 2,
        },
        Jordan: {
          id: 'p2',
          team: 'Team B',
          jersey: '4',
          name: 'Jordan',
          PTS: 0,
          REB: 0,
          AST: 0,
          STL: 0,
          BLK: 0,
          TOV: 0,
        },
      },
    },
    media: {
      team: { logo: 'data:image/png;base64,aGVsbG8=' },
      players: [
        {
          playerId: 'p1',
          photos: [
            'data:image/jpeg;base64,aGVsbG8=',
            'data:image/jpeg;base64,aGVsbG8=',
            'data:image/jpeg;base64,aGVsbG8=',
          ],
        },
      ],
      imageGeneration: {
        prompt: 'Arena spotlight',
        size: '1024x1536',
        quality: 'high',
      },
    },
  });

  assert.equal(game.validateSync(), undefined);
  assert.equal(game.location, undefined);
  assert.equal(game.status, undefined);
  assert.equal(game.metadata, undefined);
  assert.equal(game.media, undefined);
  assert.equal(game.gameData.players.Marcus.firstName, undefined);
  assert.equal(game.gameData.players.Marcus.lastName, undefined);
  assert.equal(game.gameData.players.Marcus.PTS, 14);
  assert.equal(game.gameData.players.Marcus.teamId, 'red-team');
  assert.equal(game.createdAt, undefined);
  assert.equal(Game.schema.path('location'), undefined);
  assert.equal(Game.schema.path('status'), undefined);
  assert.equal(Game.schema.path('metadata'), undefined);
  assert.equal(Game.schema.path('media'), undefined);
  assert.equal(Game.schema.path('gameData.players').instance, 'Mixed');
  assert.equal(Game.schema.path('gameData.events').instance, 'Mixed');
  assert.equal(Game.schema.path('gameData.boxScore'), undefined);
  assert.equal(Game.schema.path('timestamps.startedAt').instance, 'Date');
});

test('game schema stores an optional idempotency key', () => {
  const game = new Game({
    gameId: 'game-idempotency',
    idempotencyKey: 'finalize-request-1',
    location: 'ScoreKings Arena',
    timestamps: { createdAt: new Date(), updatedAt: new Date() },
    gameData: {
      teamName: 'Red Team',
      players: [],
    },
  });

  assert.equal(game.validateSync(), undefined);
  assert.equal(game.idempotencyKey, 'finalize-request-1');
  assert.equal(
    Game.schema
      .indexes()
      .some(([index, options]) => index.idempotencyKey === 1 && options.unique && options.sparse),
    true,
  );
  assert.equal(
    Game.schema.indexes().some(([index, options]) => index.gameId === 1 && options.unique),
    false,
  );
});

test('game schema accepts player-only takeaway records without team data', () => {
  const game = new Game({
    gameId: 'player-only-takeaway',
    location: 'game',
    timestamps: { createdAt: new Date(), updatedAt: new Date() },
    gameData: {
      players: {
        Nuke: {
          id: 'p1',
          name: 'Nuke',
          PTS: 5,
          REB: 0,
          AST: 1,
          STL: 0,
          BLK: 1,
          TOV: 0,
        },
      },
      events: {
        PTS_3: {
          period: 'Q1',
          action: 'PTS_3',
          points: 3,
          gameClockSeconds: 1,
        },
      },
    },
  });

  assert.equal(game.validateSync(), undefined);
  assert.equal(game.gameData.teamName, undefined);
});

test('game schema stores player stats and play-by-play events without generated media', () => {
  const game = new Game({
    gameId: 'game-102',
    location: 'ScoreKings Arena',
    timestamps: {
      startedAt: '2026-10-26T12:00:00.000Z',
      completedAt: '2026-10-26T13:00:00.000Z',
      createdAt: '2026-10-26T12:00:00.000Z',
      updatedAt: '2026-10-26T13:00:00.000Z',
    },
    gameData: {
      teamName: 'Red Team',
      players: {
        Marcus: {
          id: 'player-1',
          jersey: '3',
          PTS: 14,
          REB: 5,
          AST: 3,
          STL: 1,
          BLK: 2,
          TOV: 1,
          MIN: 32,
          FG: 6,
          FGA: 12,
          FG3: 2,
          FG3A: 5,
          FT: 2,
          FTA: 3,
          OREB: 1,
          DREB: 4,
          PF: 2,
          PLUS_MINUS: -3,
        },
      },
      events: [{ type: 'shot_made', period: 1, points: 2 }],
    },
  });

  assert.equal(game.validateSync(), undefined);
  assert.equal(game.gameData.players.Marcus.PTS, 14);
  assert.equal(game.gameData.players.Marcus.PLUS_MINUS, -3);
  assert.equal(game.gameData.players.Marcus.FG3A, 5);
  assert.equal(game.gameData.events[0].type, 'shot_made');
  assert.equal(game.media, undefined);
  assert.equal(game.gameData.teamName, 'Red Team');
});

test('game schema drops legacy photo fields', () => {
  const game = new Game({
    gameId: 'game-103',
    location: 'ScoreKings Arena',
    timestamps: { createdAt: new Date(), updatedAt: new Date() },
    gameData: {
      teamName: 'Red Team',
      players: [
        {
          id: 'player-1',
          team: 'Team A',
          jersey: '3',
          name: 'Marcus',
          pts: 4,
          reb: 0,
          ast: 0,
          stl: 0,
          blk: 0,
          to: 0,
        },
      ],
    },
  });

  assert.equal(game.validateSync(), undefined);
  assert.equal(game.media, undefined);
});

test('player and team schemas expose the identifiers and metric fields used by the API', () => {
  const player = new Player({
    playerId: 'player-1',
    firstName: 'Marcus',
    lastName: 'Example',
    jersey: '3',
    teamId: 'red',
    careerStats: { pts: 14, reb: 5, gamesPlayed: 1 },
  });
  const team = new Team({
    teamId: 'red',
    name: 'Red Team',
    logoUrl: 'https://cdn.example.com/red.png',
  });

  assert.equal(player.validateSync(), undefined);
  assert.equal(team.validateSync(), undefined);
  assert.equal(player.careerStats.pts, 14);
  assert.equal(team.logoUrl, undefined);
});

test('game and player schemas omit game metadata and retain play-by-play fields', () => {
  const game = new Game({
    gameId: 'game-104',
    location: 'ScoreKings Arena',
    timestamps: { createdAt: new Date(), updatedAt: new Date() },
    gameData: {
      teamName: 'Red Team',
      players: [],
      events: [
        {
          period: 'Q1',
          playerId: 'player-1',
          action: 'PTS_2',
          timestamp: '2026-10-26T12:00:00.000Z',
          resultingScore: { teamA: 2, teamB: 0 },
        },
      ],
    },
  });
  const player = new Player({
    playerId: 'player-2',
    firstName: 'Alex',
    careerStats: {
      pts: 0,
      reb: 0,
      ast: 0,
      stl: 0,
      blk: 0,
      to: 0,
      gamesPlayed: 0,
    },
  });

  assert.equal(game.validateSync(), undefined);
  assert.equal(game.status, undefined);
  assert.equal(game.metadata, undefined);
  assert.equal(game.media, undefined);
  assert.equal(game.gameData.events[0].action, 'PTS_2');
  assert.equal(game.gameData.events[0].resultingScore.teamA, 2);
  assert.equal(game.toObject().gameData.events[0].action, 'PTS_2');
  assert.equal(player.validateSync(), undefined);
});
