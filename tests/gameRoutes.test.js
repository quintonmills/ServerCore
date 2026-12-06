import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { ImageGenerationError } from '../src/utils/rasterImage.js';
import { createGeneratedJpegBuffer, createRasterImageDataUrl } from './rasterImageFixtures.js';

const pngDataUrl = createRasterImageDataUrl();
const outputDirectory = fileURLToPath(new URL('../output/', import.meta.url));
const payload = {
  gameId: 'game-101',
  location: 'Marietta Rec League',
  teamName: 'Red Team',
  teamId: 'red-team',
  teamLogo: pngDataUrl,
  imageGeneration: { prompt: 'arena spotlight', quality: 'medium' },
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
      photos: [pngDataUrl, pngDataUrl, pngDataUrl],
    },
  ],
  boxScore: [
    {
      playerId: 'p1',
      firstName: 'Marcus',
      jersey: '3',
      PTS: 14,
      REB: 5,
      AST: 3,
      STL: 1,
      BLK: 0,
      TOV: 2,
    },
  ],
  events: [
    {
      period: 1,
      playerId: 'p1',
      action: 'PTS_2',
      timestamp: '2026-10-26T12:00:00.000Z',
      resultingScore: { teamA: 2, teamB: 0 },
    },
  ],
  metadata: { testMode: false, verifiedForLicensing: true },
};

function createTestApp(options = {}) {
  return createApp({
    PlayerModel: {
      async findOneAndUpdate() {},
      async exists() {
        return null;
      },
    },
    TeamModel: { async findOneAndUpdate() {} },
    ...options,
  });
}

function applyGameUpdate(existing, update) {
  const game = structuredClone(existing || {});
  const applyPath = (path, value) => {
    const segments = path.split('.');
    const field = segments.pop();
    const parent = segments.reduce((current, segment) => {
      current[segment] ??= {};
      return current[segment];
    }, game);
    parent[field] = structuredClone(value);
  };
  for (const [path, value] of Object.entries(update.$set || {})) {
    applyPath(path, value);
  }
  for (const path of Object.keys(update.$unset || {})) {
    const segments = path.split('.');
    const field = segments.pop();
    const parent = segments.reduce((current, segment) => current?.[segment], game);
    if (parent) delete parent[field];
  }
  if (!existing) {
    for (const [path, value] of Object.entries(update.$setOnInsert || {})) {
      applyPath(path, value);
    }
  }
  return game;
}

async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test('finalize returns three takeaways for every player without generating graphics', async () => {
  const receivedInputs = [];
  let savedGame;
  const takeawayPayload = {
    ...payload,
    analysisMode: 'nil_agent_outreach',
    teamLogo: undefined,
    players: payload.players
      .map(({ photos: _photos, ...player }) => player)
      .concat({
        ...payload.players[0],
        id: 'p2',
        name: 'Jordan',
        photos: undefined,
      }),
    events: [
      { ...payload.events[0], action: 'PTS_2', gameClockSeconds: 700 },
      {
        ...payload.events[0],
        playerId: 'p2',
        action: 'PTS_3',
        gameClockSeconds: 710,
      },
    ],
  };
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(_filter, update) {
        savedGame = applyGameUpdate(null, update);
        savedGame._id = 'takeaway-game';
        return savedGame;
      },
    },
    clutchTakeawayGenerator: async (input) => {
      receivedInputs.push(input);
      return {
        clutchProduction: `Recorded ${input.clutchSlice.points} clutch points.`,
        trackedPlayContext: null,
        leverageAngle: 'Supports a focused NIL discussion.',
      };
    },
    flyerGenerator: async () => {
      assert.fail('Takeaway finalization must not generate graphics');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(takeawayPayload),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(
      receivedInputs.map(({ targetPlayerId }) => targetPlayerId),
      ['p1', 'p2'],
    );
    assert.deepEqual(
      receivedInputs.map(({ clutchSlice }) => clutchSlice.points),
      [2, 3],
    );
    assert.deepEqual(
      receivedInputs.map(({ player }) => [player.id, player.pts]),
      [
        ['p1', 14],
        ['p2', 14],
      ],
    );
    assert.equal(receivedInputs[0].game.location, payload.location);
    assert.equal('photos' in receivedInputs[0].player, false);
    assert.deepEqual(
      body.takeaways.map(({ playerId, playerName }) => [playerId, playerName]),
      [
        ['p1', 'Marcus'],
        ['p2', 'Jordan'],
      ],
    );
    assert.deepEqual(Object.keys(body.takeaways[0]), [
      'playerId',
      'playerName',
      'clutchProduction',
      'trackedPlayContext',
      'leverageAngle',
    ]);
    assert.equal(body.game.media, undefined);
    assert.equal(body.game.status, undefined);
    assert.equal(body.game.metadata, undefined);
    assert.equal(body.game.location, undefined);
    assert.equal(savedGame.gameData.players.Marcus.PTS, 14);
  });
});

