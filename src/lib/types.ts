/**
 * Core domain types and API contracts for Aksjeoversikt v1.1.
 * Strict TypeScript — zero `any`.
 */

export type DataSourceType = 'env' | 'data' | 'demo';

export interface DataDirInfo {
  dir: string;
  isDemo: boolean;
  source: DataSourceType;
}

export interface DataSourceBadge {
  isDemo: boolean;
  source: DataSourceType;
  label: string;
}

// ============================================================================
// Accounts & Transactions (incl. Savings rate_history & reconciliation)
// ============================================================================

export type AccountCategory = 'investment' | 'savings';

export type KnownAccountType = 'ASK' | 'AF' | 'IKZ' | 'BSU' | 'SAVINGS' | 'OTHER';
export type AccountType = KnownAccountType | (string & {});

export interface RateHistoryEntry {
  effective_date: string; // YYYY-MM-DD
  rate_pct: number; // 0..20
  note?: string;
}

export interface Account {
  id: string;
  name: string;
  provider: string;
  type: AccountType;
  category: AccountCategory;
  currency: string;
  cash: number;
  interest_rate_pct?: number | null;
  opening_date?: string | null;
  last_reconciled_date?: string | null;
  rate_history?: RateHistoryEntry[];
}

export interface AccountsFile {
  accounts: Account[];
}

export interface CreateAccountInput {
  id?: string;
  name: string;
  provider: string;
  type: AccountType;
  category: AccountCategory;
  currency?: string;
  initial_balance?: number;
  opening_date?: string | null;
  interest_rate_pct?: number | null;
}

export interface UpdateAccountInput {
  name?: string;
  provider?: string;
  type?: AccountType;
  currency?: string;
  cash?: number;
  interest_rate_pct?: number | null;
  opening_date?: string | null;
}

export type TransactionType =
  | 'opening_balance'
  | 'buy'
  | 'sell'
  | 'dividend'
  | 'deposit'
  | 'withdrawal'
  | 'interest';

export interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD
  account_id: string;
  ticker: string; // e.g. EQNR.OL or CASH
  type: TransactionType;
  shares: number;
  price: number;
  currency: string;
  fx_rate: number;
  fee: number;
  note: string;
  withholding_tax_pct?: number | null;
  withholding_tax_amount?: number | null;
  gross_amount?: number | null;
  is_extraordinary?: boolean;
}

export interface NewTransactionInput {
  date: string;
  account_id: string;
  ticker: string;
  type: TransactionType;
  shares: number;
  price: number;
  currency: string;
  fx_rate: number;
  fee?: number;
  note?: string;
  withholding_tax_pct?: number | null;
  withholding_tax_amount?: number | null;
  gross_amount?: number | null;
  is_extraordinary?: boolean;
  /** Whether to adjust account cash for deposit/withdrawal/interest (defaults to true) */
  updateAccountCash?: boolean;
}

export type SavingsHealthIssueType =
  | 'missing_opening_date'
  | 'missing_interest_rate'
  | 'balance_mismatch'
  | 'needs_reconciliation'
  | 'bsu_yearly_limit';

export interface SavingsHealthIssue {
  type: SavingsHealthIssueType;
  severity: 'high' | 'medium' | 'low';
  message: string;
}

export interface SavingsAccountMetrics {
  accountId: string;
  currentRatePct: number;
  effectiveBalanceNok: number;
  calculatedBalanceNok: number | null;
  balanceMismatchNok: number;
  accruedInterestUnreconciledNok: number;
  accruedInterestYtdNok: number;
  paidInterestYtdNok: number;
  paidInterestTotalNok: number;
  annualInterestRunRateNok: number;
  dailyInterestNok: number;
  lastReconciledDate: string | null;
  ytdDepositsNok: number;
  bsuYearlyLimitWarning: boolean;
  healthIssues: SavingsHealthIssue[];
}

export interface SavingsPortfolioSummary {
  totalSavingsBalanceNok: number;
  accruedInterestUnreconciledNok: number;
  accruedInterestYtdNok: number;
  paidInterestTotalNok: number;
  annualInterestRunRateNok: number;
  dailyInterestNok: number;
  totalWithSavingsReturnNok: number;
  totalWithSavingsReturnPct: number;
  totalWithSavingsDailyChangeNok: number;
  totalWithSavingsDailyChangePct: number;
  lastReconciledDate: string | null;
  calculatedBalanceNok: number;
  balanceMismatchNok: number;
}

export type SavingsEventInput =
  | {
      action: 'transaction';
      type: 'opening_balance' | 'deposit' | 'withdrawal';
      date: string;
      amount: number;
      note?: string;
    }
  | {
      action: 'rate_change';
      effective_date: string;
      rate_pct: number;
      note?: string;
    }
  | {
      action: 'reconcile_interest';
      date: string;
      actual_interest_nok: number;
      note?: string;
    };

