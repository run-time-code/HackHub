const User = require("../models/User");
const logger = require("../src/utils/logger");
const {
    REFRESH_TOKEN_TTL_MS,
    generateAccessToken,
    generateRefreshToken,
    hashToken
} = require("../utils/tokenUtils");

const {
    accessCookieOptions,
    refreshCookieOptions
} = require("../utils/cookieUtils");

function getAllowedFrontendUrl() {
    const candidates = [
        process.env.FRONTEND_URL,
        ...(process.env.CORS_ORIGIN || "").split(",")
    ].filter(Boolean);
    return (candidates[0] || "http://localhost:5173").replace(/\/$/, "");
}

function isBrowserNavigation(req) {
    return (req.get("accept") || "").includes("text/html");
}

function redirectOAuthFailure(req, res, provider, linking) {
    if (!isBrowserNavigation(req)) return null;
    const frontendUrl = getAllowedFrontendUrl();
    const result = linking ? "link_failed" : "failed";
    return res.redirect(`${frontendUrl}/?oauth=${encodeURIComponent(result)}&provider=${encodeURIComponent(provider)}`);
}

const completeOAuthLogin = async (req, res) => {
    try {
        const profile = req.user;

        if (!profile || !profile.provider || !profile.id) {
            return res.status(400).json({
                message: "Invalid OAuth profile"
            });
        }

        const provider = profile.provider;

        if (!["google", "github"].includes(provider)) {
            return res.status(400).json({
                message: "Unsupported OAuth provider"
            });
        }

        const providerIdField =
            provider === "google" ? "googleId" : "githubId";

        const emailEntry = (profile.emails || []).find(
            email => email.verified === true
        );

        const email = emailEntry?.value?.trim().toLowerCase();

        if (!email) {
            return res.status(400).json({
                message: "A verified email address is required"
            });
        }

        if (req.oauthLinkUserId) {
            const linkingUser = await User.findById(req.oauthLinkUserId);
            if (!linkingUser || linkingUser.deletedAt || linkingUser.banned) {
                const browserRedirect = redirectOAuthFailure(req, res, provider, true);
                if (browserRedirect) return browserRedirect;
                return res.status(403).json({
                    message: "The account cannot be linked"
                });
            }
            const providerOwner = await User.findOne({
                [providerIdField]: profile.id,
                deletedAt: null
            });
            if (providerOwner && providerOwner._id.toString() !== linkingUser._id.toString()) {
                const browserRedirect = redirectOAuthFailure(req, res, provider, true);
                if (browserRedirect) return browserRedirect;
                return res.status(409).json({
                    message: "This social account is already linked to another user"
                });
            }
            linkingUser[providerIdField] = profile.id;
            await linkingUser.save();
            req.auditUserId = linkingUser._id;
            if (isBrowserNavigation(req)) {
                const frontendUrl = getAllowedFrontendUrl();
                return res.redirect(`${frontendUrl}/?oauth=${provider}_link_success`);
            }
            return res.status(200).json({
                message: `${provider} account linked successfully`
            });
        }

        let user = await User.findOne({
            [providerIdField]: profile.id,
            deletedAt: null
        });

        if (user && user.banned) {
            return res.status(403).json({
                message: "Your account has been banned"
            });
        }

        if (!user) {
            user = await User.findOne({ email }).select("+password");

            if (user && user.deletedAt) {
                return res.status(403).json({
                    message:
                        "This account has been deactivated and cannot be used for social login"
                });
            }

            if (user && user.banned) {
                return res.status(403).json({
                    message: "Your account has been banned"
                });
            }

            if (user) {
                return res.status(409).json({
                    message:
                        "This email is already registered. Link the provider from an authenticated account session."
                });
            } else {
                user = new User({
                    name: profile.displayName || email.split("@")[0],
                    email,
                    [providerIdField]: profile.id,
                    emailVerified: true
                });
            }

            await user.save();
        }

        const accessToken = generateAccessToken(user);
        const refreshToken = generateRefreshToken();

        user.refreshTokenHash = hashToken(refreshToken);
        user.refreshTokenExpiresAt = new Date(
            Date.now() + REFRESH_TOKEN_TTL_MS
        );
        await user.save();

        res.cookie(
            "accessToken",
            accessToken,
            accessCookieOptions
        );

        res.cookie(
            "refreshToken",
            refreshToken,
            refreshCookieOptions
        );

        // Let the audit middleware attribute this login to the application
        // user (req.user here is the raw provider profile, whose id is not
        // a valid ObjectId).
        req.auditUserId = user._id;

        const payload = {
            message: `${provider} login successful`,
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        };

        // The OAuth redirect lands here as a full browser page load, so send
        // the SPA back to the frontend (it picks the session up from the
        // cookies). API clients keep receiving JSON.
        if (isBrowserNavigation(req)) {
            const frontendUrl = getAllowedFrontendUrl();

            return res.redirect(
                `${frontendUrl}/?oauth=${provider}_success`
            );
        }

        return res.status(200).json(payload);
    } catch (error) {
        logger.error(
            { operation: "oauth_login", errorType: error?.name || "Error" },
            "Authentication operation failed"
        );

        if (isBrowserNavigation(req)) {
            const provider = req.user?.provider || "oauth";
            const frontendUrl = getAllowedFrontendUrl();
            const result = req.oauthLinkUserId ? "link_failed" : "failed";
            return res.redirect(`${frontendUrl}/?oauth=${encodeURIComponent(result)}&provider=${encodeURIComponent(provider)}`);
        }

        // Concurrent first-time logins racing to create the same account.
        if (error && error.code === 11000) {
            return res.status(409).json({
                message: "Unable to complete social login. Please try again."
            });
        }

        return res.status(500).json({
            message: "Social login failed"
        });
    }
};

module.exports = {
    completeOAuthLogin
};