test('finalize accepts a lean single-player payload without external game IDs or event IDs', async () => {
  const leanPayload = {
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
      {
        period: 'Q1',
        action: 'PTS_2',
        points: 2,
        timestamp: '2026-12-02T21:39:57.805Z',
        gameClockSeconds: 3,
      },
      {
        period: 'Q1',
        action: 'AST',
        points: 0,
        timestamp: '2026-12-02T21:39:59.067Z',
        gameClockSeconds: 4,
      },
      {
        period: 'Q1',
        action: 'BLK',
        points: 0,
        timestamp: '2026-12-02T21:50:08.541Z',
        gameClockSeconds: 581,
      },
    ],
    timestamps: {
      startedAt: '2026-12-02T21:39:44.455Z',
      completedAt: '2026-12-02T21:50:08.957Z',
    },
  };
  let receivedInput;
  let saveFilter;
  let savedPayload;
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(filter, update) {
        saveFilter = filter;
        savedPayload = update.$set;
        return applyGameUpdate(null, update);
      },
    },
    clutchTakeawayGenerator: async (input) => {
      receivedInput = input;
      return {
        clutchProduction: 'One late block was logged.',
        trackedPlayContext: 'Five points and one assist were recorded.',
        leverageAngle: null,
      };
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(leanPayload),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(
      body.takeaways.map(({ playerId, playerName }) => [playerId, playerName]),
      [['p1', 'Nuke']],
    );
    assert.equal(receivedInput.targetPlayerId, 'p1');
    assert.deepEqual(receivedInput.stats, leanPayload.stats);
    assert.deepEqual(receivedInput.clutchSlice, {
      eventCount: 1,
      points: 0,
      turnovers: 0,
      assists: 0,
      steals: 0,
    });
    assert.equal(receivedInput.nonClutchSlice.points, 5);
    assert.ok(
      receivedInput.processedEvents.every(
        (event) =>
          !Object.hasOwn(event, 'playerId') &&
          !Object.hasOwn(event, 'resultingScore') &&
          !Object.hasOwn(event, 'scoreMargin'),
      ),
    );
    assert.ok(saveFilter.idempotencyKey);
    assert.equal(saveFilter.idempotencyKey, savedPayload.idempotencyKey);
    assert.match(saveFilter.idempotencyKey, /^p1-/);
    assert.equal(savedPayload.gameData.teamName, undefined);
    assert.equal(savedPayload.gameData.players.Nuke.PTS, 5);
  });
});

