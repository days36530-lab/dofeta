const roles = new Set(['developer', 'founder', 'employee', 'worker', 'freelancer', 'student', 'user', 'other']);
const organizationTypes = new Set(['individual', 'small', 'medium', 'startup', 'public', 'nonprofit', 'none']);
const industries = new Set(['it', 'manufacturing', 'retail', 'services', 'construction', 'logistics', 'education', 'media', 'finance', 'agro', 'other']);
const goals = new Set(['buy', 'sell', 'hire', 'learn', 'site', 'browse']);
const experienceLevels = new Set(['none', 'basic', 'good', 'pro']);
const organizationRoles = new Set(['founder', 'employee', 'worker', 'freelancer']);
const manufacturingDetails = new Set(['sewing', 'furniture', 'metal', 'food', 'other']);

const isStringList = (value, allowed, min, max) => Array.isArray(value)
  && value.length >= min
  && value.length <= max
  && value.every(item => typeof item === 'string' && allowed.has(item))
  && new Set(value).size === value.length;

export function sanitizeSurveyResponse(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !roles.has(input.role)) return null;
  const result = { role: input.role };
  if (organizationRoles.has(input.role)) {
    if (!organizationTypes.has(input.organization)) return null;
    result.organization = input.organization;
    if (input.organization !== 'none') {
      if (!isStringList(input.industries, industries, 1, 3)) return null;
      result.industries = [...input.industries];
    } else {
      if (input.industries !== undefined && !isStringList(input.industries, industries, 0, 0)) return null;
      result.industries = [];
    }
    if (input.manufacturingDetail !== undefined) {
      if (!result.industries.includes('manufacturing') || !isStringList(input.manufacturingDetail, manufacturingDetails, 1, 5)) return null;
      result.manufacturingDetail = [...input.manufacturingDetail];
    }
  }
  if (!isStringList(input.goals, goals, 1, 2)) return null;
  result.goals = [...input.goals];
  if (input.role !== 'developer') {
    if (!experienceLevels.has(input.experience)) return null;
    result.experience = input.experience;
  }
  return result;
}

export function createSurveyDay(date) {
  return {
    date,
    roles: {},
    organizations: {},
    industries: {},
    goals: {},
    experience: {},
  };
}

export function addSurveyResponse(day, response) {
  const count = (dimension, value) => {
    if (value !== undefined) day[dimension][value] = (day[dimension][value] || 0) + 1;
  };
  count('roles', response.role);
  count('organizations', response.organization);
  for (const value of response.industries || []) count('industries', value);
  for (const value of response.goals) count('goals', value);
  count('experience', response.experience);
  return day;
}