// ============================================================================
// Company & Thesis (incl. Organic Block Structure & Assets)
// ============================================================================

export type CompanyStatus = 'portfolio' | 'watchlist';
export type AssetType = 'equity' | 'index_fund';
export type ConvictionLevel = 'Høy' | 'Middels' | 'Lav';
export type ThesisImpact = 'Styrket' | 'Uendret' | 'Svekket';

export interface CompanyConfig {
  ticker: string;
  name: string;
  exchange: string;
  currency: string;
  sector: string;
  country: string;
  status: CompanyStatus;
  asset_type?: AssetType;
  next_earnings_date?: string | null;
  website?: string | null;
  ir_url?: string | null;
  newsweb_issuer?: string | null;
  tags: string[];
}

export interface ThesisFrontmatter {
  ticker: string;
  status: CompanyStatus;
  conviction: ConvictionLevel;
  target_weight_pct: number;
  last_updated: string; // YYYY-MM-DD
}

export interface DecisionLogEntry {
  date: string;
  action: string;
  details: string;
  note: string;
  rawLine: string;
}

export interface ThesisSections {
  coreThesis: string;
  moat: string[];
  catalysts: string[];
  risks: string[];
  killCriteria: string[];
  decisionLog: DecisionLogEntry[];
  newsNotes: string[];
}

export interface StructuredThesisParts {
  frontmatter: ThesisFrontmatter;
  titleHeading: string;
  coreThesis: string;
  killCriteria: string[];
  decisionLog: string[];
  organicBodyMarkdown: string;
}

export interface ThesisDocument {
  frontmatter: ThesisFrontmatter;
  content: string;
  sections: ThesisSections;
  structured?: StructuredThesisParts;
}

export interface ThesisMetaInfo {
  mtimeMs: number;
  hash: string;
  lastUpdated: string;
}

export interface AiDiffLine {
  type: 'unchanged' | 'added' | 'removed';
  text: string;
}

export interface GlobalDecisionLogEntry extends DecisionLogEntry {
  ticker: string;
  companyName: string;
  status: CompanyStatus;
}

// ============================================================================
// Valuation (3 models per company — NEVER aggregated portfolio CAGR)
// ============================================================================

export type ValuationModelType = 'driver' | 'dcf' | 'target_price';
export type DriverMetricType = 'eps' | 'fcf_per_share' | 'revenue_per_share';
export type ScenarioKey = 'bear' | 'base' | 'bull';
export type TriggerStatus = 'buy_zone' | 'sell_zone' | 'in_range';

export interface ValuationBaseline {
  revenue_per_share: number | null;
  eps: number | null;
  fcf_per_share: number | null;
  net_debt_per_share: number;
  shares_millions: number | null;
}

export interface ValuationProbabilities {
  bear: number;
  base: number;
  bull: number;
}

export interface DriverScenario {
  metric_cagr_pct: number;
  buyback_pct: number;
  dividend_yield_pct: number;
  exit_multiple: number;
}

export interface DriverModelConfig {
  metric: DriverMetricType;
  multiple_label: string;
  scenarios: {
    bear: DriverScenario;
    base: DriverScenario;
    bull: DriverScenario;
  };
}

export interface DcfModelConfig {
  fcf_per_share: number | null;
  growth_years_1_5_pct: number;
  discount_rate_pct: number;
  terminal_growth_pct: number;
  net_debt_per_share: number;
}

export interface TargetPriceModelConfig {
  dividend_yield_pct: number;
  scenarios: {
    bear: number | null;
    base: number | null;
    bull: number | null;
  };
}

export interface ValuationConfig {
  ticker: string;
  currency: string;
  active_model: ValuationModelType;
  horizon_years: number;
  is_evaluated?: boolean;
  current_price_override: number | null;
  buy_below: number | null;
  sell_above: number | null;
  baseline: ValuationBaseline;
  probabilities: ValuationProbabilities;
  driver_model: DriverModelConfig;
  dcf_model: DcfModelConfig;
  target_price_model: TargetPriceModelConfig;
}

export interface ValuationHistoryEntry {
  id: string;
  date: string; // YYYY-MM-DD
  comment: string;
  active_model: ValuationModelType;
  price_at_save: number | null;
  weighted_cagr_pct: number | null;
  bear_cagr_pct: number | null;
  base_cagr_pct: number | null;
  bull_cagr_pct: number | null;
  dcf_intrinsic_value: number | null;
  margin_of_safety_pct: number | null;
  snapshot: ValuationConfig;
}

export interface ValuationHistoryFile {
  ticker: string;
  entries: ValuationHistoryEntry[];
}

export interface ValuationDiffItem {
  field: string;
  label: string;
  previous: string | number | null;
  current: string | number | null;
  unit?: string;
}

