import { normalizePlayerStats } from '../utils/playerStats.js';

function isDuplicateKeyError(error) {
  return error?.code === 11000;
}

export function omitStoredImages(game) {
  const safeGame = typeof game.toObject === 'function' ? game.toObject() : { ...game };
  delete safeGame.imageGeneration;
  delete safeGame.teamLogo;
  delete safeGame.teamLogoUrl;
  delete safeGame.location;
  delete safeGame.status;
  delete safeGame.metadata;
  delete safeGame.generatedMedia;
  delete safeGame.media;
  if (safeGame.gameData?.players) {
    const storedPlayers = safeGame.gameData.players;
    const players = Array.isArray(storedPlayers)
      ? storedPlayers
      : storedPlayers instanceof Map
        ? [...storedPlayers.values()]
        : Object.values(storedPlayers);
    safeGame.gameData = {
      ...safeGame.gameData,
      players: players.map((player) => {
        const safePlayer = { ...player };
        delete safePlayer.photo;
        delete safePlayer.photos;
        return safePlayer;
      }),
    };
  }
  if (safeGame.gameData?.events && !Array.isArray(safeGame.gameData.events)) {
    const events =
      safeGame.gameData.events instanceof Map
        ? [...safeGame.gameData.events.values()]
        : Object.values(safeGame.gameData.events);
    safeGame.gameData = { ...safeGame.gameData, events };
  }
  return safeGame;
}

export async function saveFinalizedGame(GameModel, payload) {
  const { gameId, timestamps, ...setPayload } = payload;
  const $set = {
    ...setPayload,
    'timestamps.updatedAt': timestamps.updatedAt,
  };
  if (timestamps.startedAt !== undefined) {
    $set['timestamps.startedAt'] = timestamps.startedAt;
  }
  if (timestamps.completedAt !== undefined) {
    $set['timestamps.completedAt'] = timestamps.completedAt;
  }
  const update = {
    $set,
    $unset: {
      location: '',
      status: '',
      metadata: '',
      media: '',
      imageGeneration: '',
      teamLogo: '',
      teamLogoUrl: '',
    },
    $setOnInsert: {
      gameId,
      'timestamps.createdAt': timestamps.createdAt,
    },
  };
  try {
    return await GameModel.findOneAndUpdate({ idempotencyKey: payload.idempotencyKey }, update, {
      new: true,
      upsert: true,
      runValidators: true,
      setDefaultsOnInsert: true,
      strict: false,
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;

    const finalizedGame = await GameModel.findOneAndUpdate(
      { idempotencyKey: payload.idempotencyKey },
      { $set, $unset: update.$unset },
      { new: true, runValidators: true, strict: false },
    );
    if (!finalizedGame) throw error;
    return finalizedGame;
  }
}

export async function updateCareerStats(PlayerModel, players) {
  for (const player of players) {
    const stats = normalizePlayerStats(player);
    const increment = {
      'careerStats.pts': stats.PTS,
      'careerStats.reb': stats.REB,
      'careerStats.ast': stats.AST,
      'careerStats.stl': stats.STL,
      'careerStats.blk': stats.BLK,
      'careerStats.to': stats.TOV,
      'careerStats.gamesPlayed': 1,
    };
    await PlayerModel.findOneAndUpdate(
      { playerId: player.id },
      {
        $set: {
          firstName: player.firstName,
          lastName: player.lastName,
          ...(player.jersey ? { jersey: player.jersey } : {}),
          ...(player.teamId ? { teamId: player.teamId } : {}),
        },
        $setOnInsert: { playerId: player.id },
        $inc: increment,
      },
      {
        upsert: true,
        new: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    );
  }
}

export async function updateTeams(TeamModel, team) {
  if (!team?.teamId) return;
  await TeamModel.findOneAndUpdate(
    { teamId: team.teamId },
    { $set: { name: team.name }, $unset: { logoUrl: '' } },
    {
      upsert: true,
      new: true,
      runValidators: true,
      setDefaultsOnInsert: true,
      strict: false,
    },
  );
}
