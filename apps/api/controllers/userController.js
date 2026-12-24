const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const skillTaxonomy = require("../utils/skillTaxonomy");
const { updateProfileSchema, updateSkillsSchema} = require("../validators/userValidator");
const cloudinary = require("../config/cloudinary");
const { hasAllowedImageSignature, stripImageMetadata } = require("../utils/imageValidation");
const {
    accessCookieOptions,
    refreshCookieOptions
} = require("../utils/cookieUtils");
const Registration = require("../models/Registration");
const Hackathon = require("../models/Hackathon");
const { suspendUserSideEffects } = require("../utils/accountErasure");
const logger = require("../src/utils/logger");
const {
    PROMOTION_CONSENT_NOTICE_VERSION,
    hasCurrentPromotionConsent
} = require("../src/utils/promotionConsent");

function logUserOperationFailure(operation, error) {
    logger.error(
        { operation, errorType: error?.name || "Error" },
        "User operation failed"
    );
}

function hasControlCharacters(value) {
    return [...value].some((character) => {
        const code = character.charCodeAt(0);
        return code <= 31 || code === 127;
    });
}

function cloudinaryConfigured() {
    const config = cloudinary.config();
    return Boolean(config.cloud_name && config.api_key && config.api_secret);
}

const DEFAULT_LINKS = Object.freeze({
    github: "",
    linkedin: "",
    portfolio: ""
});

function plainObject(value) {
    if (!value) {
        return {};
    }

    if (typeof value.toObject === "function") {
        return value.toObject();
    }

    return value;
}

function serializeLinks(links) {
    const source = plainObject(links) || {};

    return {
        github: typeof source.github === "string" ? source.github : "",
        linkedin: typeof source.linkedin === "string" ? source.linkedin : "",
        portfolio: typeof source.portfolio === "string" ? source.portfolio : ""
    };
}

function serializePastHackathons(pastHackathons) {
    if (!Array.isArray(pastHackathons)) {
        return [];
    }

    return pastHackathons.map((entry) => {
        const source = plainObject(entry) || {};

        return {
            name: typeof source.name === "string" ? source.name : "",
            year: typeof source.year === "string" ? source.year : "",
            projectUrl: typeof source.projectUrl === "string" ? source.projectUrl : ""
        };
    });
}

function serializeSkillProficiency(skillProficiency) {
    const source = plainObject(skillProficiency);

    if (!source || typeof source !== "object" || Array.isArray(source)) {
        return {};
    }

    return { ...source };
}

function pruneSkillProficiency(user, skills) {
    const allowed = new Set(Array.isArray(skills) ? skills : []);
    const current = serializeSkillProficiency(user.skillProficiency);
    const pruned = Object.fromEntries(
        Object.entries(current).filter(([skill]) => allowed.has(skill))
    );

    user.skillProficiency = pruned;
    user.markModified("skillProficiency");
}

function serializeOwnProfile(user) {
    return {
        id: String(user._id),
        name: user.name,
        email: user.email,
        role: user.role,
        bio: user.bio || "",
        college: user.college || "",
        location: user.location || "",
        headline: user.headline || "",
        year: user.year || "",
        links: serializeLinks(user.links),
        pastHackathons: serializePastHackathons(user.pastHackathons),
        skills: user.skills || [],
        skillProficiency: serializeSkillProficiency(user.skillProficiency),
        preferences: user.preferences || {},
        promotionConsent: {
            enabled: hasCurrentPromotionConsent(user.promotionConsent),
            grantedAt: user.promotionConsent?.grantedAt || null,
            withdrawnAt: user.promotionConsent?.withdrawnAt || null,
            noticeVersion: user.promotionConsent?.noticeVersion || null
        },
        avatarUrl: user.avatarUrl || "",
        availability: user.availability,
        lookingForTeam: Boolean(user.lookingForTeam),
        discoverable: Boolean(user.discoverable),
        emailVerified: Boolean(user.emailVerified),
        createdAt: user.createdAt,
        updatedAt: user.updatedAt
    };
}

function serializePublicProfile(user) {
    return {
        id: String(user._id),
        name: user.name,
        bio: user.bio || "",
        college: user.college || "",
        location: user.location || "",
        headline: user.headline || "",
        year: user.year || "",
        skills: user.skills || [],
        skillProficiency: serializeSkillProficiency(user.skillProficiency),
        links: serializeLinks(user.links),
        pastHackathons: serializePastHackathons(user.pastHackathons),
        avatarUrl: user.avatarUrl || "",
        availability: user.availability,
        lookingForTeam: Boolean(user.lookingForTeam),
        createdAt: user.createdAt
    };
}

const getMyProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select(
            "-password -refreshTokenHash -refreshTokenExpiresAt -emailVerificationTokenHash -emailVerificationTokenExpiresAt -passwordResetTokenHash -passwordResetTokenExpiresAt"
        );

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        return res.status(200).json({
            message: "Profile retrieved successfully",
            user: serializeOwnProfile(user)
        });

    } catch (error) {
        logUserOperationFailure("get_profile", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

const getPromotionConsent = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("promotionConsent");
        if (!user || user.deletedAt) {
            return res.status(404).json({ message: "User not found" });
        }

        const consent = user.promotionConsent || {};
        return res.status(200).json({
            consent: {
                enabled: hasCurrentPromotionConsent(consent),
                grantedAt: consent.grantedAt || null,
                withdrawnAt: consent.withdrawnAt || null,
                noticeVersion: consent.noticeVersion || null
            }
        });
    } catch (error) {
        logUserOperationFailure("get_promotion_consent", error);
        return res.status(500).json({ message: "Unable to load promotion preferences" });
    }
};

const updatePromotionConsent = async (req, res) => {
    if (typeof req.body?.enabled !== "boolean") {
        return res.status(400).json({ message: "enabled must be true or false" });
    }

    try {
        const user = await User.findById(req.user.id);
        if (!user || user.deletedAt) {
            return res.status(404).json({ message: "User not found" });
        }

        const current = user.promotionConsent || {};
        const enabled = req.body.enabled;
        user.promotionConsent = {
            enabled,
            grantedAt: enabled ? new Date() : current.grantedAt || null,
            withdrawnAt: enabled
                ? null
                : current.enabled
                    ? new Date()
                    : current.withdrawnAt || null,
            noticeVersion: enabled
                ? PROMOTION_CONSENT_NOTICE_VERSION
                : current.noticeVersion || null
        };
        await user.save();

        return res.status(200).json({
            message: enabled
                ? "Personalized sponsored recommendations enabled"
                : "Personalized sponsored recommendations disabled",
            consent: {
                enabled: Boolean(user.promotionConsent.enabled),
                grantedAt: user.promotionConsent.grantedAt,
                withdrawnAt: user.promotionConsent.withdrawnAt,
                noticeVersion: user.promotionConsent.noticeVersion
            }
        });
    } catch (error) {
        logUserOperationFailure("update_promotion_consent", error);
        return res.status(500).json({ message: "Unable to save promotion preferences" });
    }
};

const saveOnboarding = async (req, res) => {
    const { skills, interests, preferredMode, location } = req.body || {};
    const validModes = ["online", "offline", "hybrid"];

    if (
        !Array.isArray(skills) || skills.length === 0 || skills.length > 10 ||
        skills.some(skill =>
            typeof skill !== "string" ||
            !skill.trim() ||
            skill.trim().length > 80 ||
            hasControlCharacters(skill)
        ) ||
        !Array.isArray(interests) || interests.length === 0 || interests.length > 10 ||
        interests.some(interest =>
            typeof interest !== "string" ||
            !interest.trim() ||
            interest.trim().length > 80 ||
            hasControlCharacters(interest)
        ) ||
        !validModes.includes(preferredMode) ||
        typeof location !== "string" ||
        location.trim().length < 2 ||
        location.trim().length > 100 ||
        hasControlCharacters(location)
    ) {
        return res.status(400).json({ message: "Invalid onboarding data" });
    }

    try {
        const user = await User.findById(req.user.id);
        if (!user || user.deletedAt) {
            return res.status(404).json({ message: "User not found" });
        }

        user.skills = [...new Set(skills.map(skill => skill.trim()))];
        pruneSkillProficiency(user, user.skills);
        user.location = location.trim();
        user.preferences = {
            ...(user.preferences || {}),
            interests: [...new Set(interests.map(interest => interest.trim()))],
            preferredMode
        };
        await user.save();

        return res.status(200).json({ message: "Onboarding saved successfully" });
    } catch (error) {
        logUserOperationFailure("save_onboarding", error);
        return res.status(500).json({ message: "Unable to save onboarding" });
    }
};