test('finalize stores a readable game ID and returns generated graphics', async () => {
  let savedPayload;
  let savedGame;
  const renderedPlayers = [];
  const statUpdates = [];
  const teamUpdates = [];
  const flyerBuffer = createGeneratedJpegBuffer();
  const flyerPaths = [];
  const multiPlayerPayload = {
    ...payload,
    idempotencyKey: 'finalize-request-101',
    boxScore: [
      ...payload.boxScore,
      { playerId: 'p2', firstName: 'Alex', PTS: 18 },
      { playerId: 'p3', firstName: 'Jordan', PTS: 14, REB: 8 },
    ],
    events: [...payload.events, { action: 'PTS_2', period: 2, playerId: 'p3' }],
    players: [
      ...payload.players,
      {
        ...payload.players[0],
        id: 'p2',
        team: 'Team B',
        name: 'Alex',
        pts: 18,
        photos: [pngDataUrl, pngDataUrl, pngDataUrl],
      },
      {
        ...payload.players[0],
        id: 'p3',
        name: 'Marcus',
        pts: 14,
        reb: 10,
      },
    ],
  };
  const GameModel = {
    async findOneAndUpdate(filter, update, options) {
      savedPayload = update.$set;
      assert.deepEqual(update.$unset, {
        location: '',
        status: '',
        metadata: '',
        media: '',
        imageGeneration: '',
        teamLogo: '',
        teamLogoUrl: '',
      });
      assert.deepEqual(filter, { idempotencyKey: 'finalize-request-101' });
      assert.deepEqual(options, {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
        strict: false,
      });
      savedGame = applyGameUpdate(undefined, update);
      savedGame._id = 'mongo-game-id';
      return savedGame;
    },
  };
  const app = createTestApp({
    GameModel,
    PlayerModel: {
      async findOneAndUpdate(filter, update) {
        statUpdates.push({ filter, update });
      },
      async exists() {
        return null;
      },
    },
    TeamModel: {
      async findOneAndUpdate(filter, update) {
        teamUpdates.push({ filter, update });
      },
    },
    publicBaseUrl: 'https://scorekings-api.example.com',
    flyerGenerator: async (player, game, options) => {
      renderedPlayers.push(player.id);
      assert.deepEqual(options.playerImages, [pngDataUrl, pngDataUrl, pngDataUrl]);
      assert.equal(options.teamLogoImage, pngDataUrl);
      const filename = `game-101-${player.id}-${randomUUID()}.jpg`;
      const flyerPath = path.join(outputDirectory, filename);
      flyerPaths.push(flyerPath);
      await mkdir(outputDirectory, { recursive: true });
      await writeFile(flyerPath, flyerBuffer);
      return {
        filePath: flyerPath,
        publicUrl: `https://scorekings-api.example.com/output/${filename}`,
        downloadUrl: `https://scorekings-api.example.com/api/games/flyers/${filename}/download`,
      };
    },
  });

  try {
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/games/finalize`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(multiPlayerPayload),
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.match(body.game.gameId, /^marietta-rec-league-/);
      assert.equal(body.game._id, 'mongo-game-id');
      assert.equal(body.game.gameData.events.length, 2);
      assert.deepEqual(
        body.game.gameData.events.map((event) => event.action),
        ['PTS_2', 'PTS_2'],
      );
      assert.equal(body.game.gameData.boxScore, undefined);
      assert.equal(body.game.media, undefined);
      assert.equal(body.game.location, undefined);
      assert.equal(body.game.status, undefined);
      assert.equal(body.game.metadata, undefined);
      assert.equal(body.graphics.length, 3);
      assert.deepEqual(renderedPlayers, ['p2', 'p3', 'p1']);
      assert.equal(body.graphics[0].playerId, 'p2');
      const graphicFilename = path.basename(body.graphics[0].filePath);
      assert.equal(
        body.graphics[0].publicUrl,
        `https://scorekings-api.example.com/output/${graphicFilename}`,
      );
      assert.equal(
        body.graphics[0].downloadUrl,
        `https://scorekings-api.example.com/api/games/flyers/${graphicFilename}/download`,
      );
      assert.match(savedGame.gameId, /^marietta-rec-league-/);
      assert.equal(savedPayload.idempotencyKey, 'finalize-request-101');
      assert.equal(savedPayload.location, undefined);
      assert.equal(savedPayload.status, undefined);
      assert.equal(savedPayload.metadata, undefined);
      assert.equal(savedPayload.media, undefined);
      assert.equal(savedPayload.gameData.players.Marcus.PTS, 14);
      assert.equal(savedPayload.gameData.players.Marcus.REB, 5);
      assert.equal(savedPayload.gameData.players.Marcus.jersey, '3');
      assert.equal(savedPayload.gameData.players.Marcus.firstName, undefined);
      assert.equal(savedPayload.gameData.players.Marcus.lastName, undefined);
      assert.equal(savedPayload.gameData.players['Marcus (2)'].REB, 8);
      assert.deepEqual(Object.keys(savedPayload.gameData.players), [
        'Marcus',
        'Alex',
        'Marcus (2)',
      ]);
      assert.deepEqual(
        body.game.gameData.players.map((player) => player.name),
        ['Marcus', 'Alex', 'Marcus'],
      );
      assert.equal(body.game.gameData.players[0].jersey, '3');
      assert.equal(body.game.gameData.players[0].PTS, 14);
      assert.equal(body.game.gameData.players[0].firstName, undefined);
      assert.equal(body.game.gameData.players[0].lastName, undefined);
      assert.deepEqual(
        savedPayload.gameData.events.map((event) => event.action),
        ['PTS_2', 'PTS_2'],
      );
      assert.equal(savedPayload.gameData.events[0].resultingScore.teamA, 2);
      assert.equal(statUpdates.length, 3);
      assert.deepEqual(statUpdates[0].filter, { playerId: 'p1' });
      assert.equal(statUpdates[0].update.$setOnInsert.playerId, 'p1');
      assert.equal(statUpdates[0].update.$inc['careerStats.pts'], 14);
      assert.equal(statUpdates[0].update.$inc['careerStats.gamesPlayed'], 1);
      assert.equal(statUpdates[0].update.$set.teamId, 'red-team');
      assert.equal(teamUpdates.length, 1);
      assert.deepEqual(teamUpdates[0].update, {
        $set: { name: 'Red Team' },
        $unset: { logoUrl: '' },
      });
      assert.equal(savedPayload.gameData.teamName, 'Red Team');
      assert.deepEqual(Object.keys(savedPayload.gameData).sort(), [
        'events',
        'players',
        'teamName',
      ]);
      assert.equal(body.game.gameData.players[0].photos, undefined);
      assert.equal(renderedPlayers.length, 3);

      const downloadUrl = new URL(body.graphics[0].downloadUrl);
      downloadUrl.host = new URL(baseUrl).host;
      downloadUrl.protocol = new URL(baseUrl).protocol;
      const downloadResponse = await fetch(downloadUrl);
      assert.equal(downloadResponse.status, 200);
      assert.equal(downloadResponse.headers.get('content-type'), 'image/jpeg');
      assert.match(downloadResponse.headers.get('content-disposition'), /^attachment;/);
      assert.deepEqual(Buffer.from(await downloadResponse.arrayBuffer()), flyerBuffer);
    });
  } finally {
    await Promise.all(flyerPaths.map((flyerPath) => rm(flyerPath, { force: true })));
  }
});

