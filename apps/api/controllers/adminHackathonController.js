
const Hackathon = require("../models/Hackathon");
const AuditLog = require("../models/AuditLog");
const {
    invalidateHackathonCache,
    serialize
} = require("../src/services/hackathonsService");

// Hide or unhide a hackathon
const toggleHackathonVisibility = async (req, res) => {
    try {
        const { hackathon_id } = req.params;
        const { is_hidden } = req.body;

        if (typeof is_hidden !== "boolean") {
            return res.status(400).json({
                message: "is_hidden must be true or false"
            });
        }

        const hackathon = await Hackathon.findOneAndUpdate(
            { hackathon_id },
            { $set: { is_hidden } },
            { new: true, runValidators: true }
        );

        if (!hackathon) {
            return res.status(404).json({
                message: "Hackathon not found"
            });
        }

        invalidateHackathonCache();
        return res.status(200).json({
            message: is_hidden
                ? "Hackathon hidden successfully"
                : "Hackathon unhidden successfully",
            data: hackathon
        });
    } catch (error) {
        console.error("Toggle hackathon visibility error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

// Feature or unfeature a hackathon
const toggleHackathonFeatured = async (req, res) => {
    try {
        const { hackathon_id } = req.params;
        const { is_featured } = req.body;

        if (typeof is_featured !== "boolean") {
            return res.status(400).json({
                message: "is_featured must be true or false"
            });
        }

        const hackathon = await Hackathon.findOneAndUpdate(
            { hackathon_id },
            { $set: { is_featured } },
            { new: true, runValidators: true }
        );

        if (!hackathon) {
            return res.status(404).json({
                message: "Hackathon not found"
            });
        }

        invalidateHackathonCache();
        return res.status(200).json({
            message: is_featured
                ? "Hackathon featured successfully"
                : "Hackathon unfeatured successfully",
            data: hackathon
        });
    } catch (error) {
        console.error("Toggle hackathon featured error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

const setHackathonSponsorship = async (req, res) => {
    const { hackathon_id } = req.params;
    const { isSponsored, sponsorName } = req.body || {};

    if (typeof isSponsored !== "boolean") {
        return res.status(400).json({
            message: "isSponsored must be true or false"
        });
    }

    const normalizedSponsorName = typeof sponsorName === "string"
        ? sponsorName.trim()
        : "";
    if (
        isSponsored &&
        (!normalizedSponsorName || normalizedSponsorName.length > 120)
    ) {
        return res.status(400).json({
            message: "A sponsorName between 1 and 120 characters is required"
        });
    }

    let auditLog = null;
    try {
        auditLog = await AuditLog.create({
            event: "admin.hackathon.sponsorship.update",
            userId: req.user?.id || null,
            success: false,
            ip: req.ip || null,
            userAgent: req.get("user-agent") || null,
            details: JSON.stringify({
                hackathon_id,
                isSponsored,
                sponsorName: isSponsored ? normalizedSponsorName : ""
            })
        });

        const hackathon = await Hackathon.findOneAndUpdate(
            { hackathon_id },
            {
                $set: {
                    isSponsored,
                    sponsorName: isSponsored ? normalizedSponsorName : ""
                }
            },
            { returnDocument: "after", runValidators: true }
        );

        if (!hackathon) {
            await AuditLog.updateOne(
                { _id: auditLog._id },
                { $set: { statusCode: 404 } }
            );
            return res.status(404).json({
                message: "Hackathon not found"
            });
        }

        await AuditLog.updateOne(
            { _id: auditLog._id },
            { $set: { success: true, statusCode: 200 } }
        );

        invalidateHackathonCache();
        return res.status(200).json({
            message: isSponsored
                ? "Sponsored placement enabled"
                : "Sponsored placement disabled",
            data: serialize(hackathon)
        });
    } catch (error) {
        console.error("Set hackathon sponsorship error:", error);
        if (auditLog?._id) {
            try {
                await AuditLog.updateOne(
                    { _id: auditLog._id },
                    { $set: { success: false, statusCode: 500 } }
                );
            } catch (auditError) {
                console.error("Set sponsorship audit status error:", auditError);
            }
        }
        return res.status(500).json({
            message: "Server error"
        });
    }
};

// Edit hackathon details
const editHackathon = async (req, res) => {
    try {
        const { hackathon_id } = req.params;
        const allowedFields = [
            "title",
            "registration_deadline",
            "is_active"
        ];

        const updates = {};

        for (const field of allowedFields) {
            if (req.body[field] !== undefined) {
                updates[field] = req.body[field];
            }
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                message: "Provide at least one valid field to update"
            });
        }

        if (
            updates.title !== undefined &&
            (typeof updates.title !== "string" ||
                !updates.title.trim())
        ) {
            return res.status(400).json({
                message: "title must be a non-empty string"
            });
        }

        if (
            updates.registration_deadline !== undefined &&
            (typeof updates.registration_deadline !== "string" ||
                Number.isNaN(Date.parse(updates.registration_deadline)))
        ) {
            return res.status(400).json({
                message: "registration_deadline must be a valid date string"
            });
        }

        if (
            updates.is_active !== undefined &&
            typeof updates.is_active !== "boolean"
        ) {
            return res.status(400).json({
                message: "is_active must be true or false"
            });
        }

        if (updates.title !== undefined) {
            updates.title = updates.title.trim();
        }

        const hackathon = await Hackathon.findOneAndUpdate(
            { hackathon_id },
            { $set: updates },
            { new: true, runValidators: true }
        );

        if (!hackathon) {
            return res.status(404).json({
                message: "Hackathon not found"
            });
        }

        invalidateHackathonCache();
        return res.status(200).json({
            message: "Hackathon updated successfully",
            data: hackathon
        });
    } catch (error) {
        console.error("Edit hackathon error:", error);

        return res.status(500).json({
            message: "Server error"
        });
    }
};

module.exports = {
    toggleHackathonVisibility,
    toggleHackathonFeatured,
    setHackathonSponsorship,
    editHackathon
};
