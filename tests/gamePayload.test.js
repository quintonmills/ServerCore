import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGamePayload,
  getCanonicalPlayers,
} from '../src/services/gamePayload.js';

test('canonicalizes players when the game has no optional team', () => {
  const [player] = getCanonicalPlayers({
    players: [{ id: 'p1', name: 'Jordan Example', pts: 12 }],
  });

  assert.equal(player.id, 'p1');
  assert.equal(player.name, 'Jordan Example');
  assert.equal(player.teamId, undefined);
});

test('creates a lean game payload without location, status, metadata, or media', () => {
  const { gamePayload, team } = createGamePayload({
    gameId: 'game-1',
    players: [],
    startedAt: '2026-01-02T03:04:05Z',
  });

  assert.equal(team, undefined);
  assert.equal(gamePayload.gameId, 'game-20260102-030405000Z');
  assert.equal('location' in gamePayload, false);
  assert.equal('status' in gamePayload, false);
  assert.equal('metadata' in gamePayload, false);
  assert.equal('media' in gamePayload, false);
});
