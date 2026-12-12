'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  scoreHackathon,
  RECOMMENDATION_WEIGHTS,
} = require('../src/services/hackathonRankingService');

describe('hackathon recommendation scoring', () => {
  it('uses only supplied matching signals and normalizes weighted overlap to 0–100', () => {
    const result = scoreHackathon(
      {
        domains: ['AI'],
        skills: ['React', 'FastAPI'],
        description: 'Tools for sustainable agriculture.',
      },
      {
        skills: ['React', 'Python'],
        preferences: {
          interests: ['AI', 'Healthcare'],
          technologies: ['FastAPI'],
          ideas: ['sustainable agriculture'],
        },
      }
    );

    assert.equal(result.worthScore, 74);
    assert.deepEqual(result.scoreBreakdown.factors.map((factor) => factor.key), [
      'domain',
      'skill',
      'technology',
      'idea',
    ]);
    assert.deepEqual(result.recommendationReasons, [
      'Matches your interest in AI',
      'Matches your React skill',
      'Matches your interest in FastAPI',
      'Matches idea keywords: sustainable, agriculture',
    ]);
    assert.equal(result.scoreBreakdown.factors[0].weight, RECOMMENDATION_WEIGHTS.domain);
  });

  it('matches the onboarding AI / Machine Learning domain to AI listings', () => {
    const result = scoreHackathon(
      { domains: ['AI'] },
      { skills: [], preferences: { interests: ['AI / Machine Learning'] } }
    );

    assert.equal(result.worthScore, 100);
    assert.deepEqual(result.recommendationReasons, ['Matches your interest in AI / Machine Learning']);
  });

  it('explains history matches only when registered events share actual domains or skills', () => {
    const result = scoreHackathon(
      {
        title: 'Future health build',
        domains: ['Healthcare'],
        skills: ['Python'],
      },
      { skills: [], preferences: {} },
      [{
        title: 'Past health build',
        domains: ['Healthcare'],
        skills: ['Python'],
      }]
    );

    assert.equal(result.worthScore, 100);
    assert.equal(result.scoreBreakdown.factors[0].key, 'history');
    assert.deepEqual(result.recommendationReasons, [
      'Similar to a hackathon you registered for through Healthcare, Python',
    ]);
  });

  it('uses shared theme and problem keywords from registrations without structured tags', () => {
    const result = scoreHackathon(
      {
        title: 'Sustainable agriculture challenge',
        description: 'Community crop monitoring for local farms.',
      },
      { skills: [], preferences: {} },
      [{
        title: 'Sustainable agriculture weekend',
        description: 'Community crop monitoring for local farms.',
      }]
    );

    assert.equal(result.worthScore, 100);
    assert.match(result.recommendationReasons[0], /registered for through sustainable, agriculture/);
  });

  it('does not score unrelated listings from generic date or listing details', () => {
    const result = scoreHackathon(
      {
        title: 'Orbital tools',
        domains: ['Space'],
        skills: ['C++'],
        description: 'Build tools for satellite data.',
      },
      {
        skills: ['React'],
        preferences: {
          interests: ['Healthcare'],
          technologies: ['Python'],
          ideas: ['food access'],
        },
      }
    );

    assert.equal(result.worthScore, 0);
    assert.deepEqual(result.recommendationReasons, []);
  });
});
