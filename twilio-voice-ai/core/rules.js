// rules.js — a small, factual consumer-protection knowledge base.
// The agent only cites what is in this file. It is plain-language information,
// not legal advice. Every entry names the rule, the clock the company is on,
// and where to escalate next.

export const REGIONS = ['US', 'EU', 'UK', 'KR'];

export const CLAIM_TYPES = {
  recurring_charge: {
    label: 'Recurring charge / subscription trap',
    plain: 'A subscription kept billing after you cancelled, or auto-renewed without a clear reminder.',
  },
  unauthorized_charge: {
    label: 'Unauthorized charge',
    plain: 'A charge you never agreed to.',
  },
  refund_not_received: {
    label: 'Refund promised but never paid',
    plain: 'A refund was approved or owed, and the money never arrived.',
  },
  defective_product: {
    label: 'Defective or misdescribed product',
    plain: 'What arrived is broken, wrong, or not what was advertised.',
  },
  late_delivery: {
    label: 'Late or missing delivery',
    plain: 'Paid for something that never arrived or arrived far too late.',
  },
  service_not_delivered: {
    label: 'Paid-for service not delivered',
    plain: 'A service was paid for and not provided (or cut short).',
  },
  billing_error: {
    label: 'Billing error',
    plain: 'The bill is wrong: double charge, wrong amount, or a charge after cancellation.',
  },
  other: {
    label: 'Other consumer dispute',
    plain: 'A consumer problem that does not fit a standard label.',
  },
};

