
const User = require("../models/User");

const listUsers = async (req, res) => {
    try {
        const page = Math.min(Math.max(Number.parseInt(req.query.page, 10) || 1, 1), 1000);
        const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 100);
        const search = typeof req.query.search === "string"
            ? req.query.search.trim().slice(0, 100)
            : "";

        const filter = { deletedAt: null };
        if (search) {
            const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            filter.$or = [
                { name: { $regex: safeSearch, $options: "i" } },
                { email: { $regex: safeSearch, $options: "i" } }
            ];
        }

        const [users, total] = await Promise.all([
            User.find(filter)
                .select("_id name email role banned bannedAt emailVerified createdAt")
                .sort({ createdAt: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .lean(),
            User.countDocuments(filter)
        ]);

        return res.status(200).json({
            users: users.map((user) => ({
                id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                banned: user.banned === true,
                bannedAt: user.bannedAt,
                emailVerified: user.emailVerified === true,
                createdAt: user.createdAt
            })),
            pagination: {
                page,
                limit,
                total,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error("List users error:", error);
        return res.status(500).json({ message: "Server error" });
    }
};

// Ban a user
const banUser = async (req, res) => {
    try {
        const { userId } = req.params;

        if (userId === req.user.id) {
            return res.status(400).json({
                message: "You cannot ban your own account"
            });
        }

        const user = await User.findById(userId);

        if (!user || user.deletedAt) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        if (user.role === "admin") {
            return res.status(403).json({
                message: "Admin accounts cannot be banned through this endpoint"
            });
        }

        if (user.banned === true) {
            return res.status(200).json({
                message: "User is already banned"
            });
        }

        user.banned = true;
        user.bannedAt = new Date();

        // Revoke existing tokens/sessions that use tokenVersion.
        user.tokenVersion = (user.tokenVersion || 0) + 1;
        user.refreshTokenHash = null;
        user.refreshTokenExpiresAt = null;

        await user.save();

        return res.status(200).json({
            message: "User banned successfully",
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                banned: user.banned,
                bannedAt: user.bannedAt
            }
        });
    } catch (error) {
        console.error("Ban user error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

// Unban a user
const unbanUser = async (req, res) => {
    try {
        const { userId } = req.params;

        const user = await User.findById(userId);

        if (!user || user.deletedAt) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        if (user.banned !== true) {
            return res.status(200).json({
                message: "User is not banned"
            });
        }

        user.banned = false;
        user.bannedAt = null;

        await user.save();

        return res.status(200).json({
            message: "User unbanned successfully",
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                banned: user.banned,
                bannedAt: user.bannedAt
            }
        });
    } catch (error) {
        console.error("Unban user error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

module.exports = {
    listUsers,
    banUser,
    unbanUser
};
