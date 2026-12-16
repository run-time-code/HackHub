'use strict';

const Hackathon = require('../../models/Hackathon');
const Registration = require('../../models/Registration');
const User = require('../../models/User');
const { availableDeadlineFilter, serialize, visibleFilter } = require('./hackathonsService');

const CANDIDATE_LIMIT = 500;
const DEFAULT_RECOMMENDATION_LIMIT = 12;
const REGISTRATION_STATUSES = ['registered', 'ongoing', 'completed'];
const RECOMMENDATION_WEIGHTS = Object.freeze({
  domain: 25,
  skill: 20,
  technology: 20,
  idea: 20,
  history: 15,
});
const IDEA_STOP_WORDS = new Set([
  'about', 'after', 'again', 'also', 'and', 'are', 'build', 'for', 'from', 'have',
  'into', 'make', 'that', 'the', 'their', 'this', 'through', 'using', 'with', 'would',
]);
const DOMAIN_EQUIVALENTS = [
  ['ai ml', 'ai machine learning', 'ai', 'ml', 'machine learning', 'artificial intelligence'],
  ['web development', 'web dev'],
  ['fintech', 'financial technology'],
  ['healthcare', 'health tech', 'healthtech'],
  ['cybersecurity', 'cyber security'],
  ['iot', 'internet of things'],
  ['cloud computing', 'cloud'],
  ['climate', 'climate tech'],
];

function normalizeTerm(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizedList(values) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean))];
}

function domainTermsMatch(left, right) {
  const normalizedLeft = normalizeTerm(left);
  const normalizedRight = normalizeTerm(right);
  if (!normalizedLeft || !normalizedRight) return false;
  if (normalizedLeft === normalizedRight) return true;
  return DOMAIN_EQUIVALENTS.some((group) => {
    const normalizedGroup = group.map(normalizeTerm);
    return normalizedGroup.includes(normalizedLeft) && normalizedGroup.includes(normalizedRight);
  });
}

function termInText(term, text) {
  const normalizedTerm = normalizeTerm(term);
  const normalizedText = ` ${normalizeTerm(text)} `;
  return Boolean(normalizedTerm && normalizedText.includes(` ${normalizedTerm} `));
}

function hackathonTags(hackathon) {
  const tags = [
    ...(Array.isArray(hackathon.tags) ? hackathon.tags : []),
    ...(Array.isArray(hackathon.tagNames) ? hackathon.tagNames : []),
  ];
  return tags
    .map((tag) => (typeof tag === 'string' ? tag : tag?.name))
    .filter(Boolean);
}

function hackathonDomains(hackathon) {
  return normalizedList([
    ...(Array.isArray(hackathon.domains) ? hackathon.domains : []),
    ...(Array.isArray(hackathon.domain) ? hackathon.domain : []),
    hackathon.theme,
    ...hackathonTags(hackathon),
  ]);
}

function hackathonSkills(hackathon) {
  return normalizedList(hackathon.skills);
}

function hackathonText(hackathon) {
  return [
    hackathon.title,
    hackathon.description,
    hackathon.problemStatement,
    hackathon.problem_statement,
    hackathon.theme,
    ...hackathonTags(hackathon),
  ].filter(Boolean).join(' ');
}

function matchingValues(values, candidates, comparator = domainTermsMatch) {
  return values.filter((value) =>
    candidates.some((candidate) => comparator(value, candidate))
  );
}

function ideaTokens(ideas) {
  return normalizedList(ideas).flatMap((idea) =>
    normalizeTerm(idea)
      .split(' ')
      .filter((token) => (token.length > 2 || ['ai', 'ml', 'ux', 'ui'].includes(token))
        && !IDEA_STOP_WORDS.has(token))
  );
}

function historyMatch(previous, hackathon) {
  const sharedDomains = matchingValues(hackathonDomains(previous), hackathonDomains(hackathon));
  const sharedSkills = matchingValues(
    hackathonSkills(previous),
    hackathonSkills(hackathon),
    (left, right) => normalizeTerm(left) === normalizeTerm(right)
  );
  const candidateKeywords = new Set(ideaTokens([hackathonText(hackathon)]));
  const sharedKeywords = [...new Set(ideaTokens([hackathonText(previous)]))]
    .filter((keyword) => candidateKeywords.has(keyword));
  const matched = sharedDomains.length > 0
    || sharedSkills.length > 0
    || sharedKeywords.length >= 2;
  return {
    matched,
    terms: [...new Set([...sharedDomains, ...sharedSkills, ...sharedKeywords])],
  };
}