export const RULES = {
  US: {
    fcba: {
      id: 'US-FCBA',
      name: 'Fair Credit Billing Act (billing error dispute, 15 U.S.C. §1666)',
      plain:
        'For a wrong charge on a credit card, you can send a written billing-error notice to the card issuer. The issuer must acknowledge it within 30 days and resolve it within two billing cycles (at most 90 days). You can withhold payment on the disputed amount while it is investigated.',
      clock: 'Send within 60 days of the statement showing the charge.',
      escalation: 'card_issuer',
    },
    reg_e: {
      id: 'US-REG-E',
      name: 'Electronic Fund Transfer Act / Regulation E (12 C.F.R. §1005.11)',
      plain:
        'For an unauthorized debit-card, ACH or bank transfer, tell your bank. If you report within 60 days of the statement, the bank must investigate within 10 business days (45 days if it gives provisional credit in the meantime). Your liability for unauthorized transfers is capped if you report promptly.',
      clock: 'Report within 60 days of the statement showing the transfer.',
      escalation: 'bank',
    },
    ftc_act: {
      id: 'US-FTC-5',
      name: 'FTC Act §5 (unfair or deceptive practices)',
      plain:
        'Charging for something a customer cancelled, or hiding renewal terms, can be an unfair or deceptive practice. You can report it to the FTC at ReportFraud.ftc.gov and to your state Attorney General, who can act on patterns of complaints.',
      clock: 'No deadline to report.',
      escalation: 'regulator',
    },
    auto_renew: {
      id: 'US-ARL',
      name: 'State automatic-renewal laws (e.g., California ARL, New York GBL §527-a) and the FTC negative-option rulemaking',
      plain:
        'Many states require clear disclosure of automatic renewals and easy online cancellation. A charge that continued after a documented cancellation is a strong basis for a refund demand and a state Attorney General complaint.',
      clock: 'Ask for the refund as soon as you notice; state laws vary.',
      escalation: 'regulator',
    },
    small_claims: {
      id: 'US-SMALL-CLAIMS',
      name: 'Small claims court',
      plain:
        'For an unresolved money dispute, small claims court is designed for people without lawyers. Limits vary by state (often $5,000 to $12,500). Filing fees are usually modest and some states allow remote hearings.',
      clock: 'Deadlines vary by state (often 2 to 6 years).',
      escalation: 'small_claims',
    },
  },
  EU: {
    withdrawal: {
      id: 'EU-CRD-9',
      name: 'Consumer Rights Directive 2011/83/EU, Article 9 (14-day right of withdrawal)',
      plain:
        'For most distance purchases (online, phone, mail), you can withdraw within 14 days without giving a reason and get a full refund. The trader must refund within 14 days of your withdrawal notice and cannot charge more than the standard delivery cost.',
      clock: '14 days from delivery (or from contract conclusion for services).',
      escalation: 'regulator',
    },
    conformity: {
      id: 'EU-SGD-10',
      name: 'Sale of Goods Directive (EU) 2019/771, Article 10 (conformity)',
      plain:
        'Goods must match the description and work as advertised. For a defective product the seller must repair, replace, or reduce the price / refund. In most EU countries you have at least two years from delivery to raise it.',
      clock: '2 years from delivery.',
      escalation: 'regulator',
    },
    odr: {
      id: 'EU-ADR',
      name: 'National consumer authority / ADR body (e.g., EU ODR platform, national ombudsman)',
      plain:
        'If the trader ignores a formal complaint, you can file with your national consumer authority or an alternative dispute resolution (ADR) body. The EU Online Dispute Resolution platform and the European Consumer Centres Network (ECC-Net) can help across borders.',
      clock: 'No strict deadline; keep the complaint record.',
      escalation: 'regulator',
    },
  },
  UK: {
    cra: {
      id: 'UK-CRA-2015',
      name: 'Consumer Rights Act 2015',
      plain:
        'Goods must be of satisfactory quality and match the description. Within 30 days you have a short-term right to reject for a full refund; after that you can request repair or replacement, and a price reduction or final right to reject.',
      clock: '30 days for a full refund; 6 years in England and Wales to bring a claim.',
      escalation: 'regulator',
    },
    cc_14: {
      id: 'UK-CCR-2013',
      name: 'Consumer Contracts Regulations 2013 (14-day cancellation)',
      plain:
        'For most online or phone purchases you can cancel within 14 days of receiving the goods and get a full refund, including standard delivery.',
      clock: '14 days from delivery.',
      escalation: 'regulator',
    },
  },
  KR: {
    ecommerce: {
      id: 'KR-ECOM-17',
      name: '전자상거래 등에서의 소비자보호에 관한 법률 제17조 (청약철회)',
      plain:
        '온라인·전화로 산 물건은 원칙적으로 물건을 받은 날부터 7일 안에 청약철회(환불)를 요청할 수 있습니다. 디지털 콘텐츠·용역은 제공이 시작되면 제한될 수 있습니다.',
      clock: '물건 수령일부터 7일.',
      escalation: 'regulator',
    },
    dispute: {
      id: 'KR-1372',
      name: '소비자기본법·소비자분쟁해결기준 (1372 소비자상담센터 / 한국소비자원)',
      plain:
        '사업자와 해결이 안 되면 1372 소비자상담센터에 상담하고, 필요하면 한국소비자원에 피해구제를 신청할 수 있습니다. 분쟁해결기준은 품목별 환불·교환 기준을 정해 두고 있습니다.',
      clock: '사건을 알게 된 날부터 빠를수록 좋습니다.',
      escalation: 'regulator',
    },
  },
};

// Which rules apply to which claim type + region, in the order they are cited.
const BY_TYPE = {
  recurring_charge: ['fcba', 'auto_renew', 'ftc_act', 'small_claims'],
  unauthorized_charge: ['fcba', 'reg_e', 'ftc_act', 'small_claims'],
  refund_not_received: ['fcba', 'reg_e', 'ftc_act', 'small_claims'],
  defective_product: ['ftc_act', 'small_claims'],
  late_delivery: ['fcba', 'ftc_act', 'small_claims'],
  service_not_delivered: ['fcba', 'ftc_act', 'small_claims'],
  billing_error: ['fcba', 'reg_e', 'ftc_act', 'small_claims'],
  other: ['ftc_act', 'small_claims'],
};

const BY_TYPE_EU = {
  recurring_charge: ['withdrawal', 'odr'],
  unauthorized_charge: ['withdrawal', 'odr'],
  refund_not_received: ['withdrawal', 'odr'],
  defective_product: ['conformity', 'odr'],
  late_delivery: ['withdrawal', 'odr'],
  service_not_delivered: ['withdrawal', 'odr'],
  billing_error: ['withdrawal', 'odr'],
  other: ['odr'],
};