export interface ScenarioValuationResult {
  scenario: ScenarioKey;
  projectedMetric: number | null;
  targetPrice: number | null;
  upsidePct: number | null;
  priceCagrPct: number | null;
  dividendYieldPct: number;
  totalCagrPct: number | null;
}

export interface DriverModelResult {
  valid: boolean;
  metric: DriverMetricType;
  multipleLabel: string;
  baselineMetric: number | null;
  scenarios: {
    bear: ScenarioValuationResult;
    base: ScenarioValuationResult;
    bull: ScenarioValuationResult;
  };
  weightedTargetPrice: number | null;
  weightedCagrPct: number | null;
}

export interface DcfModelResult {
  valid: boolean;
  fcfPerShare: number | null;
  pvStage1: number | null;
  pvTerminal: number | null;
  enterpriseValuePerShare: number | null;
  intrinsicValuePerShare: number | null;
  upsidePct: number | null;
  marginOfSafetyPct: number | null;
  impliedIrrPct: number | null;
}

export interface TargetPriceModelResult {
  valid: boolean;
  scenarios: {
    bear: ScenarioValuationResult;
    base: ScenarioValuationResult;
    bull: ScenarioValuationResult;
  };
  weightedTargetPrice: number | null;
  weightedCagrPct: number | null;
}

export interface DriverSensitivityCell {
  rowMetricCagrPct: number;
  colExitMultiple: number;
  targetPrice: number | null;
  totalCagrPct: number | null;
  isBaseCell: boolean;
}

export interface DriverSensitivityTable {
  rowLabel: string;
  colLabel: string;
  rows: number[];
  cols: number[];
  cells: DriverSensitivityCell[][];
}

export interface DcfSensitivityCell {
  rowDiscountRatePct: number;
  colTerminalGrowthPct: number;
  intrinsicValue: number | null;
  marginOfSafetyPct: number | null;
  upsidePct: number | null;
  isBaseCell: boolean;
}

export interface DcfSensitivityTable {
  rowLabel: string;
  colLabel: string;
  rows: number[];
  cols: number[];
  cells: DcfSensitivityCell[][];
}

export interface ValuationComputation {
  ticker: string;
  currency: string;
  currentPrice: number | null;
  horizonYears: number;
  activeModel: ValuationModelType;
  isEvaluated: boolean;
  normalizedProbabilities: {
    bear: number;
    base: number;
    bull: number;
  };
  driver: DriverModelResult;
  dcf: DcfModelResult;
  targetPrice: TargetPriceModelResult;
  /** Per-company probability-weighted CAGR (from active model) */
  weightedCagrPct: number | null;
  /** Active model scenario CAGRs (null for DCF) */
  bearCagrPct: number | null;
  baseCagrPct: number | null;
  bullCagrPct: number | null;
  /** Margin of safety (%) — from DCF if valid, otherwise discounted base target */
  marginOfSafetyPct: number | null;
  /** Intrinsic value (from DCF) or weighted target price */
  intrinsicValue: number | null;
  triggerStatus: TriggerStatus;
  buyBelow: number | null;
  sellAbove: number | null;
  distanceToBuyPct: number | null;
  distanceToSellPct: number | null;
  driverSensitivity: DriverSensitivityTable;
  dcfSensitivity: DcfSensitivityTable;
}

// ============================================================================
// Dividends Module (v1.1)
// ============================================================================

export type DividendFrequency = 'annual' | 'semi_annual' | 'quarterly' | 'monthly' | 'irregular';

export interface DividendEventOverride {
  ex_date: string; // YYYY-MM-DD
  pay_date?: string | null;
  amount_per_share: number;
  currency?: string;
  is_extraordinary?: boolean;
  note?: string;
}

export interface CompanyDividendsConfig {
  ticker: string;
  currency: string;
  withholding_tax_pct?: number | null;
  frequency?: DividendFrequency | null;
  frequency_source?: 'auto' | 'manual';
  annual_ordinary_dps_override?: number | null;
  next_ex_date_override?: string | null;
  next_pay_date_override?: string | null;
  next_dps_override?: number | null;
  events_override?: DividendEventOverride[];
}

export interface MarketDividendEvent {
  exDate: string; // YYYY-MM-DD
  payDate?: string | null;
  amount: number;
  currency: string;
  isExtraordinary?: boolean;
  note?: string;
  source: 'override' | 'market';
}

export interface DividendMarketHistory {
  ticker: string;
  currency: string;
  forwardAnnualDps: number | null;
  trailingAnnualDps: number | null;
  nextExDate: string | null;
  nextPayDate: string | null;
  events: MarketDividendEvent[];
  source: MarketDataSource;
  isStale: boolean;
}

