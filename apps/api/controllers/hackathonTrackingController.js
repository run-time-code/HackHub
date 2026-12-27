
const mongoose = require("mongoose");
const SavedHackathon = require("../models/SavedHackathon");
const Registration = require("../models/Registration");
const Hackathon = require("../models/Hackathon");
const { computeStatus } = require("../src/scrapers/normalize");
const { isHidden } = require("../src/services/hackathonsService");
const logger = require("../src/utils/logger");

const MAX_HACKATHON_KEY_LENGTH = 200;
const MAX_NOTES_LENGTH = 2000;

// The legacy tracking routes accept the public hackathon id (or slug). They
// used to upsert whatever string arrived, which produced rows that no reader
// could resolve and let callers attach notes to hidden events. Resolve the
// catalogue row first and store its canonical id.
async function resolveVisibleHackathon(value) {
    if (typeof value !== "string") {
        return null;
    }

    const key = value.trim();

    if (!key || key.length > MAX_HACKATHON_KEY_LENGTH) {
        return null;
    }

    const queries = [{ hackathon_id: key }, { slug: key }];

    if (mongoose.Types.ObjectId.isValid(key)) {
        queries.push({ _id: key });
    }

    const hackathon = await Hackathon.findOne({ $or: queries });

    if (!hackathon || isHidden(hackathon)) {
        return null;
    }

    return hackathon;
}


// ==============================
// SAVE HACKATHON
// ==============================
const saveHackathon = async (req, res) => {
    try {
        const { hackathon } = req.body;
        const user = req.user.id;

        if (!hackathon) {
            logger.warn({ operation: "save_hackathon" }, "Hackathon ID is required");

            return res.status(400).json({
                message: "Hackathon ID is required"
            });
        }

        const catalogueEntry = await resolveVisibleHackathon(hackathon);

        if (!catalogueEntry) {
            return res.status(404).json({
                message: "Hackathon not found"
            });
        }

        const hackathonKey = catalogueEntry.hackathon_id;

        const savedHackathon = await SavedHackathon.findOneAndUpdate(
            {
                user,
                hackathon: hackathonKey
            },
            {
                $setOnInsert: {
                    user,
                    hackathon: hackathonKey
                }
            },
            {
                returnDocument: "after",
                upsert: true,
                setDefaultsOnInsert: true
            }
        );

        logger.info({ hackathon, user }, "Hackathon saved");

        return res.status(200).json({
            message: "Hackathon saved successfully",
            data: savedHackathon
        });

    } catch (error) {
        logger.error({ operation: "save_hackathon", errorType: error?.name || "Error" }, "Save hackathon failed");

        return res.status(500).json({
            message: "Server error"
        });
    }
};
// ==============================
// UNSAVE HACKATHON
// ==============================

const unsaveHackathon = async (req, res) => {
    try {
        const { hackathon } = req.body;
        const user = req.user.id;

        if (!hackathon) {
            logger.warn({ operation: "unsave_hackathon" }, "Hackathon ID is required");

            return res.status(400).json({
                message: "Hackathon ID is required"
            });
        }

        const catalogueEntry = await resolveVisibleHackathon(hackathon);

        if (!catalogueEntry) {
            return res.status(404).json({
                message: "Hackathon not found"
            });
        }

        const deleted = await SavedHackathon.findOneAndDelete({
            user,
            hackathon: catalogueEntry.hackathon_id
        });

        if (!deleted) {
            logger.info({ operation: "unsave_hackathon" }, "Hackathon already unsaved");

            return res.status(200).json({
                message: "Hackathon already unsaved"
            });
        }

        logger.info({ hackathon, user }, "Hackathon unsaved");

        return res.status(200).json({
            message: "Hackathon unsaved successfully"
        });

    } catch (error) {
        logger.error({ operation: "unsave_hackathon", errorType: error?.name || "Error" }, "Unsave hackathon failed");

        return res.status(500).json({
            message: "Server error"
        });
    }
};


// ==============================
// MARK HACKATHON AS REGISTERED
// ==============================

