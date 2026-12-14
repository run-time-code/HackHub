
'use strict';

// Regression tests for the QA fix round (owner: Senthil Raja R):
// public hackathon catalogue (F-05a), orphan-team rejection, member
// leave/remove + reopen (F-17), friendly validation messages (F-23).
// Uses an in-memory MongoDB. Run with: npm test

process.env.LOG_LEVEL = 'fatal';
process.env.JWT_SECRET = 'hackathons-test-secret';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');

const config = require('../src/config');
const createApp = require('../src/app');
const Hackathon = require('../models/Hackathon');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');

describe('hackathons catalogue + membership (QA fixes)', () => {
  let server;
  let base;
  let mongo;
  let leaderToken;
  let memberToken;
  let memberId;
  let outsiderToken;
  let adminToken;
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
    const adminId = new mongoose.Types.ObjectId().toHexString();

    await User.insertMany(
      [leaderId, memberId, outsiderId].map((id, index) => ({
        _id: id,
        name: `Actor ${index}`,
        email: `actor${index}@test.com`,
      }))
    );
    await User.create({
      _id: adminId,
      name: 'Admin Actor',
      email: 'admin@test.com',
      role: 'admin',
    });

    leaderToken = sign(leaderId);
    memberToken = sign(memberId);
    outsiderToken = sign(outsiderId);
    adminToken = sign(adminId);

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
      'Matches your interest in ai',
      'Uses your react skill',
      'Matches your online format preference',
    ]);

    assert.match(
      body.data.items[0].scoreBreakdown.methodology,
      /heuristic/
    );
    assert.ok(
      body.data.items.every((item) => item.id !== String(expiredRecommendation._id))
    );

    const unauthorized = await fetch(
      `${base}/hackathons/recommendations`
    );

    assert.equal(unauthorized.status, 401);
  });

  it('shows sponsored recommendations only after opt-in and labels admin placements', async () => {
    const sponsored = await Hackathon.create({
      hackathon_id: 'sponsored-ai-event',
      title: 'Sponsored AI Event',
      description: 'A sponsored event matched to AI builders.',
      organizer: 'Sponsor Labs',
      sponsorName: 'Sponsor Labs',
      isSponsored: true,
      url: 'https://example.com/sponsored-ai',
      domains: ['AI'],
      skills: ['React'],
      registration_deadline: new Date('2030-07-01T00:00:00.000Z'),
    });

    const unauthorizedPromotion = await api(
      'GET',
      '/hackathons/recommendations',
      memberToken
    );
    assert.deepEqual(unauthorizedPromotion.body.data.sponsoredItems, []);

    const anonymousUpdate = await api(
      'PATCH',
      `/admin/hackathons/${sponsored.hackathon_id}/sponsorship`,
      null,
      { isSponsored: true, sponsorName: 'Sponsor Labs' }
    );
    assert.equal(anonymousUpdate.res.status, 401);

    const csrfLessUpdate = await fetch(
      `${base}/admin/hackathons/${sponsored.hackathon_id}/sponsorship`,
      {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ isSponsored: true, sponsorName: 'Sponsor Labs' }),
      }
    );
    assert.equal(csrfLessUpdate.status, 403);

    const deniedAdminUpdate = await api(
      'PATCH',
      `/admin/hackathons/${sponsored.hackathon_id}/sponsorship`,
      memberToken,
      { isSponsored: true, sponsorName: 'Sponsor Labs' }
    );
    assert.equal(deniedAdminUpdate.res.status, 403);

    const adminUpdate = await api(
      'PATCH',
      `/admin/hackathons/${sponsored.hackathon_id}/sponsorship`,
      adminToken,
      { isSponsored: true, sponsorName: 'Sponsor Labs' }
    );
    assert.equal(adminUpdate.res.status, 200);
    assert.equal(adminUpdate.body.data.isSponsored, true);
    assert.equal(adminUpdate.body.data.sponsorName, 'Sponsor Labs');

    const audit = await AuditLog.findOne({
      event: 'admin.hackathon.sponsorship.update',
    });
    assert.ok(audit);
    assert.equal(audit.success, true);
    assert.equal(audit.statusCode, 200);
    assert.match(audit.details, new RegExp(sponsored.hackathon_id));

    const unknownTarget = await api(
      'PATCH',
      '/admin/hackathons/unknown-sponsorship-target/sponsorship',
      adminToken,
      { isSponsored: false }
    );
    assert.equal(unknownTarget.res.status, 404);
    const unknownAudit = await AuditLog.findOne({
      event: 'admin.hackathon.sponsorship.update',
      details: /unknown-sponsorship-target/,
    });
    assert.ok(unknownAudit);
    assert.equal(unknownAudit.success, false);
    assert.equal(unknownAudit.statusCode, 404);

    const originalFindOneAndUpdate = Hackathon.findOneAndUpdate;
    Hackathon.findOneAndUpdate = async () => {
      throw new Error('simulated database failure');
    };
    try {
      const failedUpdate = await api(
        'PATCH',
        `/admin/hackathons/${sponsored.hackathon_id}/sponsorship`,
        adminToken,
        { isSponsored: true, sponsorName: 'Failure Sponsor' }
      );
      assert.equal(failedUpdate.res.status, 500);

      const failedAudit = await AuditLog.findOne({
        event: 'admin.hackathon.sponsorship.update',
        details: new RegExp(sponsored.hackathon_id),
        statusCode: 500,
      });
      assert.ok(failedAudit);
      assert.equal(failedAudit.success, false);
    } finally {
      Hackathon.findOneAndUpdate = originalFindOneAndUpdate;
    }

    await User.updateOne(
      { _id: memberId },
      {
        $set: {
          promotionConsent: {
            enabled: true,
            grantedAt: new Date(),
            noticeVersion: 'outdated',
          },
        },
      }
    );
    const outdatedConsent = await api(
      'GET',
      '/hackathons/recommendations',
      memberToken
    );
    assert.deepEqual(outdatedConsent.body.data.sponsoredItems, []);

    const enabled = await api(
      'PUT',
      '/users/me/promotion-consent',
      memberToken,
      { enabled: true }
    );
    assert.equal(enabled.res.status, 200);

    const personalized = await api(
      'GET',
      '/hackathons/recommendations',
      memberToken
    );
    assert.equal(personalized.body.data.sponsoredItems[0].id, String(sponsored._id));
    assert.equal(personalized.body.data.sponsoredItems[0].isSponsored, true);
    assert.equal(personalized.body.data.sponsoredItems[0].sponsorName, 'Sponsor Labs');

    await api('PUT', '/users/me/promotion-consent', memberToken, { enabled: false });
    const withdrawn = await api(
      'GET',
      '/hackathons/recommendations',
      memberToken
    );
    assert.deepEqual(withdrawn.body.data.sponsoredItems, []);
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