export interface DividendStockSummary {
  ticker: string;
  name: string;
  sector: string;
  country: string;
  currency: string;
  status: CompanyStatus;
  shares: number;
  fxRateToNok: number;
  frequency: DividendFrequency;
  withholdingTaxPct: number;
  withholdingTaxSource: 'override' | 'country_default';
  annualOrdinaryDps: number;
  annualExtraordinaryDps: number;
  currentPrice: number | null;
  gavLocal: number;
  currentYieldGrossPct: number | null;
  currentYieldNetPct: number | null;
  yieldOnCostGrossPct: number | null;
  yieldOnCostNetPct: number | null;
  /** yieldOnCostNetPct - currentYieldNetPct (percentage points) */
  yieldSpreadNetPct: number | null;
  /** yieldOnCostGrossPct - currentYieldGrossPct (percentage points) */
  yieldSpreadGrossPct: number | null;
  dividendCagr3yPct: number | null;
  dividendCagr5yPct: number | null;
  payoutRatioEpsPct: number | null;
  payoutRatioFcfPct: number | null;
  projectedAnnualGrossNok: number;
  projectedAnnualNetNok: number;
  receivedYtdGrossNok: number;
  receivedYtdNetNok: number;
  receivedLtmGrossNok: number;
  receivedLtmNetNok: number;
  receivedAllTimeGrossNok: number;
  receivedAllTimeNetNok: number;
  nextExDate: string | null;
  nextPayDate: string | null;
  nextDps: number | null;
  nextIsExtraordinary: boolean;
  /** True when nextExDate/nextDps is seasonally estimated rather than formally declared (#24/v1.5) */
  nextIsEstimated?: boolean;
}

export interface MonthlyDividendPoint {
  month: string; // YYYY-MM
  label: string; // Jan, Feb, ...
  receivedNetNok: number;
  receivedGrossNok: number;
  expectedNetNok: number;
  expectedGrossNok: number;
}

export interface DividendCalendarEvent {
  id: string;
  ticker: string;
  companyName: string;
  exDate: string;
  payDate: string;
  amountPerShare: number;
  currency: string;
  fxRateToNok: number;
  sharesOnExDate: number;
  isExtraordinary: boolean;
  withholdingTaxPct: number;
  estimatedGrossNok: number;
  estimatedNetNok: number;
  confirmed: boolean;
  canConfirm: boolean;
  autoRecorded?: boolean;
  /** True only when received, explicit override, or live-declared nextExDate from market data (#24) */
  isDeclared: boolean;
  status: 'received' | 'awaiting_confirmation' | 'upcoming';
  note?: string;
}

export type DividendChangeType = 'increase' | 'cut' | 'extraordinary';

export interface DividendChangeEvent {
  id: string;
  ticker: string;
  companyName: string;
  date: string;
  changeType: DividendChangeType;
  previousDps: number | null;
  newDps: number;
  changePct: number | null;
  currency: string;
  summary: string;
}

export interface DividendSnowballPoint {
  year: number;
  calendarYear: number;
  annualNetWithoutDripNok: number;
  annualGrossWithoutDripNok: number;
  annualNetWithDripNok: number;
  annualGrossWithDripNok: number;
  cumulativeNetWithoutDripNok: number;
  cumulativeNetWithDripNok: number;
}

export interface DividendSnowballParams {
  baseAnnualNetNok: number;
  baseAnnualGrossNok: number;
  annualGrowthPct: number;
  dripEnabled: boolean;
  portfolioYieldPct: number;
  years: number;
  startYear?: number;
}

export interface DividendSnowballResult {
  params: DividendSnowballParams;
  points: DividendSnowballPoint[];
  finalYearNetNok: number;
  finalYearGrossNok: number;
  dripBonusFinalYearNetNok: number;
  totalCumulativeNetNok: number;
}

export interface DividendsSummaryTotals {
  projectedAnnualNetNok: number;
  projectedAnnualGrossNok: number;
  monthlyAverageNetNok: number;
  monthlyAverageGrossNok: number;
  receivedYtdNetNok: number;
  receivedYtdGrossNok: number;
  receivedLtmNetNok: number;
  receivedLtmGrossNok: number;
  receivedAllTimeNetNok: number;
  receivedAllTimeGrossNok: number;
  portfolioYieldOnCostNetPct: number;
  portfolioYieldOnCostGrossPct: number;
  portfolioCurrentYieldNetPct: number;
  portfolioCurrentYieldGrossPct: number;
  /** portfolioYieldOnCostNetPct - portfolioCurrentYieldNetPct (percentage points) */
  yieldSpreadNetPct: number;
  /** portfolioYieldOnCostGrossPct - portfolioCurrentYieldGrossPct (percentage points) */
  yieldSpreadGrossPct: number;
  weightedDividendGrowthPct: number | null;
  dividendPayersCount: number;
}