function hasHistoricalSignals(hackathon) {
  return hackathonDomains(hackathon).length > 0
    || hackathonSkills(hackathon).length > 0
    || ideaTokens([hackathonText(hackathon)]).length > 0;
}

function addFactor(factors, key, label, values, matched, comparator) {
  if (!values.length) return;
  const matchedValues = matched || matchingValues(values, [], comparator);
  const ratio = matchedValues.length / values.length;
  const weight = RECOMMENDATION_WEIGHTS[key];
  factors.push({
    key,
    label,
    weight,
    earned: Math.round(weight * ratio),
    possible: weight,
    matched: matchedValues,
  });
}

function scoreHackathon(hackathon, profile, history = []) {
  const preferences = profile.preferences || {};
  const interests = normalizedList([
    ...(Array.isArray(preferences.interests) ? preferences.interests : []),
    ...(Array.isArray(preferences.domains) ? preferences.domains : []),
  ]);
  const skills = normalizedList(profile.skills);
  const technologies = normalizedList(
    Array.isArray(preferences.technologies) ? preferences.technologies : []
  );
  const ideas = normalizedList(
    Array.isArray(preferences.ideas)
      ? preferences.ideas
      : Array.isArray(preferences.hackathonIdeas)
        ? preferences.hackathonIdeas
        : []
  );
  const domains = hackathonDomains(hackathon);
  const eventSkills = hackathonSkills(hackathon);
  const eventText = hackathonText(hackathon);
  const factors = [];

  if (interests.length) {
    addFactor(
      factors,
      'domain',
      'Domain match',
      interests,
      matchingValues(interests, domains)
    );
  }
  if (skills.length) {
    addFactor(
      factors,
      'skill',
      'Skill match',
      skills,
      matchingValues(skills, eventSkills, (left, right) => normalizeTerm(left) === normalizeTerm(right))
    );
  }
  if (technologies.length) {
    const matchedTechnologies = technologies.filter((technology) =>
      eventSkills.some((skill) => normalizeTerm(skill) === normalizeTerm(technology))
      || hackathonTags(hackathon).some((tag) => normalizeTerm(tag) === normalizeTerm(technology))
      || termInText(technology, eventText)
    );
    addFactor(factors, 'technology', 'Technology match', technologies, matchedTechnologies);
  }
  const keywords = ideaTokens(ideas);
  if (keywords.length) {
    const matchedKeywords = keywords.filter((keyword) => termInText(keyword, eventText));
    addFactor(factors, 'idea', 'Idea keyword match', keywords, matchedKeywords);
  }

  const usableHistory = history.filter(hasHistoricalSignals);
  const matchedHistory = usableHistory.filter((previous) =>
    historyMatch(previous, hackathon).matched
  );
  if (usableHistory.length) {
    const weight = RECOMMENDATION_WEIGHTS.history;
    factors.push({
      key: 'history',
      label: 'Registration history',
      weight,
      earned: Math.round(weight * matchedHistory.length / usableHistory.length),
      possible: weight,
      matched: matchedHistory.map((entry) => entry.title).filter(Boolean),
    });
  }

  const possible = factors.reduce((sum, factor) => sum + factor.possible, 0);
  const earned = factors.reduce((sum, factor) => sum + factor.earned, 0);
  const reasons = [
    ...matchingValues(interests, domains).map((value) => `Matches your interest in ${value}`),
    ...matchingValues(skills, eventSkills, (left, right) =>
      normalizeTerm(left) === normalizeTerm(right)
    ).map((value) => `Matches your ${value} skill`),
    ...technologies.filter((technology) =>
      eventSkills.some((skill) => normalizeTerm(skill) === normalizeTerm(technology))
      || hackathonTags(hackathon).some((tag) => normalizeTerm(tag) === normalizeTerm(technology))
      || termInText(technology, eventText)
    ).map((value) => `Matches your interest in ${value}`),
  ];

  if (keywords.length) {
    const matchedKeywords = [...new Set(keywords.filter((keyword) => termInText(keyword, eventText)))];
    if (matchedKeywords.length) {
      reasons.push(`Matches idea keywords: ${matchedKeywords.slice(0, 4).join(', ')}`);
    }
  }

  if (matchedHistory.length) {
    const shared = historyMatch(matchedHistory[0], hackathon).terms.slice(0, 2);
    reasons.push(
      `Similar to ${matchedHistory.length === 1 ? 'a hackathon' : `${matchedHistory.length} hackathons`} you registered for${shared.length ? ` through ${shared.join(', ')}` : ''}`
    );
  }

  const hasUserSignals = Boolean(interests.length || skills.length || technologies.length || keywords.length);
  const hasHistorySignals = usableHistory.length > 0;
  const score = possible ? Math.round((earned / possible) * 100) : null;

  return {
    worthScore: score,
    matchType: 'personalized',
    scoreBreakdown: {
      earned,
      possible,
      factors,
      methodology: 'Weighted overlap with your domains, skills, technologies, hackathon ideas, and registered-event history. Only supplied or inferred matching signals contribute.',
    },
    recommendationReasons: [...new Set(reasons)],
    hasUserSignals,
    hasHistorySignals,
  };
}

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isAvailable(hackathon, now) {
  if (
    hackathon.is_hidden === true
    || hackathon.isHidden === true
    || hackathon.is_active === false
    || hackathon.isActive === false
    || ['inactive', 'completed'].includes(String(hackathon.status || '').toLowerCase())
  ) {
    return false;
  }

  const registrationDeadline = parseDate(
    hackathon.registrationDeadline || hackathon.registration_deadline
  );
  if (registrationDeadline && registrationDeadline < now) return false;

  if (!registrationDeadline) {
    const submissionDeadline = parseDate(
      hackathon.submissionDeadline || hackathon.submission_deadline
    );
    if (submissionDeadline && submissionDeadline < now) return false;
  }

  const eventEnd = parseDate(hackathon.eventEndDate || hackathon.event_end_date || hackathon.event_end);
  if (eventEnd && eventEnd < now) return false;
  return true;
}