test('finalize evaluates and generates a five-player graphic pack concurrently', async () => {
  const statUpdates = [];
  let savedGame;
  let activeGenerations = 0;
  let maxActiveGenerations = 0;
  const fivePlayerPayload = {
    ...payload,
    players: Array.from({ length: 5 }, (_, index) => ({
      ...payload.players[0],
      id: `p${index + 1}`,
      name: `Player ${index + 1}`,
      pts: index + 18,
      photos: [pngDataUrl],
    })),
    boxScore: undefined,
  };
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(_filter, update) {
        savedGame = applyGameUpdate(undefined, update);
        savedGame._id = 'five-player-game';
        return savedGame;
      },
    },
    PlayerModel: {
      async findOneAndUpdate(filter, update) {
        statUpdates.push({ filter, update });
      },
      async exists() {
        return null;
      },
    },
    publicBaseUrl: 'https://scorekings-api.example.com',
    flyerGenerator: async (player) => {
      activeGenerations += 1;
      maxActiveGenerations = Math.max(maxActiveGenerations, activeGenerations);
      await new Promise((resolve) => setTimeout(resolve, 10));
      activeGenerations -= 1;
      return {
        filePath: `/tmp/${player.id}.jpg`,
        publicUrl: `https://scorekings-api.example.com/output/${player.id}.jpg`,
        downloadUrl: `https://scorekings-api.example.com/api/games/flyers/${player.id}.jpg/download`,
      };
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(fivePlayerPayload),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(
      body.graphics.map((graphic) => graphic.playerId),
      ['p5', 'p4', 'p3', 'p2', 'p1'],
    );
    assert.equal(body.game.gameData.boxScore, undefined);
    assert.equal(body.game.gameData.players[0].PTS, 18);
    assert.equal(body.game.media, undefined);
    assert.equal(statUpdates.length, 5);
    assert.equal(maxActiveGenerations, 5);
    assert.deepEqual(
      body.graphics.map((graphic) => graphic.playerName),
      ['Player 5', 'Player 4', 'Player 3', 'Player 2', 'Player 1'],
    );
  });
});

