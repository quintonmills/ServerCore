import { unlink } from 'node:fs/promises';
import { validateRasterImageDataUrl } from '../utils/rasterImage.js';
import { validateGamePayload } from '../utils/validateGamePayload.js';
import logger, { serializeError } from '../logger.js';
import { createGamePayload, getPlayerImages } from '../services/gamePayload.js';
import {
  buildClutchTakeawaysInput,
  generateClutchTakeaways as createClutchTakeaways,
} from '../services/clutchTakeaways.js';
import {
  omitStoredImages,
  saveFinalizedGame,
  saveGeneratedMedia,
  updateCareerStats,
  updateTeams,
} from '../services/gamePersistence.js';

function logWarning(error, requestId, message) {
  logger.error({ err: serializeError(error), requestId }, message);
}

function gamePayloadForStorage(payload) {
  if (Array.isArray(payload.players)) return payload;
  const stats = payload.stats;
  return {
    playerId: payload.playerId,
    startedAt: payload.timestamps.startedAt,
    completedAt: payload.timestamps.completedAt,
    players: [{
      id: payload.playerId,
      name: payload.playerName,
      stats,
      pts: stats.PTS,
      reb: stats.REB,
      ast: stats.AST,
      stl: stats.STL,
      blk: stats.BLK,
      to: stats.TOV,
    }],
    events: payload.events,
  };
}

async function validateFlyerImages(players, playerInputs, team) {
  await Promise.all(
    players.flatMap((player) => {
      const input = playerInputs.get(player.id);
      return [
        ...getPlayerImages(input).map((image, index) =>
          validateRasterImageDataUrl(image, `Player ${player.id} photo ${index + 1}`),
        ),
        ...(team.logo ? [validateRasterImageDataUrl(team.logo, 'teamLogo')] : []),
      ];
    }),
  );
}

async function generatePlayerGraphics({
  generateFlyer,
  players,
  playerInputs,
  finalizedGame,
  team,
  imageGeneration,
  publicBaseUrl,
  requestId,
}) {
  return Promise.allSettled(players.map(async (player) => {
    const input = playerInputs.get(player.id);
    const graphic = await generateFlyer(player, finalizedGame, {
      publicBaseUrl,
      playerImages: getPlayerImages(input),
      teamLogoImage: team.logo,
      imageGeneration,
      requestId,
    });
    return {
      playerId: player.id,
      playerName: player.name,
      ...graphic,
    };
  }));
}

async function cleanupGeneratedGraphics(generated, requestId) {
  const cleanupResults = await Promise.allSettled(
    generated.map((graphic) => unlink(graphic.filePath)),
  );
  cleanupResults.forEach((result) => {
    if (result.status === 'rejected') {
      logWarning(
        result.reason,
        requestId,
        'Failed to remove a generated graphic after request failure',
      );
    }
  });
}

async function updateSavedGameRecords({ TeamModel, PlayerModel, team, canonicalPlayers, requestId }) {
  const warnings = [];
  try {
    await updateTeams(TeamModel, team);
  } catch (error) {
    logWarning(error, requestId, 'Failed to update team records after saving a game');
    warnings.push('The game was saved, but team records could not be updated.');
  }
  try {
    await updateCareerStats(PlayerModel, canonicalPlayers);
  } catch (error) {
    logWarning(error, requestId, 'Failed to update player career stats after saving a game');
    warnings.push('The game was saved, but player career stats could not be updated.');
  }
  return warnings;
}

