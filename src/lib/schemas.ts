import { z } from 'zod';

// ============================================================================
// Reusable primitives
// ============================================================================

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Dato må være på formatet YYYY-MM-DD');

export const optionalIsoDateSchema = z
  .union([isoDateSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => (val === '' || val === undefined ? null : val));

export const tickerSchema = z
  .string()
  .trim()
  .min(1, 'Ticker kan ikke være tom')
  .max(24, 'Ticker er for lang')
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,23}$/, 'Ugyldig ticker-format')
  .refine((val) => !val.includes('..'), 'Ticker kan ikke inneholde ".."')
  .transform((val) => val.toUpperCase());

export const periodSchema = z
  .string()
  .trim()
  .min(2, 'Periode kan ikke være tom')
  .max(20, 'Periode er for lang')
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,19}$/, 'Ugyldig periode-format (f.eks. 2026-Q3)');

export const currencySchema = z
  .string()
  .trim()
  .min(3)
  .max(6)
  .transform((val) => val.toUpperCase());

export const companyStatusSchema = z.enum(['portfolio', 'watchlist']);
export const assetTypeSchema = z.enum(['equity', 'index_fund']);
export const convictionSchema = z.enum(['Høy', 'Middels', 'Lav']);
export const thesisImpactSchema = z.enum(['Styrket', 'Uendret', 'Svekket']);

// ============================================================================
// Accounts & Savings Rate History
// ============================================================================

export const accountCategorySchema = z.enum(['investment', 'savings']);

export const rateHistoryEntrySchema = z.object({
  effective_date: isoDateSchema,
  rate_pct: z.coerce
    .number()
    .finite()
    .min(0, 'Rentesats må være minst 0 %')
    .max(20, 'Rentesats kan ikke overstige 20 %'),
  note: z.string().trim().optional(),
});

export const rateHistorySchema = z
  .array(rateHistoryEntrySchema)
  .superRefine((entries, ctx) => {
    const seenDates = new Set<string>();
    entries.forEach((entry, index) => {
      if (seenDates.has(entry.effective_date)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'effective_date'],
          message: `Duplikat renteendringsdato: ${entry.effective_date}`,
        });
      }
      seenDates.add(entry.effective_date);
    });
  });

export const accountSchema = z
  .object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    provider: z.string().trim().min(1),
    type: z.string().trim().min(1),
    category: accountCategorySchema,
    currency: currencySchema.default('NOK'),
    cash: z.coerce.number().finite().default(0),
    interest_rate_pct: z.coerce
      .number()
      .finite()
      .min(0, 'Rentesats må være minst 0 %')
      .max(20, 'Rentesats kan ikke overstige 20 %')
      .nullable()
      .optional(),
    opening_date: optionalIsoDateSchema,
    last_reconciled_date: optionalIsoDateSchema,
    rate_history: rateHistorySchema.optional(),
  })
  .superRefine((account, ctx) => {
    if (account.category === 'savings' && account.cash < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['cash'],
        message: 'Sparekonto kan ikke ha negativ saldo.',
      });
    }
  });

export const accountsFileSchema = z.object({
  accounts: z.array(accountSchema).default([]),
});

export const createAccountInputSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[a-z0-9][a-z0-9_-]{0,47}$/i, 'Konto-ID kan kun inneholde bokstaver, tall, bindestrek og understrek')
    .transform((val) => val.toLowerCase())
    .optional(),
  name: z.string().trim().min(1, 'Kontonavn er påkrevd'),
  provider: z.string().trim().min(1, 'Bank eller megler er påkrevd'),
  type: z.string().trim().min(1, 'Kontotype er påkrevd'),
  category: accountCategorySchema,
  currency: currencySchema.optional().default('NOK'),
  initial_balance: z.coerce
    .number()
    .finite()
    .min(0, 'Startsaldo kan ikke være negativ')
    .optional()
    .default(0),
  opening_date: optionalIsoDateSchema,
  interest_rate_pct: z.coerce
    .number()
    .finite()
    .min(0, 'Rentesats må være minst 0 %')
    .max(20, 'Rentesats kan ikke overstige 20 %')
    .nullable()
    .optional(),
});

export const updateAccountInputSchema = z.object({
  name: z.string().trim().min(1, 'Kontonavn kan ikke være tomt').optional(),
  provider: z.string().trim().min(1, 'Bank eller megler kan ikke være tomt').optional(),
  type: z.string().trim().min(1, 'Kontotype kan ikke være tom').optional(),
  currency: currencySchema.optional(),
  cash: z.coerce.number().finite().optional(),
  interest_rate_pct: z.coerce
    .number()
    .finite()
    .min(0, 'Rentesats må være minst 0 %')
    .max(20, 'Rentesats kan ikke overstige 20 %')
    .nullable()
    .optional(),
  opening_date: optionalIsoDateSchema,
});

