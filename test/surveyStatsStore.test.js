import test from 'node:test';
import assert from 'node:assert/strict';
import { SurveyStatsStore } from '../src/lib/surveyStatsStore.js';

test('survey aggregate writes atomically with categorical values only', async () => {
  let call;
  const store = new SurveyStatsStore({
    query: async (sql, values) => {
      call = { sql, values };
      return { rows: [] };
    }
  });

  await store.add({
    role: 'founder',
    organization: 'small',
    industries: ['manufacturing'],
    goals: ['site', 'sell'],
    experience: 'basic'
  }, '2026-12-06');

  assert.match(call.sql, /INSERT INTO public\.dofeta_survey_stats/);
  assert.match(call.sql, /ON CONFLICT \(survey_date, dimension, value\)/);
  assert.match(call.sql, /existing\.response_count \+ EXCLUDED\.response_count/);
  assert.deepEqual(call.values, [
    '2026-12-06',
    ['roles', 'organizations', 'industries', 'goals', 'goals', 'experience'],
    ['founder', 'small', 'manufacturing', 'site', 'sell', 'basic']
  ]);
});

test('survey aggregate reads date-filtered counts into the admin response shape', async () => {
  let call;
  const store = new SurveyStatsStore({
    query: async (sql, values) => {
      call = { sql, values };
      return {
        rows: [
          { date: '2026-12-06', dimension: 'roles', value: 'founder', response_count: '4' },
          { date: '2026-12-06', dimension: 'industries', value: 'manufacturing', response_count: '2' },
          { date: '2026-12-06', dimension: 'goals', value: 'site', response_count: '3' },
          { date: '2026-12-06', dimension: 'unknown', value: 'private', response_count: '1' }
        ]
      };
    }
  });

  const days = await store.list({ from: '2026-12-01', to: '2026-12-31' });

  assert.deepEqual(call.values, ['2026-12-01', '2026-12-31']);
  assert.match(call.sql, /survey_date >= \$1::date/);
  assert.match(call.sql, /survey_date <= \$2::date/);
  assert.deepEqual(days, [{
    date: '2026-12-06',
    roles: { founder: 4 },
    organizations: {},
    industries: { manufacturing: 2 },
    goals: { site: 3 },
    experience: {}
  }]);
});
