const crypto = require("crypto");

const rateLimit = require("express-rate-limit");

const isProduction = process.env.NODE_ENV === "production";

const OAUTH_STATE_COOKIE = "oauth_state";
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const oauthStates = new Map();

// OAuth login-CSRF protection (the `state` parameter, stateless edition):
// the browser gets an unguessable random value in a signed httpOnly cookie
// before leaving for Google/GitHub, and the callback only proceeds when the
// query-string value matches it. Without this, an attacker can complete the
// provider callback in the victim's browser with the attacker's own
// authorization code, linking the attacker's provider account to the
// victim's HackHub account — then log in as the victim.
const oauthStateCookieOptions = {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    path: "/api/auth",
    maxAge: OAUTH_STATE_TTL_MS,
    signed: true
};

const issueOAuthState = (req, res, next) => {
    const state = crypto.randomBytes(32).toString("hex");
    oauthStates.set(state, Date.now() + OAUTH_STATE_TTL_MS);
    for (const [pendingState, expiresAt] of oauthStates.entries()) {
        if (expiresAt <= Date.now()) {
            oauthStates.delete(pendingState);
        }
    }

    res.cookie(OAUTH_STATE_COOKIE, state, oauthStateCookieOptions);

    // Hand the same value to passport so it is sent as the `state` query
    // parameter to the provider.
    req.oauthState = state;

    next();
};

const verifyOAuthState = (req, res, next) => {
    const fromCookie = req.signedCookies?.[OAUTH_STATE_COOKIE];
    const fromQuery =
        typeof req.query.state === "string" ? req.query.state : null;

    res.clearCookie(OAUTH_STATE_COOKIE, {
        ...oauthStateCookieOptions,
        maxAge: undefined
    });

    if (
        !fromCookie ||
        !fromQuery ||
        !oauthStates.get(fromQuery) ||
        oauthStates.get(fromQuery) <= Date.now() ||
        fromCookie.length !== fromQuery.length ||
        !crypto.timingSafeEqual(
            Buffer.from(fromCookie),
            Buffer.from(fromQuery)
        )
    ) {
        if (typeof fromQuery === "string") {
            oauthStates.delete(fromQuery);
        }
        // Keep browser and API behavior consistent with /oauth-failed.
        if ((req.get("accept") || "").includes("text/html")) {
            const frontendUrl = (
                process.env.FRONTEND_URL || "http://localhost:5173"
            ).replace(/\/$/, "");

            return res.redirect(`${frontendUrl}/?oauth=failed`);
        }

        return res.status(403).json({
            message:
                "Social login verification failed. Please try again."
        });
    }
    oauthStates.delete(fromQuery);

    next();
};

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => {
        const email = typeof req.body?.email === "string"
            ? req.body.email.trim().toLowerCase()
            : "anonymous";
        return `${email}:${ipKeyGenerator(req.ip)}`;
    },
    message: {
        message: "Too many login attempts. Please try again later."
    },
    standardHeaders: true,
    legacyHeaders: false
});

const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    message: {
        message: "Too many registration attempts. Please try again later."
    },
    standardHeaders: true,
    legacyHeaders: false
});

const resendVerificationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 3,
    message: {
        message: "Too many verification email requests. Please try again later."
    },
    standardHeaders: true,
    legacyHeaders: false
});

const passwordResetLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: {
        message: "Too many password reset requests. Please try again later."
    },
    standardHeaders: true,
    legacyHeaders: false
});

const refreshTokenLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: {
        message: "Too many token refresh requests. Please try again later."
    },
    standardHeaders: true,
    legacyHeaders: false
});

const oauthStartLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: {
        message: "Too many social login attempts. Please try again later."
    },
    standardHeaders: true,
    legacyHeaders: false
});

const csrfTokenLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    message: {
        message: "Too many CSRF token requests. Please try again later."
    },
    standardHeaders: true,
    legacyHeaders: false
});

// F-13: team/join-request writes share one per-user bucket (100/hour).
// Authenticated users key by id; anonymous traffic falls back to IP via the
// IPv6-safe helper.
const { ipKeyGenerator } = rateLimit;
const teamWriteLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 100,
    keyGenerator: (req) => {
        if (req.user && req.user.id) return `user:${req.user.id}`;
        return ipKeyGenerator(req.ip);
    },
    message: {
        message: "Too many team requests. Please try again later."
    },
    standardHeaders: true,
    legacyHeaders: false
});

// F-24: public feedback intake is anonymous, so throttle by IP.
const feedbackLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => ipKeyGenerator(req.ip),
    message: {
        success: false,
        error: {
            code: "RATE_LIMITED",
            message: "Too many feedback submissions. Please try again later."
        }
    },
    standardHeaders: true,
    legacyHeaders: false
});

module.exports = {
    loginLimiter,
    registerLimiter,
    resendVerificationLimiter,
    passwordResetLimiter,
    refreshTokenLimiter,
    oauthStartLimiter,
    csrfTokenLimiter,
    teamWriteLimiter,
    feedbackLimiter,
    issueOAuthState,
    verifyOAuthState
};