export const deleteTransactionsBatchSchema = z.object({
  ids: z
    .array(z.string().trim().min(1, 'Ugyldig transaksjons-ID'))
    .min(1, 'Minst én transaksjons-ID må oppgis'),
});

export const savingsEventInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('transaction'),
    type: z.enum(['opening_balance', 'deposit', 'withdrawal']),
    date: isoDateSchema,
    amount: z.coerce.number().finite().positive('Beløp må være større enn 0'),
    note: z.string().trim().optional(),
  }),
  z.object({
    action: z.literal('rate_change'),
    effective_date: isoDateSchema,
    rate_pct: z.coerce
      .number()
      .finite()
      .min(0, 'Rentesats må være minst 0 %')
      .max(20, 'Rentesats kan ikke overstige 20 %'),
    note: z.string().trim().optional(),
  }),
  z.object({
    action: z.literal('reconcile_interest'),
    date: isoDateSchema,
    actual_interest_nok: z.coerce
      .number()
      .finite()
      .min(0, 'Faktisk rentebeløp kan ikke være negativt'),
    note: z.string().trim().optional(),
  }),
]);

// ============================================================================
// Transactions
// ============================================================================

export const transactionTypeSchema = z.enum([
  'opening_balance',
  'buy',
  'sell',
  'dividend',
  'deposit',
  'withdrawal',
  'interest',
]);

export const transactionSchema = z.object({
  id: z.string().min(1),
  date: isoDateSchema,
  account_id: z.string().trim().min(1),
  ticker: z
    .string()
    .trim()
    .min(1)
    .transform((val) => val.toUpperCase()),
  type: transactionTypeSchema,
  shares: z.coerce.number().finite().nonnegative(),
  price: z.coerce.number().finite().nonnegative(),
  currency: currencySchema.default('NOK'),
  fx_rate: z.coerce.number().finite().positive().default(1),
  fee: z.coerce.number().finite().nonnegative().default(0),
  note: z.string().default(''),
  withholding_tax_pct: z.coerce.number().finite().min(0).max(100).nullable().optional(),
  withholding_tax_amount: z.coerce.number().finite().nonnegative().nullable().optional(),
  gross_amount: z.coerce.number().finite().nonnegative().nullable().optional(),
  is_extraordinary: z.boolean().optional(),
});

export const newTransactionInputSchema = z.object({
  date: isoDateSchema,
  account_id: z.string().trim().min(1, 'Konto er påkrevd'),
  ticker: z
    .string()
    .trim()
    .min(1, 'Ticker er påkrevd')
    .transform((val) => val.toUpperCase()),
  type: transactionTypeSchema,
  shares: z.coerce.number().finite().nonnegative(),
  price: z.coerce.number().finite().nonnegative(),
  currency: currencySchema.default('NOK'),
  fx_rate: z.coerce.number().finite().positive().default(1),
  fee: z.coerce.number().finite().nonnegative().optional().default(0),
  note: z.string().optional().default(''),
  withholding_tax_pct: z.coerce.number().finite().min(0).max(100).nullable().optional(),
  withholding_tax_amount: z.coerce.number().finite().nonnegative().nullable().optional(),
  gross_amount: z.coerce.number().finite().nonnegative().nullable().optional(),
  is_extraordinary: z.boolean().optional(),
  updateAccountCash: z.boolean().optional(),
});

// ============================================================================
// Company & Thesis
// ============================================================================

export const companyConfigSchema = z.object({
  ticker: tickerSchema,
  name: z.string().trim().min(1),
  exchange: z.string().trim().default(''),
  currency: currencySchema.default('NOK'),
  sector: z.string().trim().default('Annet'),
  country: z.string().trim().default(''),
  status: companyStatusSchema.default('watchlist'),
  asset_type: assetTypeSchema.optional().default('equity'),
  next_earnings_date: optionalIsoDateSchema,
  website: z.string().trim().nullable().optional(),
  ir_url: z.string().trim().nullable().optional(),
  newsweb_issuer: z.string().trim().nullable().optional(),
  tags: z.array(z.string().trim()).default([]),
});

