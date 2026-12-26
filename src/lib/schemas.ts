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
export const convictionSchema = z.enum(['Høy', 'Middels', 'Lav']);
export const thesisImpactSchema = z.enum(['Styrket', 'Uendret', 'Svekket']);

// ============================================================================
// Accounts
// ============================================================================

export const accountCategorySchema = z.enum(['investment', 'savings']);

export const accountSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  provider: z.string().trim().min(1),
  type: z.string().trim().min(1),
  category: accountCategorySchema,
  currency: currencySchema.default('NOK'),
  cash: z.coerce.number().finite().default(0),
  interest_rate_pct: z.coerce.number().finite().nullable().optional(),
});

export const accountsFileSchema = z.object({
  accounts: z.array(accountSchema).default([]),
});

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
  next_earnings_date: optionalIsoDateSchema,
  website: z.string().trim().nullable().optional(),
  ir_url: z.string().trim().nullable().optional(),
  newsweb_issuer: z.string().trim().nullable().optional(),
  tags: z.array(z.string().trim()).default([]),
});

export const thesisFrontmatterSchema = z.object({
  ticker: tickerSchema,
  status: companyStatusSchema.default('watchlist'),
  conviction: convictionSchema.default('Middels'),
  target_weight_pct: z.coerce.number().finite().min(0).max(100).default(0),
  last_updated: z.string().trim().min(1),
});

export const updateThesisInputSchema = z.object({
  frontmatter: thesisFrontmatterSchema.partial().optional(),
  content: z.string(),
});

// ============================================================================
// Valuation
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
  current_price_override: z.coerce.number().finite().positive().nullable().default(null),
  buy_below: z.coerce.number().finite().positive().nullable().default(null),
  sell_above: z.coerce.number().finite().positive().nullable().default(null),
  baseline: valuationBaselineSchema,
  probabilities: valuationProbabilitiesSchema,
  driver_model: driverModelConfigSchema,
  dcf_model: dcfModelConfigSchema,
  target_price_model: targetPriceModelConfigSchema,
});

// ============================================================================
// Quarters & Briefs
// ============================================================================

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
  conviction: convictionSchema.optional().default('Middels'),
  target_weight_pct: z.coerce.number().finite().min(0).max(100).optional().default(0),
  next_earnings_date: optionalIsoDateSchema,
  website: z.string().trim().nullable().optional(),
  ir_url: z.string().trim().nullable().optional(),
  newsweb_issuer: z.string().trim().nullable().optional(),
  tags: z.array(z.string().trim()).optional().default([]),
  current_price: z.coerce.number().finite().positive().nullable().optional(),
  baseline: valuationBaselineSchema.partial().optional(),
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
      })
    )
    .optional(),
});

export const historyRangeSchema = z.enum(['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y', 'MAX']);
