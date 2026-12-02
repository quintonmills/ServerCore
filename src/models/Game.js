import mongoose from 'mongoose';

const playByPlayEventSchema = new mongoose.Schema(
  {
    period: { type: mongoose.Schema.Types.Mixed },
    playerId: { type: String, maxlength: 100 },
    action: { type: String, maxlength: 100 },
    timestamp: { type: Date },
    resultingScore: {
      teamA: { type: Number, min: 0 },
      teamB: { type: Number, min: 0 },
    },
  },
  { strict: false },
);

const generatedMediaSchema = new mongoose.Schema(
  {
    type: { type: String, required: true, maxlength: 100 },
    playerId: { type: String, maxlength: 100 },
    publicUrl: { type: String, required: true, maxlength: 2048 },
    downloadUrl: { type: String, required: true, maxlength: 2048 },
    generatedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const gameSchema = new mongoose.Schema(
  {
    gameId: { type: String, required: true, maxlength: 100 },
    idempotencyKey: { type: String, maxlength: 100 },
    location: { type: String, required: true, maxlength: 200 },
    status: {
      type: String,
      enum: ['IN_PROGRESS', 'COMPLETED'],
      default: 'COMPLETED',
    },
    timestamps: {
      startedAt: { type: Date },
      completedAt: { type: Date },
      createdAt: { type: Date, required: true },
      updatedAt: { type: Date, required: true },
    },
    gameData: {
      teamName: { type: String, required: true, maxlength: 200 },
      players: { type: mongoose.Schema.Types.Mixed, required: true },
      events: { type: Map, of: playByPlayEventSchema, default: () => new Map() },
    },
    media: {
      generatedMedia: { type: [generatedMediaSchema], default: [] },
    },
    metadata: {
      testMode: { type: Boolean, default: false },
      verifiedForLicensing: { type: Boolean, default: false },
      period: { type: mongoose.Schema.Types.Mixed },
      quarter: { type: mongoose.Schema.Types.Mixed },
      elapsedSeconds: { type: Number, min: 0 },
      elapsedSecondsInPeriod: { type: Number, min: 0 },
      timerSeconds: { type: Number, min: 0 },
      secondsElapsed: { type: Number, min: 0 },
      gameClockSeconds: { type: Number, min: 0 },
      secondsRemainingInPeriod: { type: Number, min: 0 },
      clockSecondsRemaining: { type: Number, min: 0 },
      periodDurationSeconds: { type: Number, min: 0 },
      quarterDurationSeconds: { type: Number, min: 0 },
      periodLengthSeconds: { type: Number, min: 0 },
      periodDurationMinutes: { type: Number, min: 0 },
      quarterDurationMinutes: { type: Number, min: 0 },
      periodLengthMinutes: { type: Number, min: 0 },
      gameStartedAt: { type: Date },
      gameCompletedAt: { type: Date },
      endedAt: { type: Date },
      periodStartedAt: { type: Date },
      periodStartTimestamp: { type: Date },
      timerUpdatedAt: { type: Date },
      clockUpdatedAt: { type: Date },
    },
  },
  { timestamps: false, versionKey: false },
);

gameSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

export default mongoose.model('Game', gameSchema);