export const thesisFrontmatterSchema = z.object({
  ticker: tickerSchema,
  status: companyStatusSchema.default('watchlist'),
  conviction: convictionSchema.optional().default('Høy'),
  target_weight_pct: z.coerce.number().finite().min(0).max(100).optional().default(0),
  last_updated: z.string().trim().min(1),
});

export const updateThesisInputSchema = z
  .object({
    frontmatter: thesisFrontmatterSchema.partial().optional(),
    content: z.string().optional(),
    titleHeading: z.string().optional(),
    coreThesis: z.string().optional(),
    killCriteria: z.array(z.string()).optional(),
    decisionLog: z.array(z.string()).optional(),
    organicBodyMarkdown: z.string().optional(),
  })
  .refine(
    (data) =>
      data.content !== undefined ||
      data.organicBodyMarkdown !== undefined ||
      data.coreThesis !== undefined ||
      data.killCriteria !== undefined ||
      data.decisionLog !== undefined,
    'Enten `content` eller strukturerte tese-felt må sendes med.'
  );

export const thesisAiAssistInputSchema = z.object({
  instruction: z.string().trim().min(1, 'Instruksjon er påkrevd').max(4000),
  snippet: z.string().max(30000).optional(),
  currentMarkdown: z.string().max(100000),
  imageBase64: z.string().max(10_000_000).optional(),
  imageMimeType: z
    .enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
    .optional(),
});

// ============================================================================
// Valuation & Valuation History
// ============================================================================

export const valuationModelTypeSchema = z.enum(['driver', 'dcf', 'target_price']);
export const driverMetricTypeSchema = z.enum(['eps', 'fcf_per_share', 'revenue_per_share']);

export const valuationBaselineSchema = z.object({
  revenue_per_share: z.coerce.number().finite().nullable().default(null),
  eps: z.coerce.number().finite().nullable().default(null),
  fcf_per_share: z.coerce.number().finite().nullable().default(null),
  net_debt_per_share: z.coerce.number().finite().default(0),
  shares_millions: z.coerce.number().finite().nullable().default(null),
});

export const valuationProbabilitiesSchema = z.object({
  bear: z.coerce.number().finite().min(0).max(100).default(25),
  base: z.coerce.number().finite().min(0).max(100).default(50),
  bull: z.coerce.number().finite().min(0).max(100).default(25),
});

export const driverScenarioSchema = z.object({
  metric_cagr_pct: z.coerce.number().finite().min(-80).max(200),
  buyback_pct: z.coerce.number().finite().min(-50).max(50).default(0),
  dividend_yield_pct: z.coerce.number().finite().min(0).max(50).default(0),
  exit_multiple: z.coerce.number().finite().nonnegative(),
});

export const driverModelConfigSchema = z.object({
  metric: driverMetricTypeSchema.default('eps'),
  multiple_label: z.string().trim().min(1).default('P/E'),
  scenarios: z.object({
    bear: driverScenarioSchema,
    base: driverScenarioSchema,
    bull: driverScenarioSchema,
  }),
});

export const dcfModelConfigSchema = z.object({
  fcf_per_share: z.coerce.number().finite().nullable().default(null),
  growth_years_1_5_pct: z.coerce.number().finite().min(-60).max(150).default(8),
  discount_rate_pct: z.coerce.number().finite().min(1).max(40).default(10),
  terminal_growth_pct: z.coerce.number().finite().min(-5).max(15).default(2),
  net_debt_per_share: z.coerce.number().finite().default(0),
});

export const targetPriceModelConfigSchema = z.object({
  dividend_yield_pct: z.coerce.number().finite().min(0).max(50).default(0),
  scenarios: z.object({
    bear: z.coerce.number().finite().nonnegative().nullable().default(null),
    base: z.coerce.number().finite().nonnegative().nullable().default(null),
    bull: z.coerce.number().finite().nonnegative().nullable().default(null),
  }),
});

export const valuationConfigSchema = z.object({
  ticker: tickerSchema,
  currency: currencySchema.default('NOK'),
  active_model: valuationModelTypeSchema.default('driver'),
  horizon_years: z.coerce.number().int().min(1).max(15).default(4),
  is_evaluated: z.boolean().optional(),
  current_price_override: z.coerce.number().finite().positive().nullable().default(null),
  buy_below: z.coerce.number().finite().positive().nullable().default(null),
  sell_above: z.coerce.number().finite().positive().nullable().default(null),
  baseline: valuationBaselineSchema,
  probabilities: valuationProbabilitiesSchema,
  driver_model: driverModelConfigSchema,
  dcf_model: dcfModelConfigSchema,
  target_price_model: targetPriceModelConfigSchema,
});

