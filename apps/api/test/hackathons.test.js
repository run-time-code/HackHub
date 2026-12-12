
'use strict';

// Regression tests for the QA fix round (owner: Senthil Raja R):
// public hackathon catalogue (F-05a), orphan-team rejection, member
// leave/remove + reopen (F-17), friendly validation messages (F-23).
// Uses an in-memory MongoDB. Run with: npm test

process.env.LOG_LEVEL = 'fatal';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');

const config = require('../src/config');
const createApp = require('../src/app');
const Hackathon = require('../models/Hackathon');
const Registration = require('../models/Registration');
const User = require('../models/User');

describe('hackathons catalogue + membership (QA fixes)', () => {
  let server;
  let base;
  let mongo;
  let leaderToken;
  let memberToken;
  let memberId;
  let outsiderToken;
  let csrfToken;
  let csrfCookie;

  let hackathon;
  let hidden;
  let recommendedHackathon;

  function sign(userId) {
    return jwt.sign(
      { id: userId, email: `${userId}@test.com`, role: 'student' },
      config.jwtSecret
    );
  }

  async function bootstrapCsrf() {
    const res = await fetch(`${base}/auth/csrf-token`);

    assert.equal(
      res.status,
      200,
      'CSRF bootstrap endpoint should return HTTP 200'
    );

    const payload = await res.json();

    assert.ok(payload.csrfToken, 'CSRF token should be returned');

    const setCookie = res.headers.get('set-cookie') || '';
    const cookie = setCookie.split(';')[0];

    assert.ok(cookie, 'CSRF cookie should be set');

    return {
      token: payload.csrfToken,
      cookie,
    };
  }

  async function api(method, path, token, body) {
    const headers = {
      'content-type': 'application/json',
      'x-csrf-token': csrfToken,
      cookie: csrfCookie,
    };

    if (token) {
      headers.authorization = `Bearer ${token}`;
    }

    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const responseText = await res.text();

    let responseBody;

    try {
      responseBody = responseText ? JSON.parse(responseText) : {};
    } catch {
      responseBody = { raw: responseText };
    }

    return {
      res,
      body: responseBody,
    };
  }

  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());

    [hackathon, hidden] = await Hackathon.create([
      {
        hackathon_id: 'pixel-hack-2026',
        title: 'Pixel Hack 2026',
      },
      {
        hackathon_id: 'hidden-hack',
        title: 'Hidden Hack',
        is_hidden: true,
      },
    ]);

    [recommendedHackathon] = await Hackathon.create([
      {
        hackathon_id: 'ai-builder-challenge',
        title: 'AI Builder Challenge',
        description: 'Build tools for responsible AI.',
        organizer: 'HackHub Labs',
        url: 'https://example.com/ai-builder',
        mode: 'online',
        location: 'Online',
        domains: ['AI'],
        skills: ['React'],
        prize_pool: '$5,000',
        registration_deadline: new Date('2030-05-01T00:00:00.000Z'),
        source: 'official',
        external_id: 'official-1',
      },
    ]);

    const leaderId = new mongoose.Types.ObjectId().toHexString();
    memberId = new mongoose.Types.ObjectId().toHexString();
    const outsiderId = new mongoose.Types.ObjectId().toHexString();

    await User.insertMany(
      [leaderId, memberId, outsiderId].map((id, index) => ({
        _id: id,
        name: `Actor ${index}`,
        email: `actor${index}@test.com`,
      }))
    );

    leaderToken = sign(leaderId);
    memberToken = sign(memberId);
    outsiderToken = sign(outsiderId);

    await new Promise((resolve, reject) => {
      server = createApp().listen(0, resolve);
      server.once('error', reject);
    });

    base = `http://localhost:${server.address().port}/api`;

    const csrf = await bootstrapCsrf();
    csrfToken = csrf.token;
    csrfCookie = csrf.cookie;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }

    if (mongo) {
      await mongo.stop();
    }
  });

  it('GET /hackathons lists visible rows with search + pagination', async () => {
    const res = await fetch(`${base}/hackathons?q=pixel&page=1&limit=10`);

    assert.equal(res.status, 200);

    const body = await res.json();

    assert.equal(body.success, true);
    assert.equal(body.data.total, 1);
    assert.equal(body.data.items[0].slug, 'pixel-hack-2026');
    assert.ok(body.data.items[0].id);
  });

  it('excludes expired deadlines and deduplicates listings before pagination', async () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    await Hackathon.create([
      {
        hackathon_id: 'expired-deadline-regression',
        title: 'Deadline Regression Expired',
        registration_deadline: yesterday,
      },
      {
        hackathon_id: 'active-deadline-regression',
        title: 'Deadline Regression Active',
        registration_deadline: tomorrow,
        submission_deadline: yesterday,
      },
      {
        hackathon_id: 'duplicate-regression-one',
        title: 'Duplicate Listing Regression',
        dedupeKey: 'duplicate-listing-regression|2026-11',
        registration_deadline: tomorrow,
      },
      {
        hackathon_id: 'duplicate-regression-two',
        title: 'Duplicate Listing Regression',
        dedupeKey: 'duplicate-listing-regression|2026-11',
        registration_deadline: tomorrow,
      },
      {
        hackathon_id: 'legacy-duplicate-regression-one',
        title: 'Legacy Crosspost Regression',
        organizerName: 'Legacy Labs',
        registration_deadline: tomorrow,
      },
      {
        hackathon_id: 'legacy-duplicate-regression-two',
        title: 'Legacy Crosspost Regression',
        organizerName: 'Legacy Labs',
        registration_deadline: tomorrow,
      },
    ]);

    const deadlineResults = await fetch(`${base}/hackathons?q=Deadline%20Regression`);
    const deadlineBody = await deadlineResults.json();
    assert.equal(deadlineBody.data.total, 1);
    assert.equal(deadlineBody.data.items[0].slug, 'active-deadline-regression');

    const duplicateResults = await fetch(
      `${base}/hackathons?q=Duplicate%20Listing%20Regression&page=1&limit=1`
    );
    const duplicateBody = await duplicateResults.json();
    assert.equal(duplicateBody.data.total, 1);
    assert.equal(duplicateBody.data.items.length, 1);

    const legacyDuplicates = await fetch(
      `${base}/hackathons?q=Legacy%20Crosspost%20Regression`
    );
    const legacyDuplicateBody = await legacyDuplicates.json();
    assert.equal(legacyDuplicateBody.data.total, 1);
    assert.equal(legacyDuplicateBody.data.items.length, 1);
  });

  it('GET /hackathons/:id accepts ObjectId or slug, hides hidden rows', async () => {
    const byId = await fetch(`${base}/hackathons/${hackathon._id}`);

    assert.equal(byId.status, 200);
    assert.equal((await byId.json()).data.slug, 'pixel-hack-2026');

    const bySlug = await fetch(`${base}/hackathons/pixel-hack-2026`);

    assert.equal(bySlug.status, 200);

    const missing = await fetch(`${base}/hackathons/nope`);

    assert.equal(missing.status, 404);

    const hiddenRow = await fetch(`${base}/hackathons/${hidden._id}`);

    assert.equal(hiddenRow.status, 404);
  });

  it('filters catalogue fields, sorts deadlines and returns counted facets', async () => {
    const filtered = await fetch(
      `${base}/hackathons?domain=AI&skill=React&mode=online&source=official&location=Online&hasPrize=true&upcoming=true&sort=deadline`
    );

    assert.equal(filtered.status, 200);

    const filteredBody = await filtered.json();

    assert.equal(filteredBody.data.total, 1);
    assert.equal(filteredBody.data.items[0].slug, 'ai-builder-challenge');

    const facets = await fetch(`${base}/hackathons/facets`);

    assert.equal(facets.status, 200);

    const facetBody = await facets.json();

    assert.ok(
      facetBody.data.domains.some(
        (facet) => facet.value === 'AI' && facet.count === 1
      )
    );

    assert.ok(
      facetBody.data.sources.some(
        (facet) => facet.value === 'official'
      )
    );

    assert.ok(
      facetBody.data.skills.some(
        (facet) => facet.value === 'React'
      )
    );

    assert.ok(
      facetBody.data.modes.some(
        (facet) => facet.value.toLowerCase() === 'online'
      )
    );

    const invalidSort = await fetch(`${base}/hackathons?sort=untrusted`);

    assert.equal(invalidSort.status, 400);
  });

  it('returns authenticated recommendations with explainable user-specific scores', async () => {
    const member = await User.findById(memberId);

    member.skills = ['React'];
    member.preferences = {
      interests: ['AI'],
      preferredMode: 'online',
    };

    await member.save();
    const expiredRecommendation = await Hackathon.create({
      hackathon_id: 'expired-recommendation',
      title: 'Expired Recommendation',
      registration_deadline: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });

    const { res, body } = await api(
      'GET',
      '/hackathons/recommendations',
      memberToken
    );

    assert.equal(res.status, 200);
    assert.equal(body.data.items[0].id, String(recommendedHackathon._id));
    assert.equal(body.data.items[0].worthScore, 100);

    assert.deepEqual(body.data.items[0].recommendationReasons, [
      'Matches your interest in AI',
      'Matches your React skill',
    ]);

    assert.match(
      body.data.items[0].scoreBreakdown.methodology,
      /Weighted overlap/
    );
    assert.ok(
      body.data.items.every((item) => item.id !== String(expiredRecommendation._id))
    );

    const unauthorized = await fetch(
      `${base}/hackathons/recommendations`
    );

    assert.equal(unauthorized.status, 401);

    const missingUserToken = sign(new mongoose.Types.ObjectId().toHexString());
    const missingUser = await api(
      'GET',
      '/hackathons/recommendations',
      missingUserToken
    );
    assert.equal(missingUser.res.status, 401);
  });

  it('uses registered-event history and excludes registered, expired, inactive, and duplicate listings', async () => {
    await Registration.deleteMany({ user: memberId });
    const member = await User.findById(memberId);
    member.skills = [];
    member.preferences = { recommendationSetupComplete: true };
    await member.save();

    await Hackathon.create([
      {
        hackathon_id: 'history-health',
        title: 'Health for All',
        domains: ['Healthcare'],
        skills: ['Python'],
        registration_deadline: new Date(Date.now() - 24 * 60 * 60 * 1000),
      },
      {
        hackathon_id: 'future-health',
        title: 'Future Health Build',
        domains: ['Healthcare'],
        skills: ['Python'],
        url: 'https://example.com/future-health',
        registration_deadline: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
      {
        hackathon_id: 'already-joined-health',
        title: 'Already Joined Health',
        domains: ['Healthcare'],
        skills: ['Python'],
        registration_deadline: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000),
      },
      {
        hackathon_id: 'expired-health',
        title: 'Expired Health',
        domains: ['Healthcare'],
        registration_deadline: new Date(Date.now() - 24 * 60 * 60 * 1000),
      },
      {
        hackathon_id: 'inactive-health',
        title: 'Inactive Health',
        domains: ['Healthcare'],
        is_active: false,
      },
      {
        hackathon_id: 'duplicate-health',
        title: 'Duplicate Health',
        domains: ['Healthcare'],
        skills: ['Python'],
        url: 'https://example.com/future-health',
        registration_deadline: new Date(Date.now() + 25 * 24 * 60 * 60 * 1000),
      },
    ]);
    await Registration.create([
      { user: memberId, hackathon: 'history-health', registered: true, status: 'completed' },
      { user: memberId, hackathon: 'already-joined-health', registered: true },
    ]);

    const { res, body } = await api(
      'GET',
      '/hackathons/recommendations',
      memberToken
    );

    assert.equal(res.status, 200);
    const futureMatches = body.data.items.filter((item) =>
      ['future-health', 'duplicate-health'].includes(item.hackathonId)
    );
    assert.equal(futureMatches.length, 1);
    assert.equal(futureMatches[0].matchType, 'personalized');
    assert.ok(futureMatches[0].recommendationReasons.some((reason) =>
      reason.includes('you registered for')
    ));
  });

  it('combines explicit interests with registration history for personalized ranking', async () => {
    await Registration.deleteMany({ user: memberId });
    const member = await User.findById(memberId);
    member.skills = ['React'];
    member.preferences = { interests: ['AI'] };
    await member.save();

    await Hackathon.create({
      hackathon_id: 'history-ai',
      title: 'Earlier AI Challenge',
      domains: ['AI'],
      skills: ['React'],
      registration_deadline: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    await Registration.create({
      user: memberId,
      hackathon: 'history-ai',
      registered: true,
      status: 'completed',
    });

    const { res, body } = await api(
      'GET',
      '/hackathons/recommendations',
      memberToken
    );
    const match = body.data.items.find((item) => item.hackathonId === 'ai-builder-challenge');

    assert.equal(res.status, 200);
    assert.ok(match);
    assert.ok(match.recommendationReasons.some((reason) => reason.includes('interest in AI')));
    assert.ok(match.recommendationReasons.some((reason) => reason.includes('React skill')));
    assert.ok(match.recommendationReasons.some((reason) => reason.includes('registered for')));
  });

  it('uses popularity for users without interests or registration history', async () => {
    await Registration.deleteMany({ user: memberId });
    const member = await User.findById(memberId);
    member.skills = [];
    member.preferences = {};
    await member.save();

    const [popular] = await Hackathon.create([{
      hackathon_id: 'popular-general-pick',
      title: 'Popular General Pick',
      registration_deadline: new Date(Date.now() + 40 * 24 * 60 * 60 * 1000),
    }]);
    await Registration.create([
      { user: new mongoose.Types.ObjectId(), hackathon: popular.hackathon_id, registered: true },
      { user: new mongoose.Types.ObjectId(), hackathon: popular.hackathon_id, registered: true },
    ]);

    const { res, body } = await api(
      'GET',
      '/hackathons/recommendations',
      memberToken
    );

    assert.equal(res.status, 200);
    assert.equal(body.data.items[0].hackathonId, 'popular-general-pick');
    assert.equal(body.data.items[0].matchType, 'popular');
    assert.equal(body.data.items[0].worthScore, null);
    assert.deepEqual(body.data.items[0].recommendationReasons, [
      'Popular with 2 HackHub builders',
    ]);
  });

  it('returns no personalized matches when available listings have no matching signals', async () => {
    await Registration.deleteMany({ user: memberId });
    const member = await User.findById(memberId);
    member.skills = [];
    member.preferences = { interests: ['Agriculture'], recommendationSetupComplete: true };
    await member.save();

    const { res, body } = await api(
      'GET',
      '/hackathons/recommendations',
      memberToken
    );

    assert.equal(res.status, 200);
    assert.deepEqual(body.data.items, []);
  });

  it('validates and stores onboarding interests and private ideas on the authenticated user', async () => {
    const payload = {
      skills: ['React'],
      interests: ['Healthcare'],
      technologies: ['FastAPI'],
      ideas: ['Accessible clinics'],
      preferredMode: 'online',
      location: 'Chennai',
    };
    const saved = await api(
      'PUT',
      '/users/me/onboarding',
      memberToken,
      payload
    );

    assert.equal(saved.res.status, 200);
    const member = await User.findById(memberId);
    assert.deepEqual(member.preferences.interests, ['Healthcare']);
    assert.deepEqual(member.preferences.technologies, ['FastAPI']);
    assert.deepEqual(member.preferences.ideas, ['Accessible clinics']);
    assert.equal(member.preferences.recommendationSetupComplete, true);

    const invalid = await api(
      'PUT',
      '/users/me/onboarding',
      memberToken,
      { ...payload, ideas: Array(6).fill('Idea') }
    );
    assert.equal(invalid.res.status, 400);

    const incomplete = await api(
      'PUT',
      '/users/me/onboarding',
      memberToken,
      { skills: [], interests: [], location: 'Chennai' }
    );
    assert.equal(incomplete.res.status, 400);
  });

  it('keeps interest updates scoped to the authenticated user', async () => {
    const member = await User.findById(memberId);
    member.preferences = { interests: ['Healthcare'] };
    await member.save();

    const changed = await api(
      'PUT',
      '/users/me',
      outsiderToken,
      { preferences: { interests: ['Space'], recommendationSetupComplete: true } }
    );
    assert.equal(changed.res.status, 200);

    const unchangedMember = await User.findById(memberId);
    const changedOutsider = await User.findById(changed.body.user.id);
    assert.deepEqual(unchangedMember.preferences.interests, ['Healthcare']);
    assert.deepEqual(changedOutsider.preferences.interests, ['Space']);
    assert.equal(changedOutsider.preferences.recommendationSetupComplete, true);

    const otherUserRoute = await api(
      'PUT',
      `/users/${memberId}/interests`,
      outsiderToken,
      { interests: ['Space'] }
    );
    assert.equal(otherUserRoute.res.status, 404);
  });

  it('POST /teams rejects unknown hackathons instead of orphaning teams', async () => {
    const fake = new mongoose.Types.ObjectId().toHexString();

    const { res, body } = await api(
      'POST',
      '/teams',
      leaderToken,
      {
        name: 'Orphan Team',
        hackathonId: fake,
      }
    );

    assert.equal(res.status, 400);
    assert.match(body.error.message, /existing hackathon/);
  });

  it('member leave/remove + reopen, permissions, friendly validation', async () => {
    const created = await api(
      'POST',
      '/teams',
      leaderToken,
      {
        name: 'QA Crew',
        hackathonId: String(hackathon._id),
        maxTeamSize: 2,
      }
    );

    assert.equal(created.res.status, 201);

    const teamId = created.body.data.id;

    // Validation messages are stable, not Mongoose internals.
    const bad = await api(
      'PATCH',
      `/teams/${teamId}`,
      leaderToken,
      { name: 'x'.repeat(200) }
    );

    assert.equal(bad.res.status, 400);
    assert.doesNotMatch(bad.body.error.message, /Path `name`/);

    // Non-leader cannot remove others.
    const denied = await api(
      'DELETE',
      `/teams/${teamId}/members/${memberId}`,
      outsiderToken
    );

    assert.equal(denied.res.status, 403);

    // Unknown member -> 404 MEMBER_NOT_FOUND.
    const unknown = await api(
      'DELETE',
      `/teams/${teamId}/members/${new mongoose.Types.ObjectId()}`,
      leaderToken
    );

    assert.equal(unknown.res.status, 404);
    assert.equal(unknown.body.error.code, 'MEMBER_NOT_FOUND');

    // Leader cannot leave without transferring.
    const leaderLeave = await api(
      'DELETE',
      `/teams/${teamId}/members/${created.body.data.leader}`,
      leaderToken
    );

    assert.equal(leaderLeave.res.status, 400);

    // Close the team, add a member, and exercise the reopen flow.
    const { Team } = require('../src/models/team');
    const { JoinRequest } = require('../src/models/joinRequest');

    const team = await Team.findById(teamId);

    team.members.push({
      user: memberId,
      role: 'member',
      joinedAt: new Date(),
    });

    team.status = 'closed';

    await team.save();

    await JoinRequest.create({
      team: team._id,
      user: memberId,
      type: 'request',
      initiatedBy: memberId,
      status: 'accepted',
    });

    const left = await api(
      'DELETE',
      `/teams/${teamId}/members/${memberId}`,
      memberToken
    );

    assert.equal(left.res.status, 200);
    assert.equal(left.body.data.status, 'open');
  });
});
