const mongoose = require("mongoose");

const oauthStateSchema = new mongoose.Schema({
    stateHash: { type: String, required: true, unique: true },
    linkingUserId: { type: mongoose.Schema.Types.ObjectId, default: null },
    expiresAt: { type: Date, required: true, expires: 0 }
}, { timestamps: true });

module.exports = mongoose.models.OAuthState ||
    mongoose.model("OAuthState", oauthStateSchema);