export const valuationHistoryEntrySchema = z.object({
  id: z.string().trim().min(1),
  date: isoDateSchema,
  comment: z.string().default(''),
  active_model: valuationModelTypeSchema,
  price_at_save: z.coerce.number().finite().nullable().default(null),
  weighted_cagr_pct: z.coerce.number().finite().nullable().default(null),
  bear_cagr_pct: z.coerce.number().finite().nullable().default(null),
  base_cagr_pct: z.coerce.number().finite().nullable().default(null),
  bull_cagr_pct: z.coerce.number().finite().nullable().default(null),
  dcf_intrinsic_value: z.coerce.number().finite().nullable().default(null),
  margin_of_safety_pct: z.coerce.number().finite().nullable().default(null),
  snapshot: valuationConfigSchema,
});

export const valuationHistoryFileSchema = z.object({
  ticker: tickerSchema,
  entries: z.array(valuationHistoryEntrySchema).default([]),
});

// ============================================================================
// Dividends (dividends.yaml & confirm endpoint)
// ============================================================================

export const dividendFrequencySchema = z.enum([
  'annual',
  'semi_annual',
  'quarterly',
  'monthly',
  'irregular',
]);

export const dividendEventOverrideSchema = z.object({
  ex_date: isoDateSchema,
  pay_date: optionalIsoDateSchema,
  amount_per_share: z.coerce.number().finite().positive('Utbytte per aksje må være positivt'),
  currency: currencySchema.optional(),
  is_extraordinary: z.boolean().optional().default(false),
  note: z.string().trim().optional(),
});

export const companyDividendsConfigSchema = z.object({
  ticker: tickerSchema,
  currency: currencySchema.default('NOK'),
  withholding_tax_pct: z.coerce.number().finite().min(0).max(50).nullable().optional(),
  frequency: dividendFrequencySchema.nullable().optional(),
  frequency_source: z.enum(['auto', 'manual']).optional(),
  annual_ordinary_dps_override: z.coerce.number().finite().nonnegative().nullable().optional(),
  next_ex_date_override: optionalIsoDateSchema,
  next_pay_date_override: optionalIsoDateSchema,
  next_dps_override: z.coerce.number().finite().nonnegative().nullable().optional(),
  events_override: z.array(dividendEventOverrideSchema).optional().default([]),
});

export const confirmDividendInputSchema = z.object({
  ticker: tickerSchema,
  account_id: z.string().trim().optional(),
  ex_date: optionalIsoDateSchema,
  pay_date: isoDateSchema,
  shares: z.coerce.number().finite().positive('Antall aksjer må være større enn 0'),
  amount_per_share: z.coerce.number().finite().positive('Utbytte per aksje må være større enn 0'),
  currency: currencySchema.default('NOK'),
  fx_rate: z.coerce.number().finite().positive().optional(),
  withholding_tax_pct: z.coerce.number().finite().min(0).max(50).optional(),
  is_extraordinary: z.boolean().optional().default(false),
  note: z.string().trim().optional(),
});

// ============================================================================
// Quarters, Documents & Briefs
// ============================================================================

export const quarterDocumentTypeSchema = z.enum([
  'report',
  'presentation',
  'transcript',
  'webcast',
]);

export const quarterDocumentSchema = z.object({
  type: quarterDocumentTypeSchema,
  label: z.string().trim().min(1),
  local_file: z.string().trim().nullable().optional(),
  source_url: z.string().trim().nullable().optional(),
  downloaded_at: optionalIsoDateSchema,
});

export const customKpiDefinitionSchema = z.object({
  key: z.string().trim().min(1),
  label: z.string().trim().min(1),
});

export const quarterMetricEntrySchema = z.object({
  period: periodSchema,
  date: z.string().trim().min(1),
  revenue: z.coerce.number().finite().nullable().default(null),
  yoy_growth_pct: z.coerce.number().finite().nullable().default(null),
  operating_margin_pct: z.coerce.number().finite().nullable().default(null),
  eps: z.coerce.number().finite().nullable().default(null),
  fcf: z.coerce.number().finite().nullable().default(null),
  reviewed: z.boolean().default(false),
  thesis_impact: thesisImpactSchema.default('Uendret'),
  kpis: z.record(z.string(), z.union([z.number(), z.string(), z.null()])).default({}),
  documents: z.array(quarterDocumentSchema).optional().default([]),
});

export const companyQuartersFileSchema = z.object({
  ticker: tickerSchema,
  currency: currencySchema.default('NOK'),
  custom_kpis: z.array(customKpiDefinitionSchema).default([]),
  quarters: z.array(quarterMetricEntrySchema).default([]),
});

