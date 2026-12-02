import cors from 'cors';
import express from 'express';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Game from './models/Game.js';
import Player from './models/Player.js';
import Team from './models/Team.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { generateFlyer } from './services/generateFlyer.js';
import { generateClutchTakeaways } from './services/clutchTakeaways.js';
import { createGameRouter } from './routes/gameRoutes.js';

const outputDirectory = fileURLToPath(new URL('../output/', import.meta.url));

export function createApp({
  GameModel = Game,
  PlayerModel = Player,
  TeamModel = Team,
  flyerGenerator = generateFlyer,
  clutchTakeawayGenerator = generateClutchTakeaways,
  corsOrigin = process.env.CORS_ORIGIN || '*',
  publicBaseUrl = process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 5000}`,
} = {}) {
  mkdirSync(outputDirectory, { recursive: true });

  const app = express();
  app.use(requestLogger);
  const allowedOrigins =
    corsOrigin === '*'
      ? '*'
      : (Array.isArray(corsOrigin) ? corsOrigin : corsOrigin.split(','))
          .map((origin) => origin.trim())
          .filter(Boolean);
  app.use(cors({ origin: allowedOrigins, exposedHeaders: ['x-request-id'] }));
  app.use(express.json({ limit: '35mb' }));
  app.use('/output', express.static(path.resolve(outputDirectory), { fallthrough: false }));
  app.get('/api/games/flyers/:filename/download', (request, response, next) => {
    const { filename } = request.params;
    if (!/^[a-zA-Z0-9_-]+\.jpg$/.test(filename)) {
      const error = new Error('Resource not found');
      error.status = 404;
      next(error);
      return;
    }

    response.type('image/jpeg');
    response.attachment(filename);
    response.sendFile(filename, { root: outputDirectory }, next);
  });
  app.get('/api/health', (request, response) => response.json({ status: 'ok' }));
  app.use(
    '/api/games',
    createGameRouter({
      GameModel,
      PlayerModel,
      TeamModel,
      generateFlyer: flyerGenerator,
      generateClutchTakeaways: clutchTakeawayGenerator,
      publicBaseUrl,
    }),
  );
  app.use((request, response, next) => {
    const error = new Error('Resource not found');
    error.status = 404;
    next(error);
  });
  app.use(errorHandler);
  return app;
}