export interface SavingsInterestDividendBonus {
  annualProjectedInterestNok: number;
  bsuAnnualInterestNok: number;
  highYieldAnnualInterestNok: number;
  highYieldMonthlyAverageNok: number;
  receivedYtdInterestNok: number;
  receivedLtmInterestNok: number;
  receivedAllTimeInterestNok: number;
  monthlyRolling12InterestNok: Record<string, number>;
  monthlyCalendarInterestNok: Record<string, number>;
}

export interface DividendsResponse {
  dataSource: DataSourceBadge;
  summary: DividendsSummaryTotals;
  stocks: DividendStockSummary[];
  monthlySeries: MonthlyDividendPoint[];
  /** Rolling next 12 months starting from current month (e.g. 2026-12 .. 2027-11) */
  monthlyRolling12Series: MonthlyDividendPoint[];
  /** Optional BSU / high-yield savings interest bonus for combined passive income view (#25) */
  savingsInterestBonus?: SavingsInterestDividendBonus;
  calendar: DividendCalendarEvent[];
  recentChanges: DividendChangeEvent[];
  distribution: {
    byCompany: ExposureSlice[];
    bySector: ExposureSlice[];
  };
  snowball: DividendSnowballResult;
  fxRates: FxRatesResult;
}

export interface ConfirmDividendInput {
  ticker: string;
  account_id?: string;
  ex_date?: string | null;
  pay_date: string;
  shares: number;
  amount_per_share: number;
  currency: string;
  fx_rate?: number;
  withholding_tax_pct?: number;
  is_extraordinary?: boolean;
  note?: string;
}

// ============================================================================
// Quarters & Briefs (incl. Local Documents Catalog)
// ============================================================================

export type QuarterDocumentType = 'report' | 'presentation' | 'transcript' | 'webcast';

export interface QuarterDocument {
  type: QuarterDocumentType;
  label: string;
  local_file?: string | null;
  source_url?: string | null;
  downloaded_at?: string | null;
}

export interface CustomKpiDefinition {
  key: string;
  label: string;
}

export interface QuarterMetricEntry {
  period: string; // e.g. 2026-Q3
  date: string; // YYYY-MM-DD
  revenue: number | null;
  yoy_growth_pct: number | null;
  operating_margin_pct: number | null;
  eps: number | null;
  fcf: number | null;
  reviewed: boolean;
  thesis_impact: ThesisImpact;
  kpis: Record<string, number | string | null>;
  documents?: QuarterDocument[];
}

export interface CompanyQuartersFile {
  ticker: string;
  currency: string;
  custom_kpis: CustomKpiDefinition[];
  quarters: QuarterMetricEntry[];
}

export interface QuarterNoteFrontmatter {
  ticker: string;
  period: string;
  date: string;
  thesis_impact: ThesisImpact;
  pdf_url: string;
}

export interface QuarterNote {
  frontmatter: QuarterNoteFrontmatter;
  content: string;
}

export interface BriefFrontmatter {
  date: string;
  title: string;
  author: string;
  tickers: string[];
}

export interface BriefDocument {
  slug: string;
  filename: string;
  frontmatter: BriefFrontmatter;
  content: string;
}

// ============================================================================
// Market Data & News
// ============================================================================

export type MarketDataSource = 'live' | 'cache' | 'override' | 'fallback' | 'unavailable';

export type HistoryRange = '1M' | '3M' | '6M' | 'YTD' | '1Y' | '3Y' | '5Y' | 'MAX';

export interface MarketQuote {
  ticker: string;
  price: number | null;
  previousClose: number | null;
  dailyChange: number | null;
  dailyChangePct: number | null;
  currency: string;
  name?: string | null;
  exchange?: string | null;
  quoteType?: string | null;
  marketCap?: number | null;
  peRatio?: number | null;
  forwardPe?: number | null;
  priceToSales?: number | null;
  dividendYieldPct?: number | null;
  fiftyTwoWeekHigh?: number | null;
  fiftyTwoWeekLow?: number | null;
  dayHigh?: number | null;
  dayLow?: number | null;
  volume?: number | null;
  updatedAt: string;
  source: MarketDataSource;
  isStale: boolean;
}

