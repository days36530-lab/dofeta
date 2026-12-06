import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import '../public/assets/js/profile.js';

const Profile = globalThis.DofetaProfile;

test('survey branches include only the relevant questions for every role', () => {
  assert.deepEqual(Profile.getVisibleSteps({}), ['role', 'organization', 'industries', 'goals', 'experience']);
  const expected = {
    developer: ['role', 'goals'],
    founder: ['role', 'organization', 'goals', 'experience'],
    employee: ['role', 'organization', 'goals', 'experience'],
    worker: ['role', 'organization', 'goals', 'experience'],
    freelancer: ['role', 'organization', 'goals', 'experience'],
    student: ['role', 'goals', 'experience'],
    user: ['role', 'goals', 'experience'],
    other: ['role', 'goals', 'experience']
  };
  for (const [role, steps] of Object.entries(expected)) {
    assert.deepEqual(Profile.getVisibleSteps({ role }), steps, role);
  }
  assert.deepEqual(Profile.getVisibleSteps({ role: 'founder', organization: 'small' }), ['role', 'organization', 'industries', 'goals', 'experience']);
  assert.deepEqual(Profile.getVisibleSteps({ role: 'founder', organization: 'none' }), ['role', 'organization', 'goals', 'experience']);
});

test('profile validation rejects unknown values, unsafe Other text, and excessive selections', () => {
  const base = { role: 'founder', organization: 'individual', industries: ['it'], goals: ['site'], experience: 'basic' };
  assert.equal(Profile.validateAnswers({ ...base, role: 'visitor' }).valid, false);
  assert.equal(Profile.validateAnswers({ ...base, organization: 'unknown' }).valid, false);
  assert.equal(Profile.validateAnswers({ ...base, industries: ['it', 'manufacturing', 'retail', 'media'] }).valid, false);
  assert.equal(Profile.validateAnswers({ ...base, goals: ['buy', 'sell', 'learn'] }).valid, false);
  assert.equal(Profile.validateAnswers({ ...base, industryOther: 'x'.repeat(41) }).valid, false);
  assert.equal(Profile.validateAnswers({ ...base, industryOther: 'https://example.com' }).valid, false);
});

test('anonymous survey payload drops Other text and manufacturing detail', () => {
  const answers = {
    role: 'founder',
    organization: 'small',
    industries: ['manufacturing'],
    industryOther: 'локальный текст',
    manufacturingDetail: ['sewing'],
    goals: ['site'],
    experience: 'basic'
  };
  assert.deepEqual(Profile.surveyPayload(answers), {
    role: 'founder',
    organization: 'small',
    industries: ['manufacturing'],
    goals: ['site'],
    experience: 'basic'
  });
});

test('shared fetch wrapper omits user identity only for anonymous survey requests', async () => {
  const requests = [];
  const values = new Map();
  const sandbox = {
    window: {
      fetch: async (url, options) => {
        requests.push({ url, options });
        return { status: 200 };
      }
    },
    localStorage: {
      getItem: key => values.get(key) || null,
      setItem: (key, value) => values.set(key, value)
    },
    crypto: { randomUUID: () => 'test-user-id' },
    document: { cookie: '' },
    location: { href: 'https://dofeta.example/market.html', origin: 'https://dofeta.example' },
    URL
  };
  const source = readFileSync(new URL('../public/common.js', import.meta.url), 'utf8');
  runInNewContext(source, sandbox);

  await sandbox.window.fetch('/api/survey', { headers: { 'Content-Type': 'application/json', 'X-User-Id': 'forged' } });
  await sandbox.window.fetch('/api/projects', { headers: { 'Content-Type': 'application/json' } });

  assert.equal(requests[0].options.headers['X-User-Id'], undefined);
  assert.equal(requests[1].options.headers['X-User-Id'], 'test-user-id');
});

test('personalization suggests clothing storefront and ranks matching products without hiding others', () => {
  const profile = {
    role: 'founder',
    organization: 'individual',
    industries: ['manufacturing'],
    manufacturingDetail: ['sewing'],
    goals: ['site'],
    experience: 'basic'
  };
  const personalized = Profile.personalize(profile);
  assert.equal(personalized.headline, 'Сайт для вашего бизнеса');
  assert.equal(personalized.simpleLanguage, true);
  assert.equal(personalized.cards[0].id, 'clothing');
  assert.match(personalized.cards[0].title, /одежды/i);

  const developer = { role: 'developer', goals: ['learn'] };
  const items = [
    { id: 'plain', tags: [] },
    { id: 'template', tags: ['template'] },
    { id: 'it', tags: ['it'] }
  ];
  assert.deepEqual(Profile.rankCatalog(items, developer).map(item => item.id), ['it', 'template', 'plain']);
  assert.deepEqual(Profile.rankCatalog(items, developer, 'price-asc').map(item => item.id), ['plain', 'template', 'it']);
});