const updateMyProfile = async (req, res) => {
    try {
        const validation = updateProfileSchema.safeParse(req.body);

if (!validation.success) {
    return res.status(400).json({
        message: "Invalid profile data",
        errors: validation.error.issues
    });
}

const {
    name,
    bio,
    college,
    location,
    headline,
    year,
    links,
    pastHackathons,
    skillProficiency,
    preferences,
    availability,
    lookingForTeam,
    discoverable
} = validation.data;
        const user = await User.findById(req.user.id);

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        if (name !== undefined) {
            user.name = name;
        }

        if (bio !== undefined) {
            user.bio = bio;
        }

        if (college !== undefined) {
            user.college = college;
        }

        if (location !== undefined) {
            user.location = location;
        }

        if (headline !== undefined) {
            user.headline = headline;
        }

        if (year !== undefined) {
            user.year = year;
        }

        if (links !== undefined) {
            user.links = {
                ...DEFAULT_LINKS,
                ...serializeLinks(user.links),
                ...links
            };
            user.markModified("links");
        }

        if (pastHackathons !== undefined) {
            user.pastHackathons = pastHackathons.map((entry) => ({
                name: entry.name || "",
                year: entry.year || "",
                projectUrl: entry.projectUrl || ""
            }));
        }

        if (skillProficiency !== undefined) {
            user.skillProficiency = {
                ...serializeSkillProficiency(user.skillProficiency),
                ...skillProficiency
            };
            user.markModified("skillProficiency");
        }

        if (preferences !== undefined) {
            const existingPreferences = plainObject(user.preferences);
            const preservedPreferences =
                existingPreferences &&
                typeof existingPreferences === "object" &&
                !Array.isArray(existingPreferences)
                    ? Object.fromEntries(
                        Object.entries(existingPreferences).filter(
                            ([key]) => !["interests", "preferredMode"].includes(key)
                        )
                    )
                    : {};

            user.preferences = {
                ...preservedPreferences,
                ...preferences
            };
            user.markModified("preferences");
        }

        if (availability !== undefined) {
            user.availability = availability;
        }

        if (lookingForTeam !== undefined) {
            user.lookingForTeam = lookingForTeam;
        }

        if (discoverable !== undefined) {
            user.discoverable = discoverable;
        }

        await user.save();

        return res.status(200).json({
            message: "Profile updated successfully",
            user: serializeOwnProfile(user)
        });

    } catch (error) {
        logUserOperationFailure("update_profile", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

const getPublicProfile = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
        message: "Invalid user ID"
    });
}

        const user = await User.findOne({ _id: id, deletedAt: null }).select(
            "name bio college location headline year skills skillProficiency " +
            "links pastHackathons avatarUrl availability lookingForTeam createdAt"
        );

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        return res.status(200).json({
            message: "Public profile retrieved successfully",
            user: serializePublicProfile(user)
        });

    } catch (error) {
        logUserOperationFailure("get_public_profile", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

const updateMySkills = async (req, res) => {
    try {
        const validation = updateSkillsSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                message: "Invalid skills data",
                errors: validation.error.issues
            });
        }

        const { skills } = validation.data;

        const validSkills = Object.values(skillTaxonomy).flat();

        const uniqueSkills = [...new Set(skills)];

        const invalidSkills = uniqueSkills.filter(
            skill => !validSkills.includes(skill)
        );

        if (invalidSkills.length > 0) {
            return res.status(400).json({
                message: "Invalid skill(s)",
                invalidSkills
            });
        }

        const user = await User.findById(req.user.id);
   
        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        user.skills = uniqueSkills;
        pruneSkillProficiency(user, uniqueSkills);

        await user.save();

        return res.status(200).json({
            message: "Skills updated successfully",
            skills: user.skills
        });

    } catch (error) {
        logUserOperationFailure("update_skills", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

const uploadAvatar = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                message: "Avatar image is required"
            });
        }

        if (!hasAllowedImageSignature(req.file)) {
            return res.status(400).json({
                message: "Avatar content must be a valid JPEG, PNG, or WebP image"
            });
        }

        if (!cloudinaryConfigured()) {
            return res.status(503).json({
                message: "Avatar storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET."
            });
        }

        const user = await User.findById(req.user.id).select("+avatarPublicId");

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }
        const previousPublicId = user.avatarPublicId;
        let sanitizedBuffer;
        try {
            sanitizedBuffer = await stripImageMetadata(req.file.buffer);
        } catch {
            return res.status(400).json({
                message: "Avatar content must be a valid JPEG, PNG, or WebP image"
            });
        }

        const result = await new Promise((resolve, reject) => {
            const stream = cloudinary.uploader.upload_stream(
                {
                    folder: "hackhub/avatars",
                    resource_type: "image",
                    allowed_formats: ["jpg", "jpeg", "png", "webp"],
                    discard_original_filename: true,
                    overwrite: false,
                    invalidate: true,
                    unique_filename: true
                },
                (error, result) => {
                    if (error) {
                        reject(error);
                    } else {
                        resolve(result);
                    }
                }
            );

            stream.end(sanitizedBuffer);
        });

        if (!result?.secure_url || !result?.public_id) {
            return res.status(502).json({
                message: "Avatar storage returned an incomplete upload result. Please try again."
            });
        }

        user.avatarUrl = result.secure_url;
        user.avatarPublicId = result.public_id;

        await user.save();

        if (previousPublicId && previousPublicId !== result.public_id) {
            try {
                await cloudinary.uploader.destroy(previousPublicId, {
                    resource_type: "image",
                    invalidate: true
                });
            } catch (cleanupError) {
                logUserOperationFailure("previous_avatar_cleanup", cleanupError);
            }
        }

        return res.status(200).json({
            message: "Avatar uploaded successfully",
            avatarUrl: user.avatarUrl
        });

    } catch (error) {
    logUserOperationFailure("avatar_upload", error);

    return res.status(500).json({
        message: "Avatar upload failed"
    });
}
};

