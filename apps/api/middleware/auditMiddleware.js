const mongoose = require("mongoose");

const logAuditEvent = require("../utils/auditLogger");

const AUTH_EVENTS = [
    {
        method: "POST",
        path: "/api/auth/register",
        event: "auth.register"
    },
    {
        method: "POST",
        path: "/api/auth/login",
        event: "auth.login"
    },
    {
        method: "POST",
        path: "/api/auth/logout",
        event: "auth.logout"
    },
    {
        method: "POST",
        path: "/api/auth/refresh",
        event: "auth.refresh"
    },
    {
        method: "GET",
        path: "/api/auth/verify-email",
        event: "auth.email_verification"
    },
    {
        method: "POST",
        path: "/api/auth/resend-verification",
        event: "auth.resend_verification"
    },
    {
        method: "POST",
        path: "/api/auth/forgot-password",
        event: "auth.forgot_password"
    },
    {
        method: "POST",
        path: "/api/auth/reset-password",
        event: "auth.reset_password"
    }
];

const SENSITIVE_EVENTS = [
    { method: "PUT", path: "/api/users/change-password", event: "account.password_changed" },
    { method: "PUT", path: "/api/users/me/change-password", event: "account.password_changed" },
    { method: "POST", path: "/api/users/revoke-sessions", event: "account.sessions_revoked" },
    { method: "GET", path: "/api/users/export", event: "account.data_exported" },
    { method: "GET", path: "/api/users/me/export", event: "account.data_exported" },
    { method: "DELETE", path: "/api/users/me", event: "account.deleted" },
    { method: "PATCH", path: /^\/api\/admin\/hackathons\/[^/]+\/visibility$/, event: "admin.hackathon_visibility_changed" },
    { method: "PATCH", path: /^\/api\/admin\/hackathons\/[^/]+\/featured$/, event: "admin.hackathon_featured_changed" },
    { method: "PATCH", path: /^\/api\/admin\/hackathons\/[^/]+$/, event: "admin.hackathon_updated" },
    { method: "PATCH", path: /^\/api\/admin\/users\/[^/]+\/ban$/, event: "admin.user_banned" },
    { method: "PATCH", path: /^\/api\/admin\/users\/[^/]+\/unban$/, event: "admin.user_unbanned" }
];

const auditMiddleware = (req, res, next) => {
    const requestPath = req.path.replace(/\/+$/, "") || "/";

    let eventDefinition = AUTH_EVENTS.find(
        item =>
            item.method === req.method &&
            item.path === requestPath
    );

    if (!eventDefinition) {
        eventDefinition = SENSITIVE_EVENTS.find((item) =>
            item.method === req.method &&
            (typeof item.path === "string"
                ? item.path === requestPath
                : item.path.test(requestPath))
        );
    }

    // Record OAuth callback outcomes.
    if (
        req.method === "GET" &&
        /^\/api\/auth\/(google|github)\/callback$/.test(
            requestPath
        )
    ) {
        const provider = requestPath.includes("/google/")
            ? "google"
            : "github";

        eventDefinition = {
            event: `auth.oauth.${provider}`
        };
    }

    if (!eventDefinition) {
        return next();
    }

    res.on("finish", () => {
        const statusCode = res.statusCode;

        // Redirects (e.g. passport's failureRedirect) are not successes.
        const success =
            statusCode >= 200 && statusCode < 300;

        // Admin mutations are recorded only after a successful mutation.
        // Failed authorization or controller operations must not create a
        // misleading "banned"/"changed" audit record.
        if (
            eventDefinition.event.startsWith("admin.") &&
            !success
        ) {
            return;
        }

        // OAuth callbacks leave the raw provider profile on req.user; use
        // the application user id stashed by the controller when present,
        // and ignore any value that is not a valid ObjectId (a failed
        // cast used to silently drop the whole audit event).
        const requestedUserId =
            req.auditUserId ||
            req.user?._id ||
            req.user?.id ||
            null;

        const authenticatedUserId =
            requestedUserId &&
            mongoose.isValidObjectId(requestedUserId)
                ? requestedUserId
                : null;

        // Record only a generic outcome, never tokens or passwords.
        let details = null;

        if (!success) {
            if (statusCode === 401) {
                details = "Authentication failed";
            } else if (statusCode === 403) {
                details = "Request forbidden";
            } else if (statusCode === 429) {
                details = "Rate limit exceeded";
            } else if (statusCode >= 500) {
                details = "Server error";
            } else {
                details = "Request unsuccessful";
            }
        }

        void logAuditEvent({
            event: eventDefinition.event,
            userId: authenticatedUserId,
            success,
            statusCode,
            ip: req.ip,
            userAgent: req.get("user-agent") || null,
            details
        });
    });

    next();
};

module.exports = auditMiddleware;