// companies.js — where a written complaint goes.
// Demo registry uses fictional companies on example domains so test calls never
// reach a real company. In production this would resolve the company's
// published complaint / legal notice address (and a registered agent where the
// law requires one) from a maintained registry.

export const COMPANIES = [
  {
    id: 'peak-fitness',
    name: 'Peak Fitness',
    aliases: ['peak fitness', 'peak gym', 'peak fitness club', 'peak'],
    type: 'gym',
    complaintEmail: 'billing@peak-fitness.example',
    legalNoticeEmail: 'legal@peak-fitness.example',
    regulator: 'State Attorney General (consumer protection division)',
  },
  {
    id: 'northwind-air',
    name: 'Northwind Air',
    aliases: ['northwind air', 'northwind airlines', 'northwind airways', 'northwind'],
    type: 'airline',
    complaintEmail: 'customer.relations@northwind-air.example',
    legalNoticeEmail: 'legal@northwind-air.example',
    regulator: 'U.S. Department of Transportation (air travel complaints)',
  },
  {
    id: 'streamly',
    name: 'Streamly',
    aliases: ['streamly', 'streamly tv', 'streamly plus'],
    type: 'subscription',
    complaintEmail: 'billing@streamly.example',
    legalNoticeEmail: 'legal@streamly.example',
    regulator: 'State Attorney General (automatic renewal)',
  },
  {
    id: 'quickship',
    name: 'QuickShip',
    aliases: ['quickship', 'quick ship', 'quickship delivery'],
    type: 'delivery',
    complaintEmail: 'claims@quickship.example',
    legalNoticeEmail: 'legal@quickship.example',
    regulator: 'State Attorney General / FTC',
  },
  {
    id: 'aurora-home',
    name: 'Aurora Home Warranty',
    aliases: ['aurora home warranty', 'aurora home', 'aurora warranty'],
    type: 'home-service',
    complaintEmail: 'claims@aurora-home.example',
    legalNoticeEmail: 'legal@aurora-home.example',
    regulator: 'State Insurance Department / Attorney General',
  },
  {
    id: 'brightlane',
    name: 'BrightLane Rentals',
    aliases: ['brightlane', 'bright lane', 'brightlane rentals', 'brightlane car rental'],
    type: 'rental',
    complaintEmail: 'disputes@brightlane.example',
    legalNoticeEmail: 'legal@brightlane.example',
    regulator: 'State Attorney General',
  },
  {
    id: 'solace-mobile',
    name: 'Solace Mobile',
    aliases: ['solace mobile', 'solace', 'solace telecom'],
    type: 'telecom',
    complaintEmail: 'billing@solace-mobile.example',
    legalNoticeEmail: 'legal@solace-mobile.example',
    regulator: 'FCC Consumer Complaint Center / State PUC',
  },
];

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Find a company in the registry by fuzzy alias match.
 * Returns { company, matchedBy } or null.
 */
export function resolveCompany(text) {
  const n = norm(text);
  if (!n) return null;
  // Longest alias first so "aurora home warranty" beats "aurora home".
  const all = COMPANIES.flatMap((c) => c.aliases.map((a) => ({ alias: a, c }))).sort(
    (a, b) => b.alias.length - a.alias.length,
  );
  for (const { alias, c } of all) {
    if (n.includes(alias)) return { ...c, matchedBy: alias };
  }
  return null;
}

/** Build a case-specific recipient for a company not in the registry. */
export function unknownCompany(name) {
  const clean = String(name || 'The company').trim() || 'The company';
  const slug = norm(clean).split(' ').slice(0, 3).join('-') || 'company';
  return {
    id: slug,
    name: clean,
    aliases: [],
    type: 'unknown',
    complaintEmail: `complaints@${slug}.example`,
    legalNoticeEmail: `legal@${slug}.example`,
    regulator: 'State Attorney General (consumer protection division)',
    unverified: true,
  };
}

export function findCompanyByName(name) {
  return resolveCompany(name) || unknownCompany(name);
}