function registrationKeys(hackathon) {
  return [hackathon.hackathon_id, hackathon.slug, hackathon._id]
    .filter(Boolean)
    .map(String);
}

function duplicateKey(hackathon) {
  if (hackathon.dedupeKey) return `dedupe:${normalizeTerm(hackathon.dedupeKey)}`;
  const url = String(hackathon.url || hackathon.sourceUrl || hackathon.source_url || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '');
  if (url) return `url:${url}`;
  const year = String(
    hackathon.registrationDeadline || hackathon.registration_deadline
    || hackathon.eventStartDate || hackathon.event_start_date || ''
  ).slice(0, 4);
  const rawOrganizer = hackathon.organizerName || hackathon.organizer;
  const organizer = typeof rawOrganizer === 'string' ? rawOrganizer : rawOrganizer?.name;
  return `title:${normalizeTerm(hackathon.title)}|${normalizeTerm(organizer)}|${year}`;
}

function deduplicateHackathons(hackathons) {
  const seen = new Set();
  return hackathons.filter((hackathon) => {
    const key = duplicateKey(hackathon);
    if (!key || key === 'title:||' || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function deadlineOrder(hackathon) {
  const deadline = parseDate(hackathon.registrationDeadline || hackathon.registration_deadline);
  return deadline ? deadline.getTime() : Number.MAX_SAFE_INTEGER;
}

async function getRecommendations(userId, query = {}, now = new Date()) {
  const limit = Math.min(Math.max(Number(query.limit) || DEFAULT_RECOMMENDATION_LIMIT, 1), 50);
  const user = await User.findById(userId).select('skills preferences').lean();
  if (!user) {
    const error = new Error('User not found');
    error.status = 404;
    error.code = 'USER_NOT_FOUND';
    throw error;
  }

  const filter = {
    ...visibleFilter(),
    is_active: { $ne: false },
    isActive: { $ne: false },
    status: { $nin: ['inactive', 'completed'] },
    ...availableDeadlineFilter(now),
  };
  const candidates = await Hackathon.find(filter)
    .sort({ updatedAt: -1 })
    .limit(CANDIDATE_LIMIT)
    .lean();
  const eligible = deduplicateHackathons(candidates.filter((hackathon) => isAvailable(hackathon, now)));
  const registrations = await Registration.find({
    user: userId,
    $or: [
      { registered: true },
      { status: { $in: REGISTRATION_STATUSES } },
    ],
  }).select('hackathon createdAt').sort({ createdAt: -1 }).limit(100).lean();
  const registeredKeys = new Set(registrations.map((entry) => String(entry.hackathon)));
  const historyKeys = [...registeredKeys];
  const objectIdHistoryKeys = historyKeys.filter((key) => /^[a-f\d]{24}$/i.test(key));
  const [history, registrationCounts] = await Promise.all([
    historyKeys.length
      ? Hackathon.find({
          $or: [
            { hackathon_id: { $in: historyKeys } },
            { slug: { $in: historyKeys } },
            ...(objectIdHistoryKeys.length ? [{ _id: { $in: objectIdHistoryKeys } }] : []),
          ],
        }).lean()
      : [],
    eligible.length
      ? Registration.aggregate([
          {
            $match: {
              hackathon: { $in: eligible.flatMap(registrationKeys) },
              $or: [
                { registered: true },
                { status: { $in: REGISTRATION_STATUSES } },
              ],
            },
          },
          { $group: { _id: '$hackathon', count: { $sum: 1 } } },
        ])
      : [],
  ]);
  const historyByKey = new Map(
    history.flatMap((hackathon) => registrationKeys(hackathon).map((key) => [key, hackathon]))
  );
  const historyEvents = [...registeredKeys]
    .map((key) => historyByKey.get(key))
    .filter(Boolean);
  const popularity = new Map(registrationCounts.map((entry) => [String(entry._id), entry.count]));
  const unregistered = eligible.filter((hackathon) =>
    !registrationKeys(hackathon).some((key) => registeredKeys.has(key))
  );

  const personalized = unregistered
    .map((hackathon) => ({
      hackathon,
      score: scoreHackathon(hackathon, user, historyEvents),
    }))
    .filter(({ score }) =>
      score.recommendationReasons.length > 0
      && (score.hasUserSignals || score.hasHistorySignals)
    )
    .sort((left, right) =>
      right.score.worthScore - left.score.worthScore
      || String(left.hackathon.title).localeCompare(String(right.hackathon.title))
    );

  let items;
  let total;
  if (personalized.length) {
    total = personalized.length;
    items = personalized.slice(0, limit).map(({ hackathon, score }) => ({
      ...serialize(hackathon),
      worthScore: score.worthScore,
      matchType: score.matchType,
      scoreBreakdown: score.scoreBreakdown,
      recommendationReasons: score.recommendationReasons,
    }));
  } else if (!user.skills?.length
    && !user.preferences?.interests?.length
    && !user.preferences?.domains?.length
    && !user.preferences?.technologies?.length
    && !user.preferences?.ideas?.length
    && !user.preferences?.hackathonIdeas?.length
    && !historyEvents.some(hasHistoricalSignals)) {
    total = unregistered.length;
    items = unregistered
      .map((hackathon) => {
        const keys = registrationKeys(hackathon);
        const registeredCount = keys.reduce((count, key) => count + (popularity.get(key) || 0), 0);
        const registrationDeadline = hackathon.registrationDeadline || hackathon.registration_deadline;
        const validDeadline = parseDate(registrationDeadline);
        const reason = registeredCount
          ? `Popular with ${registeredCount} HackHub ${registeredCount === 1 ? 'builder' : 'builders'}`
          : validDeadline
            ? `Registration is open until ${validDeadline.toISOString()}`
            : 'Active listing available to explore';
        return {
          ...serialize(hackathon),
          worthScore: null,
          matchType: registeredCount ? 'popular' : 'general',
          scoreBreakdown: null,
          recommendationReasons: [reason],
          popularityCount: registeredCount,
        };
      })
      .sort((left, right) =>
        right.popularityCount - left.popularityCount
        || deadlineOrder(left) - deadlineOrder(right)
        || String(left.title).localeCompare(String(right.title))
      )
      .slice(0, limit);
  } else {
    items = [];
    total = 0;
  }

  return {
    items,
    total,
    candidateCount: eligible.length,
  };
}

module.exports = {
  getRecommendations,
  scoreHackathon,
  RECOMMENDATION_WEIGHTS,
};