const BY_TYPE_UK = {
  recurring_charge: ['cc_14', 'cra'],
  unauthorized_charge: ['cc_14', 'cra'],
  refund_not_received: ['cc_14', 'cra'],
  defective_product: ['cra'],
  late_delivery: ['cc_14', 'cra'],
  service_not_delivered: ['cc_14', 'cra'],
  billing_error: ['cc_14', 'cra'],
  other: ['cra'],
};

const BY_TYPE_KR = {
  recurring_charge: ['ecommerce', 'dispute'],
  unauthorized_charge: ['ecommerce', 'dispute'],
  refund_not_received: ['ecommerce', 'dispute'],
  defective_product: ['ecommerce', 'dispute'],
  late_delivery: ['ecommerce', 'dispute'],
  service_not_delivered: ['ecommerce', 'dispute'],
  billing_error: ['ecommerce', 'dispute'],
  other: ['dispute'],
};

const MAPS = { US: BY_TYPE, EU: BY_TYPE_EU, UK: BY_TYPE_UK, KR: BY_TYPE_KR };

/**
 * Rules that apply to a claim. `paymentMethod` refines the order: card disputes
 * cite the credit-card billing rule first, bank transfers cite Reg E first.
 */
export function rulesFor(claimType, region = 'US', paymentMethod = 'card') {
  const type = CLAIM_TYPES[claimType] ? claimType : 'other';
  const reg = RULES[region] ? region : 'US';
  const keys = (MAPS[reg][type] || MAPS[reg].other).slice();
  if (reg === 'US' && paymentMethod === 'bank') {
    const i = keys.indexOf('reg_e');
    if (i > 0) keys.unshift(keys.splice(i, 1)[0]);
  }
  return keys.map((k) => ({ ...RULES[reg][k], region: reg }));
}

export function escalationPlan(claimType, region = 'US', paymentMethod = 'card') {
  const rules = rulesFor(claimType, region, paymentMethod);
  if (region === 'US') {
    const steps = [];
    if (paymentMethod === 'card' && ['recurring_charge', 'unauthorized_charge', 'refund_not_received', 'billing_error'].includes(claimType)) {
      steps.push({ id: 'card_issuer', title: 'Card issuer billing dispute', url: 'https://www.consumerfinance.gov/complaint/', detail: 'Submit the written dispute to your card issuer (FCBA). Many issuers accept it by phone after you file, but the written notice preserves your rights.' });
    }
    if (paymentMethod === 'bank' && ['unauthorized_charge', 'refund_not_received', 'billing_error'].includes(claimType)) {
      steps.push({ id: 'bank', title: 'Bank error notice (Regulation E)', url: 'https://www.consumerfinance.gov/complaint/', detail: 'Tell your bank in writing within 60 days of the statement.' });
    }
    steps.push({ id: 'regulator', title: 'State Attorney General + FTC complaint', url: 'https://reportfraud.ftc.gov/', detail: 'File the same case file with your state AG consumer protection division and the FTC.' });
    steps.push({ id: 'small_claims', title: 'Small claims court', url: 'https://www.usa.gov/small-claims-court', detail: 'If the amount is still unpaid, file a small claims case — usually no lawyer needed.' });
    return steps;
  }
  if (region === 'EU' || region === 'UK') {
    return [
      { id: 'regulator', title: region === 'EU' ? 'National consumer authority / ECC-Net' : 'Citizens Advice / Trading Standards', url: region === 'EU' ? 'https://www.eccnet.eu/' : 'https://www.citizensadvice.org.uk/', detail: 'Escalate with the complaint record.' },
      { id: 'small_claims', title: 'Small claims procedure', url: '', detail: 'For unresolved money claims.' },
    ];
  }
  return [
    { id: 'regulator', title: '1372 소비자상담센터 → 한국소비자원 피해구제', url: 'https://www.kca.go.kr/', detail: '상담 후 피해구제 신청.' },
  ];
}
