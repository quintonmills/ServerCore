# ScoreKings Server Core

Express API for saving finalized ScoreKings basketball games in MongoDB, rendering shareable player stat cards, and generating NIL outreach takeaways.

## Requirements

- Node.js 22 or newer (an actively supported Node.js LTS release)
- npm
- MongoDB 7 or newer, running locally or reachable at a configured URI

## Install and configure

For a production deployment using Docker and MongoDB Atlas, see [DEPLOYMENT.md](./DEPLOYMENT.md).

```sh
npm install
cp .env.example .env
```

Set the values in `.env`:

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | HTTP port | `5000` |
| `LOG_LEVEL` | Structured log threshold (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, or `silent`) | `info` |
| `MONGO_URI` | MongoDB connection string | `mongodb://127.0.0.1:27017/scorekings` |
| `MONGODB_URI` | Legacy alias for `MONGO_URI` | Unset |
| `CORS_ORIGIN` | Allowed browser origin | `*` if unset |
| `PUBLIC_BASE_URL` | Base URL used in returned graphic links | `http://localhost:<PORT>` |
| `OPENAI_API_KEY` | API key used for OpenAI generation | Required for takeaway or legacy flyer generation |
| `OPENAI_IMAGE_MODEL` | OpenAI image-edit model for legacy flyer requests | `gpt-image-2.5-sunburst` |
| `FLYER_STYLE_REFERENCE_PATH` | Optional style reference for legacy flyer requests | Bundled `assets/flyer-style-reference.png` |

For a MongoDB Atlas deployment, set `MONGO_URI` to the Atlas connection string provided for your cluster. `MONGODB_URI` remains supported as a legacy alias. Keep credentials in the environment file or deployment secret store, not in source control. To start the API and MongoDB locally using Docker Compose:

```sh
npm run docker:up
```

The API is available at `http://localhost:5000`. The MongoDB data is kept in a named Docker volume when the stack is stopped with `npm run docker:down`. To run the API directly with nodemon instead, start only MongoDB with `npm run docker:db:up`, then use `npm run dev`.

For local development outside Docker Compose, the API defaults to `mongodb://127.0.0.1:27017/scorekings`. Set `MONGO_URI` to override it, then start the API after MongoDB is available:

```sh
npm start
```

The server waits for a successful MongoDB connection before it starts accepting HTTP requests. A connection or configuration error is logged and exits with a non-zero status.

Application and HTTP request logs are newline-delimited JSON. Each request receives an `x-request-id` response header; a valid supplied ID is preserved, otherwise the server generates one. The ID is included in request and error logs and is exposed to browser clients through CORS.

## Scripts

- `npm start` — start the API
- `npm run dev` — start with automatic restarts using nodemon
- `npm test` — run validation, player-selection, and route tests (no MongoDB required)
- `npm run test:watch` — rerun tests as files change
- `npm run test:coverage` — run tests with Node.js coverage reporting
- `npm run lint` — check JavaScript with ESLint
- `npm run format` — format JavaScript source, tests, and scripts with Prettier
- `npm run format:check` — check formatting without changing files
- `npm run docker:up` / `npm run docker:down` — start or stop the local API and MongoDB stack
- `npm run docker:logs` — follow local container logs
- `npm run docker:db:up` / `npm run docker:db:down` — start or stop only local MongoDB

## API

### Health check

`GET /api/health` returns:

```json
{ "status": "ok" }
```

### Finalize a game

`POST /api/games/finalize` accepts the lean single-player NIL payload below or the legacy full-game payload. The lean contract does not require a `gameId`, `idempotencyKey`, team data, or an `analysisMode`; the server generates internal persistence identifiers. Event records belong to the top-level player and must not include per-event player IDs, score margins, or resulting scores.

```json
{
  "playerId": "p1",
  "playerName": "Nuke",
  "stats": {
    "PTS": 5,
    "REB": 0,
    "AST": 1,
    "STL": 0,
    "BLK": 1,
    "TOV": 0
  },
  "events": [
    {
      "period": "Q1",
      "action": "PTS_3",
      "points": 3,
      "timestamp": "2026-12-02T21:39:56.094Z",
      "gameClockSeconds": 1
    },
    {
      "period": "Q1",
      "action": "BLK",
      "points": 0,
      "timestamp": "2026-12-02T21:50:08.541Z",
      "gameClockSeconds": 581
    }
  ],
  "timestamps": {
    "startedAt": "2026-12-02T21:39:44.455Z",
    "completedAt": "2026-12-02T21:50:08.957Z"
  }
}
```

The legacy full-game form remains available for multi-player requests and flyer generation:

```json
{
  "gameId": "game-101",
  "idempotencyKey": "finalize-game-101",
  "analysisMode": "nil_agent_outreach",
  "location": "Marietta Rec League",
  "teamName": "Red Team",
  "players": [
    {
      "id": "p1",
      "team": "Team A",
      "jersey": "3",
      "name": "Marcus",
      "pts": 14,
      "reb": 5,
      "ast": 3,
      "topPerformer": false,
      "stl": 1,
      "blk": 0,
      "to": 2
    }
  ],
  "startedAt": "2026-10-21T11:00:00.000Z",
  "completedAt": "2026-10-21T12:00:00.000Z",
  "events": [
    {
      "period": "Q1",
      "playerId": "p1",
      "action": "PTS_2",
      "timestamp": "2026-10-21T11:03:00.000Z",
      "resultingScore": { "teamA": 2, "teamB": 0 }
    }
  ],
  "metadata": {
    "periodDurationSeconds": 600
  }
}
```

For legacy NIL analysis, set `analysisMode` to `nil_agent_outreach`; the full five-player lineup is supported. The lean form always analyzes its one top-level player. Legacy requests without `analysisMode` may still include image inputs to generate flyer graphics, but uploaded image data and image-generation settings are not persisted. `topPerformer` remains an optional boolean for legacy flyer selection. Older clients may submit `boxScore`; its stats are merged into the matching player and no separate box-score field is stored. Stats can use uppercase or lowercase keys. Legacy event properties remain accepted for older clients, but they are not used as takeaway evidence for team outcomes or score margins. Optional `metadata` can provide timer context but is not stored. `location` is used to create a readable game ID but is not stored. `teamId` values identify corresponding Team and Player records. When team data is supplied, the team name and roster are stored under `gameData`; lifecycle dates are stored under `timestamps`. In MongoDB and API responses, events are stored as arrays, preserving repeated actions as separate entries. The API limits the complete stored game payload to 14 MB to stay safely below MongoDB's 16 MB document limit. Legacy two-team requests remain accepted. The game record omits `location`, `status`, `metadata`, and `media`.

The lean form and legacy NIL mode return one result per analyzed player with exactly three takeaway fields: `clutchProduction`, `trackedPlayContext`, and `leverageAngle`. The clutch slicer uses period, clock/elapsed fields, and timestamps; it does not infer clutch status from score margins or team outcomes. The prompt asks the generator to use tracked actions and counts only and return `null` for unsupported angles; the server validates the response shape without content-based claim rejection. NIL mode does not generate flyer graphics. Omitting `analysisMode` from a legacy full-game payload keeps the legacy graphics behavior.

Example response in takeaway mode:

```json
{
  "takeaways": [
    {
      "playerId": "p1",
      "playerName": "Marcus",
      "clutchProduction": "Recorded scoring late in Q1.",
      "trackedPlayContext": null,
      "leverageAngle": "The tracked performance supports a focused NIL discussion."
    }
  ]
}
```

For requests without `analysisMode`, the API returns `200 OK` with the upserted game and a `graphics` array containing zero to five generated flyers. Each graphic includes its player's ID and name, generated file path, public preview URL, and stable download URL:

```json
{
  "game": {
    "_id": "671000000000000000000001",
    "gameId": "marietta-rec-league-20261021-110000000Z",
    "idempotencyKey": "game-101",
    "timestamps": {
      "startedAt": "2026-10-21T11:00:00.000Z",
      "completedAt": "2026-10-21T12:00:00.000Z",
      "createdAt": "2026-10-21T12:00:00.000Z",
      "updatedAt": "2026-10-21T12:00:00.000Z"
    },
    "gameData": {
      "teamName": "Red Team",
      "players": [
        {
          "id": "p1",
          "teamId": "red-team",
          "team": "Team A",
          "jersey": "3",
          "name": "Marcus",
          "PTS": 14,
          "REB": 5,
          "AST": 3,
          "STL": 1,
          "BLK": 0,
          "TOV": 2,
          "MIN": 0,
          "FG": 0,
          "FGA": 0,
          "FG3": 0,
          "FG3A": 0,
          "FT": 0,
          "FTA": 0,
          "OREB": 0,
          "DREB": 0,
          "PF": 0,
          "PLUS_MINUS": 0
        }
      ],
      "events": [
        { "type": "shot_made", "period": 1, "playerId": "p1", "points": 2 }
      ]
    }
  },
  "graphics": [
    {
      "playerId": "p1",
      "playerName": "Marcus",
      "filePath": "/path/to/server-core/output/marietta-rec-league-20261021-110000000Z-p1-<unique-id>.jpg",
      "publicUrl": "https://scorekings-api.example.com/output/marietta-rec-league-20261021-110000000Z-p1-<unique-id>.jpg",
      "downloadUrl": "https://scorekings-api.example.com/api/games/flyers/marietta-rec-league-20261021-110000000Z-p1-<unique-id>.jpg/download"
    }
  ]
}
```

