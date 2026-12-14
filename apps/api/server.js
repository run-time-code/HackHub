require("dotenv").config({ path: require("path").join(__dirname, ".env") });

const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const passport = require("passport");


const cron = require("node-cron");
const {
    purgeDeletedAccounts
} = require("./utils/accountPurge");


const sanitizeMiddleware = require("./middleware/sanitizeMiddleware");
const auditMiddleware = require("./middleware/auditMiddleware");
const { doubleCsrfProtection } = require("./middleware/csrfMiddleware");
const notFound = require("./src/middleware/notFound");
const errorHandler = require("./src/middleware/errorHandler");

require("./config/passport");

const connectDB = require("./config/db");

const authRoutes = require("./routes/authRoutes");
const savedHackathonRoutes = require("./routes/savedHackathonRoutes");
const userRoutes = require("./routes/userRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");

const adminHackathonRoutes = require("./routes/adminHackathonRoutes");
const adminUserRoutes = require("./routes/adminUserRoutes");
const adminReportRoutes = require("./routes/adminReportRoutes");

const app = express();
const PORT = process.env.PORT || 5000;
const isDeployed = ["production", "staging"].includes(process.env.NODE_ENV);

if (isDeployed && !process.env.COOKIE_SECRET) {
    throw new Error("COOKIE_SECRET must be set in staging/production");
}
if (isDeployed && !process.env.CSRF_SECRET) {
    throw new Error("CSRF_SECRET must be set in staging/production");
}

// Trust only the number of hosting-proxy hops explicitly configured.
// Direct deployments use req.socket.remoteAddress and reject spoofed XFF.
app.set(
    "trust proxy",
    Number(process.env.TRUST_PROXY_HOPS || 0)
);

// Connect to MongoDB.
connectDB();

// Security headers.
app.use(helmet());

// CORS configuration.
app.use(
    cors({
        origin:
            process.env.FRONTEND_URL ||
            process.env.CORS_ORIGIN ||
            "http://localhost:5173",
        credentials: true,
        methods: [
            "GET",
            "POST",
            "PUT",
            "PATCH",
            "DELETE",
            "OPTIONS"
        ],
        allowedHeaders: [
            "Content-Type",
            "Authorization",
            "X-CSRF-Token"
        ]
    })
);

// Core middleware.
app.use(express.json({ limit: "10kb" }));
app.use(sanitizeMiddleware);
// Signed cookies back the OAuth `state` check (login-CSRF protection).
// Falls back to JWT_SECRET so existing deployments keep working.
app.use(cookieParser(process.env.COOKIE_SECRET || (isDeployed ? "" : process.env.JWT_SECRET)));
app.use(passport.initialize());

// Audit security-relevant authentication requests.
// This must run before the API routes.
app.use(auditMiddleware);

// API routes.
app.use("/api/auth", authRoutes);
app.use("/api/saved-hackathons", savedHackathonRoutes);
app.use("/api/users", userRoutes);
app.use("/api/dashboard", dashboardRoutes);

app.use("/api/admin/hackathons", doubleCsrfProtection, adminHackathonRoutes);
app.use("/api/admin/users", doubleCsrfProtection, adminUserRoutes);
app.use("/api/admin/reports", doubleCsrfProtection, adminReportRoutes);
// Health check.
app.get("/", (req, res) => {
    res.json({
        message: "HackHub Backend is running"
    });
    app.use(notFound);
    app.use(errorHandler);
});
let purgeJobRunning = false;

cron.schedule(
    "0 2 * * *",
    async () => {
        if (purgeJobRunning) {
            console.log("[Account Purge] Skipped: previous job is still running.");
            return;
        }

        purgeJobRunning = true;
        console.log("[Account Purge] Scheduled job started.");

        try {
            const result = await purgeDeletedAccounts();

            console.log("[Account Purge] Completed:", {
                deletedAccounts: result.deletedAccounts,
                deletedRegistrations: result.deletedRegistrations
            });
        } catch (error) {
            console.error("[Account Purge] Failed:", error);
        } finally {
            purgeJobRunning = false;
        }
    },
    {
        timezone: "Asia/Kolkata"
    }
);


// Start server.
app.listen(PORT, isDeployed ? "0.0.0.0" : "127.0.0.1", () => {
    console.log(`Server running on http://localhost:${PORT}`);
});