'use strict';

const sections = [
  ['personal', 'Personal details', {
    displayName: 'Preferred name', location: 'City or region', portfolio: 'Portfolio or résumé URL (HTTPS)'
  }],
  ['experience', 'Experience', {
    occupation: 'Current occupation', experience: 'Years or summary of experience',
    education: 'Education', industry: 'Current industry'
  }],
  ['skills', 'Technical skills', {
    languages: 'Programming languages', skills: 'Skills and self-assessed proficiency by topic'
  }],
  ['career', 'Career preferences', {
    targetRoles: 'Target roles', seniority: 'Target seniority', jobSearchStatus: 'Job search status',
    employmentTypes: 'Employment types', workArrangement: 'Work arrangements', locations: 'Preferred locations',
    targetIndustries: 'Target industries', targetCompanies: 'Target companies', careerGoals: 'Career goals'
  }],
  ['availability', 'Availability', {
    timezone: 'Time zone (e.g. America/Los_Angeles)', availability: 'Recurring days and times',
    frequency: 'Preferred frequency', autoScheduling: 'Allow automatic scheduling for future programs'
  }]
];
const fields = new Set(sections.flatMap(([, , labels]) => Object.keys(labels)));
const limit = key => key === 'careerGoals' ? 2000 : 300;

function parseProfile(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) return null;
  const patch = {};
  for (const [key, value] of Object.entries(body)) {
    if (!fields.has(key)) return null;
    if (key === 'autoScheduling') {
      if (typeof value !== 'boolean') return null;
      patch[key] = value;
      continue;
    }
    if (typeof value !== 'string' || value.length > limit(key) || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) return null;
    const text = value.trim();
    try {
      if (key === 'portfolio' && text) {
        const url = new URL(text);
        if (url.protocol !== 'https:' || url.username || url.password) return null;
      }
      if (key === 'timezone' && text) new Intl.DateTimeFormat('en', { timeZone: text });
    } catch { return null; }
    patch[key] = text;
  }
  return patch;
}
module.exports = { sections, limit, parseProfile };