export const quarterNoteFrontmatterSchema = z.object({
  ticker: tickerSchema,
  period: periodSchema,
  date: z.string().trim().min(1),
  thesis_impact: thesisImpactSchema.default('Uendret'),
  pdf_url: z.string().trim().default(''),
});

export const briefFrontmatterSchema = z.object({
  date: z.string().trim().min(1),
  title: z.string().trim().min(1),
  author: z.string().trim().default('Antigravity'),
  tickers: z.array(z.string().trim()).default([]),
});

// ============================================================================
// API Mutation Inputs
// ============================================================================

export const addCompanyInputSchema = z.object({
  ticker: tickerSchema,
  name: z.string().trim().min(1, 'Selskapsnavn er påkrevd'),
  exchange: z.string().trim().default(''),
  currency: currencySchema.default('NOK'),
  sector: z.string().trim().default('Annet'),
  country: z.string().trim().default(''),
  status: companyStatusSchema.default('watchlist'),
  asset_type: assetTypeSchema.optional().default('equity'),
  conviction: convictionSchema.optional().default('Høy'),
  target_weight_pct: z.coerce.number().finite().min(0).max(100).optional().default(0),
  next_earnings_date: optionalIsoDateSchema,
  website: z.string().trim().nullable().optional(),
  ir_url: z.string().trim().nullable().optional(),
  newsweb_issuer: z.string().trim().nullable().optional(),
  tags: z.array(z.string().trim()).optional().default([]),
  current_price: z.coerce.number().finite().positive().nullable().optional(),
  baseline: valuationBaselineSchema.partial().optional(),
});

export const renameCompanyTickerSchema = z.object({
  newTicker: tickerSchema,
});

export const upsertQuarterInputSchema = z.object({
  period: periodSchema,
  date: z.string().trim().optional(),
  revenue: z.coerce.number().finite().nullable().optional(),
  yoy_growth_pct: z.coerce.number().finite().nullable().optional(),
  operating_margin_pct: z.coerce.number().finite().nullable().optional(),
  eps: z.coerce.number().finite().nullable().optional(),
  fcf: z.coerce.number().finite().nullable().optional(),
  reviewed: z.boolean().optional(),
  thesis_impact: thesisImpactSchema.optional(),
  kpis: z.record(z.string(), z.union([z.number(), z.string(), z.null()])).optional(),
  custom_kpis: z.array(customKpiDefinitionSchema).optional(),
  documents: z.array(quarterDocumentSchema).optional(),
  noteContent: z.string().optional(),
  pdf_url: z.string().trim().optional(),
});

export const saveNewsNoteInputSchema = z.object({
  ticker: tickerSchema,
  title: z.string().trim().min(1, 'Tittel er påkrevd'),
  date: z.string().trim().optional(),
  url: z.string().trim().optional(),
  source: z.string().trim().optional(),
  summary: z.string().trim().optional(),
  section: z.enum(['news_notes', 'decision_log']).optional().default('news_notes'),
});

export const nordnetImportRequestSchema = z.object({
  mode: z.enum(['preview', 'commit']),
  csvText: z.string().optional(),
  csvBase64: z.string().optional(),
  defaultAccountId: z.string().trim().optional(),
  openingBalanceDate: isoDateSchema.optional(),
  accountMapping: z.record(z.string(), z.string()).optional(),
  rows: z
    .array(
      z.object({
        date: isoDateSchema,
        account_id: z.string().trim().min(1),
        ticker: z.string().trim().min(1),
        type: transactionTypeSchema,
        shares: z.coerce.number().finite().nonnegative(),
        price: z.coerce.number().finite().nonnegative(),
        currency: currencySchema,
        fx_rate: z.coerce.number().finite().positive(),
        fee: z.coerce.number().finite().nonnegative(),
        note: z.string(),
        withholding_tax_pct: z.coerce.number().finite().min(0).max(100).nullable().optional(),
        withholding_tax_amount: z.coerce.number().finite().nonnegative().nullable().optional(),
        gross_amount: z.coerce.number().finite().nonnegative().nullable().optional(),
        is_extraordinary: z.boolean().optional(),
        asset_type: assetTypeSchema.optional(),
        rawSecurity: z.string().trim().optional(),
        lastPrice: z.coerce.number().finite().positive().optional(),
      })
    )
    .optional(),
});

export const historyRangeSchema = z.enum(['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y', 'MAX']);
export const performanceModeSchema = z.enum(['actual_twr', 'backtest']);