const markRegistered = async (req, res) => {
    try {
        const { hackathon } = req.body;
        const user = req.user.id;

        if (!hackathon) {
            logger.warn({ operation: "mark_registered" }, "Hackathon ID is required");

            return res.status(400).json({
                message: "Hackathon ID is required"
            });
        }

        const catalogueEntry = await resolveVisibleHackathon(hackathon);

        if (!catalogueEntry) {
            return res.status(404).json({
                message: "Hackathon not found"
            });
        }

        const hackathonKey = catalogueEntry.hackathon_id;

        const tracking = await Registration.findOneAndUpdate(
            {
                user,
                hackathon: hackathonKey
            },
            {
                $set: {
                    registered: true
                }
            },
            {
                returnDocument: "after",
                upsert: true,
                setDefaultsOnInsert: true
            }
        );

        logger.info({ hackathon, user }, "Hackathon marked as registered");

        return res.status(200).json({
            message: "Hackathon marked as registered successfully",
            data: tracking
        });

    } catch (error) {
        logger.error({ operation: "mark_registered", errorType: error?.name || "Error" }, "Mark registered failed");

        return res.status(500).json({
            message: "Server error"
        });
    }
};

// ==============================
// GET HACKATHON STATUS
// ==============================

const getHackathonStatus = async (req, res) => {
    try {
        const { hackathon } = req.params;

        if (!hackathon) {
            logger.warn({ operation: "get_hackathon_status" }, "Hackathon ID is required");

            return res.status(400).json({
                message: "Hackathon ID is required"
            });
        }

        const hackathonData = await resolveVisibleHackathon(hackathon);

        if (!hackathonData) {
            logger.warn({ operation: "get_hackathon_status" }, "Hackathon not found");

            return res.status(404).json({
                message: "Hackathon not found"
            });
        }

        // Status follows the event lifecycle, not the registration deadline:
        // an event that is still running is Ongoing even after registration
        // closed, and a row without dates is Upcoming rather than Completed.
        const statusCode = computeStatus({
            startDate:
                hackathonData.eventStartDate ||
                hackathonData.event_start_date ||
                hackathonData.event_start,
            endDate:
                hackathonData.eventEndDate ||
                hackathonData.event_end_date ||
                hackathonData.event_end,
            registrationDeadline:
                hackathonData.registrationDeadline ||
                hackathonData.registration_deadline
        });

        const labels = {
            upcoming: "Upcoming",
            ongoing: "Ongoing",
            completed: "Completed"
        };

        const status = labels[statusCode];

        logger.info(
            {
                operation: "get_hackathon_status",
                hackathonId: typeof hackathonData.hackathon_id === "string"
                    ? hackathonData.hackathon_id
                    : "unknown",
                statusCode
            },
            "Hackathon status retrieved"
        );

        return res.status(200).json({
            message: "Hackathon status retrieved successfully",
            hackathon: hackathonData.hackathon_id,
            title: hackathonData.title,
            status,
            statusCode
        });

    } catch (error) {
        logger.error({ operation: "get_hackathon_status", errorType: error?.name || "Error" }, "Get hackathon status failed");

        return res.status(500).json({
            message: "Server error"
        });
    }
};

// ==============================
// ADD NOTES
// ==============================

const addNotes = async (req, res) => {
    try {
        const { hackathon, notes } = req.body;
        const user = req.user.id;

        if (!hackathon) {
            logger.warn({ operation: "add_notes" }, "Hackathon ID is required");

            return res.status(400).json({
                message: "Hackathon ID is required"
            });
        }

        if (notes === undefined) {
            logger.warn({ operation: "add_notes" }, "Notes are required");

            return res.status(400).json({
                message: "Notes are required"
            });
        }

        if (typeof notes !== "string") {
            return res.status(400).json({
                message: "Notes must be a string"
            });
        }

        if (notes.length > MAX_NOTES_LENGTH) {
            return res.status(400).json({
                message: `Notes cannot exceed ${MAX_NOTES_LENGTH} characters`
            });
        }

        const catalogueEntry = await resolveVisibleHackathon(hackathon);

        if (!catalogueEntry) {
            return res.status(404).json({
                message: "Hackathon not found"
            });
        }

        const hackathonKey = catalogueEntry.hackathon_id;

        const tracking = await Registration.findOneAndUpdate(
            {
                user,
                hackathon: hackathonKey
            },
            {
                $set: {
                    notes
                }
            },
            {
                returnDocument: "after",
                upsert: true,
                setDefaultsOnInsert: true
            }
        );

        logger.info({ hackathon, user }, "Hackathon notes updated");

        return res.status(200).json({
            message: "Notes added successfully",
            data: tracking
        });

    } catch (error) {
        logger.error({ operation: "add_notes", errorType: error?.name || "Error" }, "Add notes failed");

        return res.status(500).json({
            message: "Server error"
        });
    }
};

module.exports = {
    saveHackathon,
    unsaveHackathon,
    markRegistered,
    addNotes,
    getHackathonStatus,
};