test('invalid payload returns a consistent 400 response without persistence', async () => {
  let saveCalls = 0;
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate() {
        saveCalls += 1;
      },
    },
    flyerGenerator: async () => {
      throw new Error('Renderer must not be called');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, gameId: '' }),
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.ok(body.error.details.some((detail) => detail.includes('gameId')));
    assert.equal(saveCalls, 0);
  });
});

test('persists game history when optional flyer photos or team logos are not supplied', async () => {
  let savedPayload;
  const incompletePayload = structuredClone(payload);
  delete incompletePayload.boxScore;
  incompletePayload.startedAt = '2026-10-26T12:00:00.000Z';
  incompletePayload.completedAt = '2026-10-26T13:00:00.000Z';
  delete incompletePayload.players[0].photos;
  delete incompletePayload.teamLogo;
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(_filter, update) {
        savedPayload = update.$set;
        const savedGame = applyGameUpdate(undefined, update);
        savedGame._id = 'saved-without-flyer';
        return savedGame;
      },
    },
    flyerGenerator: async () => {
      throw new Error('Renderer must not be called');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(incompletePayload),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.game._id, 'saved-without-flyer');
    assert.deepEqual(body.graphics, []);
    assert.equal(savedPayload.media, undefined);
    assert.equal(savedPayload.status, undefined);
    assert.equal(savedPayload.metadata, undefined);
    assert.equal(savedPayload.location, undefined);
    assert.equal(savedPayload.idempotencyKey, 'game-101');
    assert.equal(savedPayload['timestamps.startedAt'], incompletePayload.startedAt);
    assert.equal(savedPayload['timestamps.completedAt'], incompletePayload.completedAt);
    assert.equal(savedPayload.gameData.players.Marcus.id, 'p1');
    assert.equal(savedPayload.gameData.players.Marcus.PTS, 14);
    assert.deepEqual(
      savedPayload.gameData.events.map((event) => event.action),
      ['PTS_2'],
    );
  });
});

test('uses the game ID as a stable fallback key and keeps distinct games in separate records', async () => {
  const savedGames = new Map();
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(filter, update, options) {
        assert.deepEqual(options, {
          new: true,
          upsert: true,
          runValidators: true,
          setDefaultsOnInsert: true,
          strict: false,
        });
        const key = filter.idempotencyKey;
        const savedGame = applyGameUpdate(savedGames.get(key), update);
        savedGame._id = savedGames.get(key)?._id || `mongo-${key}`;
        savedGames.set(key, savedGame);
        return savedGame;
      },
    },
  });

  await withServer(app, async (baseUrl) => {
    for (const gameId of ['game-distinct-1', 'game-distinct-2', 'game-distinct-1']) {
      const response = await fetch(`${baseUrl}/api/games/finalize`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          gameId,
          players: [],
          boxScore: [],
        }),
      });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.game.idempotencyKey, gameId);
      assert.equal(body.game._id, `mongo-${gameId}`);
    }

    assert.equal(savedGames.size, 2);
    assert.match(savedGames.get('game-distinct-1').gameId, /^marietta-rec-league-/);
    assert.match(savedGames.get('game-distinct-2').gameId, /^marietta-rec-league-/);
  });
});