const removeAvatar = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("+avatarPublicId");
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        if (user.avatarPublicId) {
            if (!cloudinaryConfigured()) {
                return res.status(503).json({
                    message: "Avatar storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET."
                });
            }
            const result = await cloudinary.uploader.destroy(user.avatarPublicId, {
                resource_type: "image",
                invalidate: true
            });
            if (!["ok", "not found"].includes(result?.result)) {
                return res.status(502).json({
                    message: "Avatar storage could not remove the image. Please try again."
                });
            }
        }

        user.avatarUrl = "";
        user.avatarPublicId = "";
        await user.save();
        return res.status(200).json({ message: "Avatar removed", avatarUrl: "" });
    } catch (error) {
        logUserOperationFailure("avatar_removal", error);
        return res.status(502).json({ message: "Avatar could not be removed. Please try again." });
    }
};


const changePassword = async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body || {};

        if (
            typeof currentPassword !== "string" ||
            currentPassword.length > 1024 ||
            typeof newPassword !== "string"
        ) {
            return res.status(400).json({
                message: "Current password and new password are required"
            });
        }

        const passwordRegex =
            /^(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{8,}$/;

        if (
            typeof newPassword !== "string" ||
            Buffer.byteLength(newPassword, "utf8") > 72 ||
            !passwordRegex.test(newPassword)
        ) {
            return res.status(400).json({
                message:
                    "New password must be 8 to 72 bytes and contain an uppercase letter, a number, and a special character"
            });
        }

        const user = await User.findById(req.user.id)
            .select("+password");

        if (!user || user.deletedAt) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        if (!user.password) {
            return res.status(400).json({
                message:
                    "This account uses social login and has no password to change"
            });
        }

        const isPasswordCorrect = await bcrypt.compare(
            currentPassword,
            user.password
        );

        if (!isPasswordCorrect) {
            return res.status(400).json({
                message: "Current password is incorrect"
            });
        }

        const isSamePassword = await bcrypt.compare(
            newPassword,
            user.password
        );

        if (isSamePassword) {
            return res.status(400).json({
                message: "New password must differ from the current password"
            });
        }

        user.password = await bcrypt.hash(newPassword, 10);

        // Invalidate access tokens and refresh-token sessions.
        user.tokenVersion = (user.tokenVersion || 0) + 1;
        user.refreshTokenHash = null;
        user.refreshTokenExpiresAt = null;

        await user.save();

        // Log out the current browser too.
        res.clearCookie("accessToken", accessCookieOptions);
        res.clearCookie("refreshToken", refreshCookieOptions);

        return res.status(200).json({
            message:
                "Password changed successfully. Please log in again."
        });
    } catch (error) {
        logUserOperationFailure("change_password", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

const revokeAllSessions = async (req, res) => {
    try {
        const user = await User.findById(req.user.id);

        if (!user || user.deletedAt) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        // Invalidate all existing access tokens.
        user.tokenVersion = (user.tokenVersion || 0) + 1;

        // Invalidate the stored refresh token.
        user.refreshTokenHash = null;
        user.refreshTokenExpiresAt = null;

        await user.save();

        // Clear cookies in this browser.
        res.clearCookie("accessToken", accessCookieOptions);
        res.clearCookie("refreshToken", refreshCookieOptions);

        return res.status(200).json({
            message: "All sessions have been revoked. Please log in again."
        });
    } catch (error) {
        logUserOperationFailure("revoke_sessions", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

const deleteMyAccount = async (req, res) => {
    try {
        const user = await User.findById(req.user.id);

        if (!user || user.deletedAt) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        // Soft-delete the account.
        user.deletedAt = new Date();

        // Invalidate existing access and refresh tokens.
        user.tokenVersion = (user.tokenVersion || 0) + 1;
        user.refreshTokenHash = null;
        user.refreshTokenExpiresAt = null;

        // Remove outstanding password-reset and verification tokens.
        user.passwordResetTokenHash = null;
        user.passwordResetTokenExpiresAt = null;
        user.emailVerificationTokenHash = null;
        user.emailVerificationTokenExpiresAt = null;

        await user.save();

        // Release teams, pending requests and reminder jobs that would
        // otherwise keep pointing at an account nobody can sign in to.
        // The remaining personal rows are erased by the nightly purge once
        // the retention window ends.
        try {
            await suspendUserSideEffects(user._id);
        } catch (cleanupError) {
            logger.error(
                { err: cleanupError, userId: String(user._id) },
                "account relationship cleanup failed"
            );
        }

        // Clear authentication cookies in this browser.
        res.clearCookie("accessToken", accessCookieOptions);
        res.clearCookie("refreshToken", refreshCookieOptions);

        return res.status(200).json({
            message:
                "Account deleted successfully. Your account has been deactivated."
        });
    } catch (error) {
        logUserOperationFailure("delete_account", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

const exportMyData = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select(
            "-password -refreshTokenHash " +
            "-refreshTokenExpiresAt " +
            "-emailVerificationTokenHash " +
            "-emailVerificationTokenExpiresAt " +
            "-passwordResetTokenHash " +
            "-passwordResetTokenExpiresAt"
        );

        if (!user || user.deletedAt) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        const registrations = await Registration.find({
            user: user._id
        }).lean();

        const hackathonIds = registrations.map(
            registration => registration.hackathon
        );

        const hackathons = await Hackathon.find({
            hackathon_id: { $in: hackathonIds }
        }).select(
            "hackathon_id title registration_deadline is_active"
        ).lean();

        const hackathonMap = new Map(
            hackathons.map(hackathon => [
                hackathon.hackathon_id,
                hackathon
            ])
        );

        const trackingData = registrations.map(registration => ({
            hackathon: hackathonMap.get(registration.hackathon) || {
                hackathon_id: registration.hackathon
            },
            registered: registration.registered,
            notes: registration.notes,
            createdAt: registration.createdAt,
            updatedAt: registration.updatedAt
        }));

        const exportData = {
            exportedAt: new Date().toISOString(),
            profile: {
                id: user._id,
                name: user.name,
                email: user.email,
                emailVerified: user.emailVerified,
                role: user.role,
                bio: user.bio,
                college: user.college,
                location: user.location,
                headline: user.headline || "",
                year: user.year || "",
                links: serializeLinks(user.links),
                pastHackathons: serializePastHackathons(user.pastHackathons),
                skills: user.skills,
                skillProficiency: serializeSkillProficiency(user.skillProficiency),
                preferences: user.preferences,
                promotionConsent: {
                    enabled: Boolean(user.promotionConsent?.enabled),
                    grantedAt: user.promotionConsent?.grantedAt || null,
                    withdrawnAt: user.promotionConsent?.withdrawnAt || null,
                    noticeVersion: user.promotionConsent?.noticeVersion || null
                },
                avatarUrl: user.avatarUrl,
                availability: user.availability,
                lookingForTeam: user.lookingForTeam,
                discoverable: user.discoverable,
                createdAt: user.createdAt,
                updatedAt: user.updatedAt
            },
            hackathonTracking: trackingData
        };

        res.setHeader(
            "Content-Disposition",
            'attachment; filename="hackhub-data-export.json"'
        );

        return res.status(200).json(exportData);
    } catch (error) {
        logUserOperationFailure("export_data", error);

        return res.status(500).json({
            message: "Unable to export user data"
        });
    }
};

module.exports = {
    getMyProfile,
    getPromotionConsent,
    updatePromotionConsent,
    saveOnboarding,
    updateMyProfile,
    getPublicProfile,
    updateMySkills,
    uploadAvatar,
    removeAvatar,
    changePassword,
    revokeAllSessions,
    deleteMyAccount,
    exportMyData
};