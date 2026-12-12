const { z } = require("zod");

const OPTIONAL_URL_MESSAGE = "must be empty or a valid http(s) URL";

function isOptionalHttpUrl(value) {
    if (value === "") {
        return true;
    }

    const trimmedValue = value.trim();
    const authority = trimmedValue.match(/^https?:\/\/([^/?#]+)(?:[/?#]|$)/i);
    if (
        trimmedValue.length > 300
        || /\s|\\/.test(trimmedValue)
        || !authority
        || authority[1].includes("@")
    ) {
        return false;
    }

    try {
        const parsed = new URL(trimmedValue);
        const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
        const labels = hostname.split(".");
        return (parsed.protocol === "http:" || parsed.protocol === "https:")
            && hostname.length <= 253
            && labels.length > 1
            && labels.every(label =>
                label.length <= 63
                && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)
            )
            && !parsed.username
            && !parsed.password;
    } catch {
        return false;
    }
}

const optionalUrlSchema = z.string()
    .trim()
    .max(300)
    .refine(isOptionalHttpUrl, { message: OPTIONAL_URL_MESSAGE });

const linksSchema = z.object({
    github: optionalUrlSchema.optional(),
    linkedin: optionalUrlSchema.optional(),
    portfolio: optionalUrlSchema.optional()
}).strict();

const pastHackathonSchema = z.object({
    name: z.string().trim().max(120).optional(),
    year: z.string().trim().max(10).optional(),
    projectUrl: optionalUrlSchema.optional()
}).strict();

const proficiencyLevelSchema = z.enum([
    "beginner",
    "intermediate",
    "advanced",
    "expert"
]);

const preferenceValuesSchema = z.array(
    z.string()
        .trim()
        .min(1)
        .max(200)
        .refine(value => !/[\u0000-\u001f\u007f]/.test(value), { // eslint-disable-line no-control-regex
            message: "Preference contains invalid characters"
        })
);

const preferencesSchema = z.object({
    interests: preferenceValuesSchema.max(10).optional(),
    domains: preferenceValuesSchema.max(10).optional(),
    technologies: preferenceValuesSchema.max(10).optional(),
    ideas: preferenceValuesSchema.max(5).optional(),
    hackathonIdeas: preferenceValuesSchema.max(5).optional(),
    preferredMode: z.enum(["online", "offline", "hybrid"]).optional(),
    recommendationSetupComplete: z.boolean().optional()
}).passthrough();

const onboardingSchema = z.object({
    skills: z.array(
        z.string().trim().min(1).max(50)
            .refine(value => !/[\u0000-\u001f\u007f]/.test(value)) // eslint-disable-line no-control-regex
    ).min(1).max(10),
    interests: preferenceValuesSchema.min(1).max(10),
    technologies: preferenceValuesSchema.max(10).optional().default([]),
    ideas: preferenceValuesSchema.max(5).optional().default([]),
    preferredMode: z.enum(["online", "offline", "hybrid"]),
    location: z.string().trim().min(2).max(100)
        .refine(value => !/[\u0000-\u001f\u007f]/.test(value)) // eslint-disable-line no-control-regex
});

const updateProfileSchema = z.object({
    name: z.string().trim().min(1).max(100).optional(),
    bio: z.string().trim().max(500).optional(),
    college: z.string().trim().max(200).optional(),
    location: z.string().trim().max(100).optional(),
    headline: z.string().trim().max(120).optional(),
    year: z.string().trim().max(20).optional(),
    links: linksSchema.optional(),
    pastHackathons: z.array(pastHackathonSchema).max(10).optional(),
    skillProficiency: z.record(
        z.string().trim().min(1).max(50),
        proficiencyLevelSchema
    ).optional(),
    availability: z.enum(["available", "limited", "unavailable"]).optional(),
    lookingForTeam: z.boolean().optional(),
    discoverable: z.boolean().optional(),
    preferences: preferencesSchema.optional()
}).strict().refine(
    data => Object.keys(data).length > 0,
    {
        message: "At least one profile field is required"
    }
);

const updateSkillsSchema = z.object({
    skills: z.array(
        z.string().trim().min(1).max(50)
    ).max(10)
});

module.exports = {
    updateProfileSchema,
    updateSkillsSchema,
    onboardingSchema
};