export function createGameController({
  GameModel,
  PlayerModel,
  TeamModel,
  generateFlyer,
  generateClutchTakeaways = createClutchTakeaways,
  publicBaseUrl,
}) {
  return async function finalizeGame(request, response, next) {
    const errors = validateGamePayload(request.body);
    if (errors.length > 0) {
      const invalidImage = errors.some((error) => error.includes('.photo') || error.includes('.logo'));
      response.status(400).json({
        error: {
          code: invalidImage ? 'INVALID_IMAGE_ASSET' : 'VALIDATION_ERROR',
          message: invalidImage ? 'One or more uploaded images are invalid' : 'Invalid game payload',
          details: errors,
        },
      });
      return;
    }

    const singlePlayerTakeaway = !Array.isArray(request.body.players);
    const {
      gamePayload,
      canonicalPlayers,
      imageGeneration,
      playerInputs,
      players,
      team,
    } = createGamePayload(gamePayloadForStorage(request.body));
    const generated = [];

    if (singlePlayerTakeaway || request.body.analysisMode === 'nil_agent_outreach') {
      try {
        const takeaways = await Promise.all(canonicalPlayers.map(async (player) => {
          const {
            id,
            name,
            jersey,
            PTS,
            REB,
            AST,
            STL,
            BLK,
            TOV,
            ...playerAttributes
          } = player;
          const canonicalStats = Object.fromEntries(
            Object.entries(playerAttributes).filter(([field]) =>
              !['firstName', 'lastName', 'team', 'teamId', 'topPerformer'].includes(field)),
          );
          const playerStats = { PTS, REB, AST, STL, BLK, TOV, ...canonicalStats };
          const stats = singlePlayerTakeaway ? request.body.stats : playerStats;
          const generatedTakeaways = await generateClutchTakeaways({
            ...buildClutchTakeawaysInput(request.body, player.id),
            playerId: player.id,
            playerName: player.name,
            stats,
            game: {
              location: request.body.location,
              startedAt: request.body.timestamps?.startedAt || request.body.startedAt,
              completedAt: request.body.timestamps?.completedAt || request.body.completedAt,
            },
            player: {
              id,
              name,
              jersey,
              ...playerStats,
              pts: PTS,
              reb: REB,
              ast: AST,
              stl: STL,
              blk: BLK,
              to: TOV,
            },
          });
          return {
            playerId: player.id,
            playerName: player.name,
            ...generatedTakeaways,
          };
        }));
        const finalizedGame = await saveFinalizedGame(GameModel, gamePayload);
        if (!finalizedGame) throw new Error('The finalized game could not be saved');
        const warnings = await updateSavedGameRecords({
          TeamModel,
          PlayerModel,
          team,
          canonicalPlayers,
          requestId: request.id,
        });
        response.status(200).json({
          game: omitStoredImages(finalizedGame),
          takeaways,
          ...(warnings.length > 0 ? { warnings: [...new Set(warnings)] } : {}),
        });
      } catch (error) {
        next(error);
      }
      return;
    }

    try {
      await validateFlyerImages(players, playerInputs, team);

      let finalizedGame = await saveFinalizedGame(GameModel, gamePayload);
      if (!finalizedGame) throw new Error('The finalized game could not be saved');
      const warnings = await updateSavedGameRecords({
        TeamModel,
        PlayerModel,
        team,
        canonicalPlayers,
        requestId: request.id,
      });

      const generationResults = await generatePlayerGraphics({
        generateFlyer,
        players,
        playerInputs,
        finalizedGame,
        team,
        imageGeneration,
        publicBaseUrl,
        requestId: request.id,
      });
      for (const result of generationResults) {
        if (result.status === 'fulfilled') {
          generated.push(result.value);
        } else {
          logWarning(result.reason, request.id, 'Failed to generate a game flyer');
          warnings.push('The game was saved, but one or more flyer graphics could not be generated.');
        }
      }

      if (generated.length > 0) {
        try {
          const updatedGame = await saveGeneratedMedia(
            GameModel,
            gamePayload.idempotencyKey,
            generated,
          );
          if (updatedGame) {
            finalizedGame = updatedGame;
          } else {
            throw new Error('The finalized game could not be updated with generated media');
          }
        } catch (error) {
          logWarning(error, request.id, 'Failed to save generated flyer links');
          warnings.push('The game was saved, but flyer links could not be recorded.');
        }
      }

      response.status(200).json({
        game: omitStoredImages(finalizedGame),
        graphics: generated,
        ...(warnings.length > 0 ? { warnings: [...new Set(warnings)] } : {}),
      });
    } catch (error) {
      await cleanupGeneratedGraphics(generated, request.id);
      next(error);
    }
  };
}