`publicUrl` previews the JPEG. `downloadUrl` is a QR-code-friendly HTTPS endpoint that serves the same JPEG with `Content-Disposition: attachment`; it does not expire while the flyer remains in storage. Configure `PUBLIC_BASE_URL` as the externally reachable HTTPS API origin and use durable storage for `output/` so downloads remain available after restarts and redeployments. If there are no eligible scorers with the required flyer assets, finalization still saves the game and returns an empty `graphics` array.

Every valid finalization uses `idempotencyKey` as an atomic upsert key: sending it again updates that game rather than creating a duplicate. If omitted, `idempotencyKey` defaults to `gameId`. A unique sparse MongoDB index enforces this behavior; `gameId` itself is not unique, so submissions with different idempotency keys do not collide. On startup, the API removes the legacy unique `gameId_1` index if it exists. Player career totals (`pts`, `reb`, `ast`, `stl`, `blk`, `to`, and `gamesPlayed`) are updated atomically with `$inc` for every finalize request; repeated finalizations increment them again. Team and player records are upserted when team/player IDs are supplied. The response is `200 OK` for both first and repeated finalizations.

Input is validated before persistence or rendering. Invalid fields, unexpected keys (including filesystem paths), unsupported player team values, non-numeric or negative stats, and malformed JSON return a `400` JSON error. The current client sends `teamName` and an optional `teamLogo`; legacy team-object payloads remain accepted during migration. For example:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid game payload",
    "details": ["players[0].team must be \"Team A\" or \"Team B\""]
  }
}
```

If persistence or rendering fails, the API returns an error and never reports success. Persistence happens before rendering; therefore, on a rendering failure the saved game remains, and a repeated request can retry generation. Files already created during that failed request are removed where possible; cleanup failures are logged. Older cards from earlier successful requests are not automatically pruned.

## Stat cards

In legacy graphics mode, for each of the five highest-ranked players with an impressive stat line and the required photos and team logo, the API sends a flyer example, player photos, and team logo to OpenAI's image-edit endpoint in parallel using `OPENAI_IMAGE_MODEL` (defaults to `gpt-image-2.5-sunburst`). By default, the example is `assets/flyer-style-reference.png`; set `FLYER_STYLE_REFERENCE_PATH` to use another PNG, JPEG, or WebP image. The example guides the gritty monochrome sports-editorial look, torn-paper texture, bold condensed typography, and dramatic contrast. Its athlete, text, logo, and exact layout are not copied. Each prompt requests one accurate, gender-inclusive head-and-shoulders portrait based on that player's submitted photos and does not request a full-body depiction.

The featured stat is REBOUNDS for a rebound double-double (10+ rebounds and either 10+ points or 10+ assists) when points are below 18; otherwise it is POINTS. Only that selected stat and its amount are requested as flyer text.

Single-game stats deterministically set the visual tier before the prompt is sent:

| Tier | Qualification | Visual treatment |
| --- | --- | --- |
| Tier 1 — Standard Run | Does not meet a higher-tier threshold | Baseline composition, neutral lighting, high-contrast dark text, and subtle grid lines |
| Tier 2 — En Fuego | 12+ points, 6+ assists, or a double-double in points/rebounds/assists | Dark-mode overlay, neon-lime (`#CCFF00`) diagonal accents, motion-blur highlights, and a STAT BREAKOUT badge |
| Tier 3 — King of the Court | 18+ points or `topPerformer: true` | Obsidian canvas (`#050505`), chrome/gold text, subtle crown motifs, and dynamic magazine-cover border breaks |

Tier 3 takes precedence when a player qualifies for multiple tiers. Ranking remains points, then rebounds, then assists, descending; ties retain incoming player order. OpenAI generates the complete flyer image, which the backend saves directly without local image composition. Uploaded player photos and team logos used for legacy generation are not stored with the game; generated JPEGs are written to `output/` (ignored by git) and served at `/output/<filename>` for preview and `/api/games/flyers/<filename>/download` as an attachment. Generated flyer details are returned in the top-level `graphics` response array but are not stored in the game document. Set `PUBLIC_BASE_URL` to the externally reachable HTTPS API origin.

Because the full flyer typography and logo placement are generated by an image model, text, statistics, and logos may not render perfectly every time. Review generated flyers before sharing them when exact typography or score accuracy is essential.

Flyers are generated for up to five highest-ranked players who meet at least the adjusted Rec League Tier 2 stat threshold (12+ points, 6+ assists, a double-double, or `topPerformer: true`). Selection is centralized in `src/services/selectPlayersForCards.js` and ranks qualifying players by points, then rebounds, then assists, descending. Ties after assists retain their incoming player order. All players' stats are still persisted even when they do not qualify for a flyer.

## Tests

```sh
npm test
```

The route tests inject a lightweight persistence implementation and a graphics stub, so they do not connect to MongoDB or write generated images.
