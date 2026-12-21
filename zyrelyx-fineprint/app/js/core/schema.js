// Fineprint core/schema.js — tiny JSON Schema subset validator + contract schemas.
// No dependencies. Supports: type, required, properties, items, enum, minimum, maximum,
// minItems, additionalProperties(false), nullable (type array).

export function validateSchema(schema, value, path = '$') {
  const errors = [];
  if (!schema || typeof schema !== 'object') return errors;

  if (schema.nullable && value === null) return errors;
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const ok = types.some((t) => typeMatches(t, value));
    if (!ok) {
      errors.push(`${path}: expected ${types.join('|')}, got ${typeOf(value)}`);
      return errors;
    }
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path}: '${String(value)}' not in enum`);
  }
  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) errors.push(`${path}: < minimum ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) errors.push(`${path}: > maximum ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errors.push(`${path}: too few items`);
    if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${path}: too many items`);
    if (schema.items) value.forEach((v, i) => errors.push(...validateSchema(schema.items, v, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (schema.required) {
      for (const k of schema.required) {
        if (!(k in value) || value[k] === undefined) errors.push(`${path}: missing required '${k}'`);
      }
    }
    if (schema.properties) {
      for (const [k, sub] of Object.entries(schema.properties)) {
        if (k in value && value[k] !== undefined) errors.push(...validateSchema(sub, value[k], `${path}.${k}`));
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const k of Object.keys(value)) {
        if (!(k in schema.properties)) errors.push(`${path}: unexpected property '${k}'`);
      }
    }
  }
  return errors;
}

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function typeMatches(t, v) {
  switch (t) {
    case 'string': return typeof v === 'string';
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'integer': return Number.isInteger(v);
    case 'boolean': return typeof v === 'boolean';
    case 'array': return Array.isArray(v);
    case 'object': return v !== null && typeof v === 'object' && !Array.isArray(v);
    case 'null': return v === null;
    default: return false;
  }
}

export const EVIDENCE_SCHEMA = {
  type: 'object',
  required: ['quote', 'start', 'end'],
  properties: { quote: { type: 'string' }, start: { type: 'integer' }, end: { type: 'integer' } },
};

export const FIELD_SCHEMA = {
  type: 'object',
  required: ['value', 'confidence', 'evidence', 'status'],
  properties: {
    value: {},
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    evidence: { type: 'array', items: EVIDENCE_SCHEMA },
    status: { type: 'string', enum: ['extracted', 'assumed', 'missing', 'needs_human', 'rejected'] },
  },
};

const FIELD = { $ref: 'Field' };

export const DEAL_RECORD_SCHEMA = {
  type: 'object',
  required: [
    'parties', 'compensation', 'payment_terms', 'deliverables', 'deadlines',
    'usage_rights', 'exclusivity', 'disclosure', 'termination', 'renewal', 'governing',
  ],
  properties: {
    parties: { type: 'object', properties: { brand: FIELD, creator: FIELD } },
    compensation: { type: 'object', properties: { fee: FIELD, currency: FIELD, product: FIELD, commission_pct: FIELD, affiliate_code: FIELD } },
    payment_terms: { type: 'object', properties: { net_days: FIELD, trigger: FIELD, invoice_method: FIELD } },
    deliverables: FIELD,
    deadlines: { type: 'object', properties: { draft_due: FIELD, posting_due: FIELD, approval_sla_days: FIELD, revisions: FIELD } },
    usage_rights: { type: 'object', properties: { term: FIELD, channels: FIELD, paid_amplification: FIELD, secondary_use: FIELD, whitelisting: FIELD } },
    exclusivity: { type: 'object', properties: { term: FIELD, category: FIELD } },
    disclosure: FIELD,
    termination: { type: 'object', properties: { kill_fee_pct: FIELD, deletion_right: FIELD } },
    renewal: FIELD,
    governing: { type: 'object', properties: { late_fee_pct: FIELD, governing_law: FIELD, indemnity: FIELD } },
  },
};

export const FINDING_SCHEMA = {
  type: 'object',
  required: ['id', 'rule_id', 'severity', 'title_en', 'title_ko', 'why_en', 'why_ko', 'clause_evidence', 'basis', 'redline_en', 'redline_ko'],
  properties: {
    id: { type: 'string' },
    rule_id: { type: 'string' },
    severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low', 'info'] },
    title_en: { type: 'string' },
    title_ko: { type: 'string' },
    why_en: { type: 'string' },
    why_ko: { type: 'string' },
    benchmark: { type: 'string' },
    clause_evidence: { type: 'array', items: EVIDENCE_SCHEMA },
    basis: { type: 'string', enum: ['clause', 'absence'] },
    redline_en: { type: 'string' },
    redline_ko: { type: 'string' },
    source_url: { type: 'string' },
  },
};

export const COUNSEL_OUTPUT_SCHEMA = {
  type: 'object',
  required: ['findings', 'checked_rules', 'negotiation'],
  properties: {
    findings: { type: 'array', items: FINDING_SCHEMA },
    checked_rules: { type: 'array', items: { type: 'string' } },
    negotiation: {
      type: 'object',
      required: ['must_have', 'tradeable', 'walk_away'],
      properties: { must_have: { type: 'string' }, tradeable: { type: 'string' }, walk_away: { type: 'string' } },
    },
  },
};

export const TIMELINE_ITEM_SCHEMA = {
  type: 'object',
  required: ['id', 'date', 'category', 'label_en', 'label_ko', 'detail_en', 'detail_ko'],
  properties: {
    id: { type: 'string' },
    date: { type: 'string' },
    time: { type: 'string' },
    category: { type: 'string' },
    label_en: { type: 'string' },
    label_ko: { type: 'string' },
    detail_en: { type: 'string' },
    detail_ko: { type: 'string' },
  },
};

export const DRAFT_SCHEMA = {
  type: 'object',
  required: ['id', 'kind', 'subject', 'body', 'status'],
  properties: {
    id: { type: 'string' },
    kind: { type: 'string', enum: ['redline_request', 'overdue_nudge_1', 'overdue_nudge_2', 'overdue_escalation'] },
    subject: { type: 'string' },
    body: { type: 'string' },
    status: { type: 'string', enum: ['draft', 'approved'] },
    citations: { type: 'array', items: { type: 'string' } },
  },
};

export const BUNDLE_SCHEMA = {
  type: 'object',
  required: ['schema', 'run_id', 'created_at', 'document', 'deal', 'findings', 'timeline', 'drafts', 'chain'],
  properties: {
    schema: { type: 'string', enum: ['fineprint.bundle.v1'] },
    run_id: { type: 'string' },
    created_at: { type: 'string' },
    document: { type: 'object' },
    deal: { type: 'object' },
    findings: { type: 'array' },
    timeline: { type: 'array' },
    drafts: { type: 'array' },
    injection_flags: { type: 'array' },
    chain: { type: 'array' },
  },
};
