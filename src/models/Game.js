import mongoose from 'mongoose';

const gameSchema = new mongoose.Schema(
  {
    gameId: { type: String, required: true, maxlength: 100 },
    idempotencyKey: { type: String, maxlength: 100 },
    timestamps: {
      startedAt: { type: Date },
      completedAt: { type: Date },
      createdAt: { type: Date, required: true },
      updatedAt: { type: Date, required: true },
    },
    gameData: {
      teamName: { type: String, maxlength: 200 },
      players: { type: mongoose.Schema.Types.Mixed, required: true },
      events: { type: mongoose.Schema.Types.Mixed, default: [] },
    },
  },
  { timestamps: false, versionKey: false },
);

gameSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

export default mongoose.model('Game', gameSchema);
