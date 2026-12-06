import { createSurveyDay } from './survey.js';

const DIMENSIONS = new Set(['roles', 'organizations', 'industries', 'goals', 'experience']);
const responseEntries = response => {
  const entries = [['roles', response.role]];
  if (response.organization) entries.push(['organizations', response.organization]);
  for (const industry of response.industries || []) entries.push(['industries', industry]);
  for (const goal of response.goals || []) entries.push(['goals', goal]);
  if (response.experience) entries.push(['experience', response.experience]);
  return entries;
};

export class SurveyStatsStore {
  constructor(pool) {
    if (!pool || typeof pool.query !== 'function') throw new TypeError('A PostgreSQL pool is required');
    this.pool = pool;
  }

  async add(response, date) {
    const entries = responseEntries(response);
    await this.pool.query(
      `INSERT INTO public.dofeta_survey_stats AS existing (survey_date, dimension, value, response_count)
       SELECT $1::date, item.dimension, item.value, 1
       FROM unnest($2::text[], $3::text[]) AS item(dimension, value)
       ON CONFLICT (survey_date, dimension, value)
       DO UPDATE SET response_count = existing.response_count + EXCLUDED.response_count`,
      [date, entries.map(([dimension]) => dimension), entries.map(([, value]) => value)],
    );
  }

  async list({ from = '', to = '' } = {}) {
    const { rows } = await this.pool.query(
      `SELECT survey_date::text AS date, dimension, value, response_count::text AS response_count
       FROM public.dofeta_survey_stats
       WHERE ($1::date IS NULL OR survey_date >= $1::date)
         AND ($2::date IS NULL OR survey_date <= $2::date)
       ORDER BY survey_date, dimension, value`,
      [from || null, to || null],
    );
    const days = new Map();
    for (const row of rows) {
      if (!DIMENSIONS.has(row.dimension)) continue;
      const count = Number(row.response_count);
      if (!Number.isSafeInteger(count) || count < 1) continue;
      let day = days.get(row.date);
      if (!day) {
        day = createSurveyDay(row.date);
        days.set(row.date, day);
      }
      day[row.dimension][row.value] = count;
    }
    return [...days.values()];
  }
}
