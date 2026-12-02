import { normalizePlayerStats } from '../utils/playerStats.js';

function isDuplicateKeyError(error) {
  return error?.code === 11000;
}

export function omitStoredImages(game) {
  const safeGame = typeof game.toObject === 'function' ? game.toObject() : { ...game };
  delete safeGame.imageGeneration;
  delete safeGame.teamLogo;
  delete safeGame.teamLogoUrl;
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
    const events = safeGame.gameData.events instanceof Map
      ? [...safeGame.gameData.events.values()]
      : Object.values(safeGame.gameData.events);
    safeGame.gameData = { ...safeGame.gameData, events };
  }
  if (!safeGame.media || typeof safeGame.media !== 'object') return safeGame;

  safeGame.media = { ...safeGame.media };
  delete safeGame.media.team;
  delete safeGame.media.teamA;
  delete safeGame.media.teamB;
  delete safeGame.media.players;
  delete safeGame.media.imageGeneration;
  return safeGame;
}

export async function saveFinalizedGame(GameModel, payload) {
  const { gameId, timestamps, ...setPayload } = payload;
  const gameFields = { ...setPayload };
  delete gameFields.media;
  delete gameFields.imageGeneration;
  const $set = {
    ...gameFields,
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
      'media.teamA': '',
      'media.teamB': '',
      'media.team': '',
      'media.players': '',
      'media.imageGeneration': '',
      imageGeneration: '',
    },
    $setOnInsert: {
      gameId,
      'timestamps.createdAt': timestamps.createdAt,
      'media.generatedMedia': payload.media?.generatedMedia || [],
    },
  };
  try {
    return await GameModel.findOneAndUpdate(
      { idempotencyKey: payload.idempotencyKey },
      update,
      {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
        strict: false,
      },
    );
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
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );
  }
}

export async function updateTeams(TeamModel, team) {
  if (!team?.teamId) return;
  await TeamModel.findOneAndUpdate(
    { teamId: team.teamId },
    { $set: { name: team.name }, $unset: { logoUrl: '' } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true, strict: false },
  );
}

export async function saveGeneratedMedia(GameModel, idempotencyKey, generated) {
  return GameModel.findOneAndUpdate(
    { idempotencyKey },
    {
      $push: {
        'media.generatedMedia': {
          $each: generated.map((graphic) => ({
            type: 'flyer',
            playerId: graphic.playerId,
            publicUrl: graphic.publicUrl,
            downloadUrl: graphic.downloadUrl,
          })),
        },
      },
    },
    { new: true, runValidators: true },
  );
}