test('duplicate-key recovery retries only the same idempotency key', async () => {
  const filters = [];
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(filter) {
        filters.push(filter);
        if (filters.length === 1) {
          throw Object.assign(new Error('Duplicate game ID'), { code: 11000 });
        }
        return null;
      },
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        idempotencyKey: 'a-different-game',
        players: [],
        boxScore: [],
      }),
    });

    assert.equal(response.status, 500);
    assert.deepEqual(filters, [
      { idempotencyKey: 'a-different-game' },
      { idempotencyKey: 'a-different-game' },
    ]);
  });
});

test('rejects an invalid raster asset with a clear JSON error before persistence', async () => {
  let saveCalls = 0;
  const invalidPayload = structuredClone(payload);
  invalidPayload.players[0].photos[0] = 'data:image/png;base64,aGVsbG8=';
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate() {
        saveCalls += 1;
      },
    },
    flyerGenerator: async () => {
      throw new Error('Renderer must not be called');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(invalidPayload),
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.error.code, 'INVALID_IMAGE_ASSET');
    assert.match(body.error.details[0], /contents do not match the declared image\/png format/);
    assert.equal(saveCalls, 0);
  });
});

test('returns a successful game save with a warning when flyer generation fails', async () => {
  const impressivePayload = {
    ...payload,
    players: [{ ...payload.players[0], pts: 18 }],
  };
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(_filter, update) {
        return applyGameUpdate(undefined, update);
      },
    },
    flyerGenerator: async () => {
      throw new ImageGenerationError();
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(impressivePayload),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.game.status, undefined);
    assert.deepEqual(body.graphics, []);
    assert.deepEqual(body.warnings, [
      'The game was saved, but one or more flyer graphics could not be generated.',
    ]);
  });
});

test('returns generated flyers without persisting media metadata', async () => {
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(_filter, update) {
        return applyGameUpdate(undefined, update);
      },
    },
    flyerGenerator: async () => ({
      filePath: '/tmp/generated-flyer.jpg',
      publicUrl: 'https://scorekings-api.example.com/output/generated-flyer.jpg',
      downloadUrl:
        'https://scorekings-api.example.com/api/games/flyers/generated-flyer.jpg/download',
    }),
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        players: [{ ...payload.players[0], pts: 18 }],
      }),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.game.status, undefined);
    assert.equal(body.game.media, undefined);
    assert.equal(body.graphics.length, 1);
    assert.equal(body.warnings, undefined);
  });
});

test('persists games without an eligible flyer scorer', async () => {
  let saveCalls = 0;
  const noEligibleScorer = {
    ...payload,
    players: [{ ...payload.players[0], pts: 0 }],
  };
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(_filter, update) {
        saveCalls += 1;
        const savedGame = applyGameUpdate(undefined, update);
        savedGame._id = 'saved-without-scorer';
        return savedGame;
      },
    },
    flyerGenerator: async () => {
      throw new Error('Renderer must not be called');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(noEligibleScorer),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(body.graphics, []);
    assert.match(body.game.gameId, /^marietta-rec-league-/);
    assert.equal(saveCalls, 1);
  });
});

test('returns success for a saved no-flyer game with no media object in the database response', async () => {
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(_filter, update) {
        const savedGame = applyGameUpdate(undefined, update);
        delete savedGame.media;
        savedGame._id = 'saved-without-media';
        return savedGame;
      },
    },
    flyerGenerator: async () => {
      throw new Error('No flyer should be generated for a tier-ineligible player');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        players: [{ ...payload.players[0], pts: 0 }],
      }),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.game._id, 'saved-without-media');
    assert.equal(body.game.status, undefined);
    assert.equal(body.game.media, undefined);
    assert.deepEqual(body.graphics, []);
  });
});

