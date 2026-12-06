import 'dotenv/config';
import mongoose from 'mongoose';
import Game from '../src/models/Game.js';
import Team from '../src/models/Team.js';
import logger, { serializeError } from '../src/logger.js';

const mongoUri =
  process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/scorekings';

async function removeStoredImages() {
  await mongoose.connect(mongoUri);
  try {
    const [games, teams] = await Promise.all([
      Game.collection.updateMany(
        {},
        {
          $unset: {
            teamLogo: '',
            teamLogoUrl: '',
            imageGeneration: '',
            'media.team': '',
            'media.teamA': '',
            'media.teamB': '',
            'media.players': '',
            'media.imageGeneration': '',
          },
        },
      ),
      Team.collection.updateMany({}, { $unset: { logoUrl: '' } }),
    ]);
    let playerRecordsUpdated = 0;
    const cursor = Game.collection.find(
      { 'gameData.players': { $exists: true } },
      { projection: { _id: 1, 'gameData.players': 1 } },
    );
    for await (const game of cursor) {
      const players = game.gameData?.players;
      let hadImages = false;
      const entries = Array.isArray(players)
        ? players.map((player, index) => [index, player])
        : players && typeof players === 'object'
          ? Object.entries(players)
          : [];
      const safeEntries = entries.map(([key, player]) => {
        if (!player || typeof player !== 'object' || Array.isArray(player)) {
          return [key, player];
        }
        const safePlayer = { ...player };
        if ('photo' in safePlayer || 'photos' in safePlayer) hadImages = true;
        delete safePlayer.photo;
        delete safePlayer.photos;
        return [key, safePlayer];
      });
      if (!hadImages) continue;
      const safePlayers = Array.isArray(players)
        ? safeEntries.map(([, player]) => player)
        : Object.fromEntries(safeEntries);
      const result = await Game.collection.updateOne(
        { _id: game._id },
        { $set: { 'gameData.players': safePlayers } },
      );
      playerRecordsUpdated += result.modifiedCount;
    }
    logger.info(
      {
        gamesUpdated: games.modifiedCount,
        teamsUpdated: teams.modifiedCount,
        playerRecordsUpdated,
      },
      'Removed stored game and team image fields',
    );
  } finally {
    await mongoose.disconnect();
  }
}

removeStoredImages().catch((error) => {
  logger.error({ err: serializeError(error) }, 'Failed to remove stored image fields');
  process.exitCode = 1;
});
