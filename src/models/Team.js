import mongoose from 'mongoose';

const teamSchema = new mongoose.Schema(
  {
    teamId: { type: String, required: true, maxlength: 100 },
    name: { type: String, required: true, maxlength: 200 },
  },
  { timestamps: true, versionKey: false },
);

teamSchema.index({ teamId: 1 }, { unique: true });

export default mongoose.model('Team', teamSchema);