test('returns success for a saved game with no eligible flyer despite ancillary update failures', async () => {
  const noFlyerPayload = {
    ...payload,
    players: [{ ...payload.players[0], pts: 0 }],
    boxScore: [{ ...payload.boxScore[0], PTS: 0 }],
  };
  let saveCalls = 0;
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(_filter, update) {
        saveCalls += 1;
        return applyGameUpdate(undefined, update);
      },
    },
    TeamModel: {
      async findOneAndUpdate() {
        throw new Error('Team update failed');
      },
    },
    PlayerModel: {
      async findOneAndUpdate() {
        throw new Error('Career stats update failed');
      },
      async exists() {
        return null;
      },
    },
    flyerGenerator: async () => {
      throw new Error('No flyer should be generated for a tier-ineligible player');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(noFlyerPayload),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(saveCalls, 1);
    assert.equal(body.game.status, undefined);
    assert.equal(body.game.media, undefined);
    assert.deepEqual(body.graphics, []);
    assert.deepEqual(body.warnings, [
      'The game was saved, but team records could not be updated.',
      'The game was saved, but player career stats could not be updated.',
    ]);
  });
});

test('rendering failure does not turn a successfully saved game into an error', async () => {
  const impressivePayload = {
    ...payload,
    players: [{ ...payload.players[0], pts: 18 }],
    boxScore: [{ ...payload.boxScore[0], PTS: 18 }],
  };
  let renderCalls = 0;
  let savedPayload;
  const app = createTestApp({
    GameModel: {
      async findOneAndUpdate(_filter, update) {
        savedPayload = update.$set;
        return applyGameUpdate(undefined, update);
      },
    },
    flyerGenerator: async () => {
      renderCalls += 1;
      throw new Error('Rendering failed');
    },
  });

  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(impressivePayload),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.game.gameData.players[0].PTS, 18);
    assert.equal(body.game.status, undefined);
    assert.equal(body.game.media, undefined);
    assert.deepEqual(body.graphics, []);
    assert.deepEqual(body.warnings, [
      'The game was saved, but one or more flyer graphics could not be generated.',
    ]);
    assert.equal(renderCalls, 1);
    assert.equal(savedPayload.gameData.players.Marcus.PTS, 18);
  });
});

test('health endpoint is available without a database', async () => {
  const app = createTestApp();
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });

    const missingRoute = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(missingRoute.status, 404);
    assert.deepEqual(await missingRoute.json(), {
      error: { code: 'NOT_FOUND', message: 'Resource not found' },
    });
  });
});

test('echoes valid request IDs and generates safe IDs for invalid or missing values', async () => {
  const app = createTestApp();
  await withServer(app, async (baseUrl) => {
    const suppliedId = 'trace.client-123';
    const suppliedResponse = await fetch(`${baseUrl}/api/health`, {
      headers: { 'x-request-id': suppliedId },
    });
    assert.equal(suppliedResponse.headers.get('x-request-id'), suppliedId);
    assert.equal(suppliedResponse.headers.get('access-control-expose-headers'), 'x-request-id');

    for (const headers of [{}, { 'x-request-id': 'x'.repeat(129) }]) {
      const response = await fetch(`${baseUrl}/api/health`, { headers });
      const requestId = response.headers.get('x-request-id');
      assert.match(requestId, /^[0-9a-f-]{36}$/);
    }
  });
});

test('CORS allows each configured frontend origin and omits headers for other origins', async () => {
  const app = createTestApp({
    corsOrigin: 'https://scorekings.example.com, https://admin.example.com',
  });
  await withServer(app, async (baseUrl) => {
    for (const origin of ['https://scorekings.example.com', 'https://admin.example.com']) {
      const response = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: origin },
      });
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
    }

    const disallowedResponse = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://untrusted.example.com' },
    });
    assert.equal(disallowedResponse.headers.get('access-control-allow-origin'), null);
  });
});

test('malformed JSON returns a 400 JSON error envelope', async () => {
  const app = createTestApp();
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/games/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: {
        code: 'BAD_REQUEST',
        message: 'Request body must contain valid JSON',
      },
    });
  });
});