export interface PriceHistoryPoint {
  date: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface PriceHistoryResult {
  ticker: string;
  range: HistoryRange;
  currency: string;
  points: PriceHistoryPoint[];
  startDate: string | null;
  endDate: string | null;
  totalChangePct: number | null;
  cagrPct: number | null;
  source: MarketDataSource;
  isStale: boolean;
}

export interface FxRatesResult {
  base: 'NOK';
  rates: Record<string, number>; // 1 unit of currency in NOK
  previousRates?: Record<string, number>; // previous business day rate in NOK
  dailyChangePct?: Record<string, number>; // daily % change of currency vs NOK
  updatedAt: string;
  source: MarketDataSource;
  isStale: boolean;
}

export interface FxHistoryPoint {
  date: string; // YYYY-MM-DD
  rate: number; // 1 unit of currency in NOK
}

export interface FxHistoryResult {
  currency: string;
  range: HistoryRange;
  points: FxHistoryPoint[];
  source: MarketDataSource;
  isStale: boolean;
}

export interface CompanySearchResult {
  ticker: string;
  name: string;
  exchange: string;
  currency: string;
  quoteType: string;
  assetType?: AssetType;
  country?: string;
  alreadyExists: boolean;
  isPrimaryExchange: boolean;
}

export interface CompanySearchResponse {
  query: string;
  results: CompanySearchResult[];
  source: MarketDataSource;
  isStale: boolean;
}

export interface CompanyLookupSuggestion {
  ticker: string;
  name: string;
  exchange: string;
  quoteType: string;
}

export interface CompanyLookupResult {
  query: string;
  found: boolean;
  alreadyExists: boolean;
  company: {
    ticker: string;
    name: string;
    exchange: string;
    currency: string;
    sector: string;
    country: string;
    asset_type?: AssetType;
    website: string;
    ir_url: string;
    newsweb_issuer: string;
    next_earnings_date: string;
  } | null;
  quote: MarketQuote | null;
  baseline: ValuationBaseline | null;
  suggestions: CompanyLookupSuggestion[];
  source: MarketDataSource;
  isStale: boolean;
}

export type NewsCategory = 'regulatory' | 'insider' | 'news';

export interface NewsItem {
  id: string;
  ticker: string;
  companyName: string;
  companyStatus: CompanyStatus;
  title: string;
  summary: string;
  url: string;
  source: string;
  category: NewsCategory;
  publishedAt: string; // ISO string
}

export interface NewsFeedResult {
  items: NewsItem[];
  updatedAt: string;
  source: MarketDataSource;
  isStale: boolean;
}

// ============================================================================
// Portfolio Computation & API Response Types
// ============================================================================

export interface AccountSummary extends Account {
  cashNok: number;
  equityValueNok: number;
  totalValueNok: number;
  holdingsCount: number;
  savingsMetrics?: SavingsAccountMetrics | null;
}

export interface AccountHoldingPosition {
  accountId: string;
  accountName: string;
  shares: number;
}

export interface PortfolioHolding {
  ticker: string;
  name: string;
  exchange: string;
  currency: string;
  sector: string;
  country: string;
  status: CompanyStatus;
  asset_type: AssetType;
  shares: number;
  gavLocal: number;
  gavNok: number;
  currentPrice: number | null;
  fxRateToNok: number;
  dailyChangeLocal: number | null;
  dailyChangePct: number | null;
  dailyChangeNok: number;
  dailyPriceEffectNok: number;
  dailyFxEffectNok: number;
  marketValueLocal: number;
  marketValueNok: number;
  costBasisLocal: number;
  costBasisNok: number;
  unrealizedGainLocal: number;
  unrealizedGainNok: number;
  unrealizedPriceGainNok: number;
  unrealizedFxGainNok: number;
  unrealizedLocalGainPct: number;
  unrealizedFxGainPct: number;
  unrealizedGainPct: number;
  realizedGainNok: number;
  dividendsNok: number;
  /** Weight strictly out of equityValueNok (NEVER includes savings/BSU) */
  weightPct: number;
  /** Weight out of equityValueNok + investmentCashNok (NEVER includes savings/BSU) */
  weightOfInvestmentPortfolioPct: number;
  targetWeightPct: number;
  weightDiffPct: number;
  conviction: ConvictionLevel;
  isEvaluated: boolean;
  weightedCagrPct: number | null;
  marginOfSafetyPct: number | null;
  triggerStatus: TriggerStatus;
  activeModel: ValuationModelType;
  buyBelow: number | null;
  sellAbove: number | null;
  nextEarningsDate: string | null;
  unreviewedQuartersCount: number;
  positionsByAccount: AccountHoldingPosition[];
  quoteSource: MarketDataSource;
  isStale: boolean;
}

export interface WatchlistItem {
  ticker: string;
  name: string;
  exchange: string;
  currency: string;
  sector: string;
  country: string;
  asset_type: AssetType;
  currentPrice: number | null;
  dailyChangePct: number | null;
  targetWeightPct: number;
  conviction: ConvictionLevel;
  isEvaluated: boolean;
  weightedCagrPct: number | null;
  bearCagrPct: number | null;
  baseCagrPct: number | null;
  bullCagrPct: number | null;
  marginOfSafetyPct: number | null;
  triggerStatus: TriggerStatus;
  activeModel: ValuationModelType;
  buyBelow: number | null;
  sellAbove: number | null;
  nextEarningsDate: string | null;
  unreviewedQuartersCount: number;
  quoteSource: MarketDataSource;
  isStale: boolean;
}

export interface ExposureSlice {
  label: string;
  fullLabel?: string;
  valueNok: number;
  weightPct: number;
  category?: AccountCategory;
}

export type FollowUpType =
  | 'unreviewed_quarter'
  | 'buy_zone'
  | 'sell_zone'
  | 'near_trigger'
  | 'stale_thesis'
  | 'upcoming_earnings'
  | 'savings_health'
  | 'dividend_change';

export type FollowUpSeverity = 'high' | 'medium' | 'low';

export interface FollowUpItem {
  id: string;
  type: FollowUpType;
  severity: FollowUpSeverity;
  ticker: string;
  companyName: string;
  title: string;
  description: string;
  href: string;
  date?: string | null;
}

export interface PortfolioPerformancePoint {
  date: string;
  /** Pure equity portfolio value */
  portfolioValueNok: number;
  /** Pure equity portfolio return % */
  portfolioReturnPct: number;
  /** Total wealth value (equities + investment cash + savings + accrued interest) */
  totalPortfolioValueNok?: number;
  /** Time-weighted return (TWR) % including BSU & savings (deposit/withdrawal neutral) */
  totalPortfolioReturnPct?: number;
  osebxReturnPct: number | null;
  sp500ReturnPct: number | null;
}

export type PerformanceSeriesMode = 'actual_twr' | 'backtest';

export interface PortfolioPerformanceResult {
  mode: PerformanceSeriesMode;
  trackingStartDate: string | null;
  hasSufficientHistory: boolean;
  range: HistoryRange;
  points: PortfolioPerformancePoint[];
  startDate: string | null;
  endDate: string | null;
  totalReturnPct: number | null;
  cagrPct: number | null;
  totalPortfolioReturnPct?: number | null;
  totalPortfolioCagrPct?: number | null;
  osebxReturnPct: number | null;
  sp500ReturnPct: number | null;
  isFallback: boolean;
}

export interface PortfolioSummaryTotals {
  /** Equity + investment cash + savings (BSU/høyrente) */
  totalWealthWithSavingsNok: number;
  /** Equity + investment cash (excludes savings/BSU) */
  totalInvestmentValueNok: number;
  /** Market value of equities + index funds combined */
  equityValueNok: number;
  /** Market value of individual stocks (`asset_type !== 'index_fund'`) */
  stocksValueNok: number;
  /** Market value of index funds / ETFs (`asset_type === 'index_fund'`) */
  indexFundsValueNok: number;
  /** Cash on investment accounts (ASK/AF/IKZ) */
  investmentCashNok: number;
  /** Total cash on savings accounts (BSU + Høyrente) */
  savingsCashNok: number;
  /** Cash on BSU savings accounts */
  bsuCashNok: number;
  /** Cash on high-yield / other savings accounts */
  highYieldSavingsCashNok: number;
  totalCostBasisNok: number;
  totalUnrealizedGainNok: number;
  totalUnrealizedPriceGainNok: number;
  totalUnrealizedFxGainNok: number;
  totalUnrealizedGainPct: number;
  totalRealizedGainNok: number;
  totalDividendsNok: number;
  totalReturnNok: number;
  totalReturnPct: number;
  dailyChangeNok: number;
  dailyPriceEffectNok: number;
  dailyFxEffectNok: number;
  dailyChangePct: number;
  positionsCount: number;
  watchlistCount: number;
}

export interface PortfolioResponse {
  dataSource: DataSourceBadge;
  summary: PortfolioSummaryTotals;
  savingsSummary: SavingsPortfolioSummary;
  accounts: AccountSummary[];
  holdings: PortfolioHolding[];
  watchlist: WatchlistItem[];
  exposures: {
    sector: ExposureSlice[];
    currency: ExposureSlice[];
    country: ExposureSlice[];
    account: ExposureSlice[];
  };
  followUps: FollowUpItem[];
  performanceSeries: PortfolioPerformanceResult;
  fxRates: FxRatesResult;
}

// ============================================================================
// Company Overview & Detail API Responses
// ============================================================================

export interface CompanyOverviewItem {
  company: CompanyConfig;
  quote: MarketQuote;
  fxRateToNok: number;
  holding: PortfolioHolding | null;
  thesis: {
    conviction: ConvictionLevel;
    targetWeightPct: number;
    lastUpdated: string;
    daysSinceUpdate: number | null;
    coreThesis: string;
  };
  valuation: {
    activeModel: ValuationModelType;
    horizonYears: number;
    isEvaluated: boolean;
    weightedCagrPct: number | null;
    bearCagrPct: number | null;
    baseCagrPct: number | null;
    bullCagrPct: number | null;
    marginOfSafetyPct: number | null;
    intrinsicValue: number | null;
    triggerStatus: TriggerStatus;
    buyBelow: number | null;
    sellAbove: number | null;
  };
  quarters: {
    latest: QuarterMetricEntry | null;
    unreviewedCount: number;
    totalCount: number;
    entries: QuarterMetricEntry[];
  };
}

export interface ChartTradeMarker {
  date: string;
  type: 'opening_balance' | 'buy' | 'sell';
  price: number;
  shares: number;
  currency: string;
  note: string;
}

export interface CompanyDetailResponse {
  dataSource: DataSourceBadge;
  company: CompanyConfig;
  quote: MarketQuote;
  fxRateToNok: number;
  holding: PortfolioHolding | null;
  transactions: Transaction[];
  chartMarkers: ChartTradeMarker[];
  history: PriceHistoryResult;
  thesis: ThesisDocument;
  valuation: ValuationConfig;
  valuationSummary: ValuationComputation;
  valuationHistory: ValuationHistoryEntry[];
  dividendsConfig: CompanyDividendsConfig | null;
  dividendSummary: DividendStockSummary | null;
  quarters: {
    config: CompanyQuartersFile;
    notes: Record<string, QuarterNote>;
  };
  news: NewsItem[];
}

export interface CompanyBundle {
  company: CompanyConfig;
  thesis: ThesisDocument;
  valuation: ValuationConfig;
  quarters: CompanyQuartersFile;
  dividends: CompanyDividendsConfig;
}

// ============================================================================
// Nordnet CSV Import Types
// ============================================================================

export interface ParsedNordnetRow {
  rowNumber: number;
  fingerprint: string;
  rawAccount: string;
  rawType: string;
  rawSecurity: string;
  isin: string;
  market?: string;
  assetType?: AssetType;
  lastPrice?: number;
  purchaseFxSource?: 'avkast_nok' | 'current_fx' | 'csv' | 'nok';
  replacesExistingOpeningBalance?: boolean;
  previousOpeningShares?: number;
  previousOpeningPrice?: number;
  expectedValueNok?: number;
  computedValueNok?: number;
  resolvedCurrency?: string;
  currencyMismatch?: boolean;
  valueSanityWarning?: string;
  transaction: Omit<Transaction, 'id'>;
}

export interface SkippedNordnetRow {
  rowNumber: number;
  reason: string;
  rawType: string;
  rawSecurity: string;
}

export interface NordnetParseError {
  rowNumber: number;
  message: string;
  rawLine: string;
}

export interface NordnetImportPreview {
  delimiter: string;
  detectedEncoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'latin1';
  detectedFormat?: 'transactions' | 'holdings';
  newRows: ParsedNordnetRow[];
  duplicates: ParsedNordnetRow[];
  skipped: SkippedNordnetRow[];
  errors: NordnetParseError[];
  summary: {
    totalRows: number;
    newCount: number;
    duplicateCount: number;
    skippedCount: number;
    errorCount: number;
  };
}

// ============================================================================
// Theses Overview & Global Search API Responses
// ============================================================================

export interface ThesisOverviewItem {
  ticker: string;
  companyName: string;
  sector: string;
  country: string;
  currency: string;
  status: CompanyStatus;
  conviction: ConvictionLevel;
  actualWeightPct: number;
  targetWeightPct: number;
  weightDiffPct: number;
  lastUpdated: string;
  daysSinceUpdate: number | null;
  isStale: boolean;
  coreThesis: string;
  killCriteriaCount: number;
  decisionCount: number;
  weightedCagrPct: number | null;
  triggerStatus: TriggerStatus;
}

export interface ThesesResponse {
  dataSource: DataSourceBadge;
  theses: ThesisOverviewItem[];
  decisionLog: GlobalDecisionLogEntry[];
}

export interface SearchResultItem {
  type: 'company' | 'page' | 'brief' | 'account';
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  href: string;
}

export interface SearchResponse {
  query: string;
  results: SearchResultItem[];
}

// ============================================================================
// Mutation Inputs
// ============================================================================

export interface AddCompanyInput {
  ticker: string;
  name: string;
  exchange: string;
  currency: string;
  sector: string;
  country: string;
  status: CompanyStatus;
  asset_type?: AssetType;
  conviction?: ConvictionLevel;
  target_weight_pct?: number;
  next_earnings_date?: string | null;
  website?: string | null;
  ir_url?: string | null;
  newsweb_issuer?: string | null;
  tags?: string[];
  current_price?: number | null;
  baseline?: Partial<ValuationBaseline>;
}

export interface UpsertQuarterInput {
  period: string;
  date?: string;
  revenue?: number | null;
  yoy_growth_pct?: number | null;
  operating_margin_pct?: number | null;
  eps?: number | null;
  fcf?: number | null;
  reviewed?: boolean;
  thesis_impact?: ThesisImpact;
  kpis?: Record<string, number | string | null>;
  custom_kpis?: CustomKpiDefinition[];
  documents?: QuarterDocument[];
  noteContent?: string;
  pdf_url?: string;
}

export interface SaveNewsNoteInput {
  ticker: string;
  title: string;
  date?: string;
  url?: string;
  source?: string;
  summary?: string;
  section?: 'news_notes' | 'decision_log';
}
