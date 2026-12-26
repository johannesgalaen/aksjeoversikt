/**
 * Core domain types and API contracts for Aksjeoversikt v1.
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
// Accounts & Transactions
// ============================================================================

export type AccountCategory = 'investment' | 'savings';

export type KnownAccountType = 'ASK' | 'AF' | 'IKZ' | 'BSU' | 'SAVINGS' | 'OTHER';
export type AccountType = KnownAccountType | (string & {});

export interface Account {
  id: string;
  name: string;
  provider: string;
  type: AccountType;
  category: AccountCategory;
  currency: string;
  cash: number;
  interest_rate_pct?: number | null;
}

export interface AccountsFile {
  accounts: Account[];
}

export type TransactionType =
  | 'opening_balance'
  | 'buy'
  | 'sell'
  | 'dividend'
  | 'deposit'
  | 'withdrawal';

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
  /** Whether to adjust account cash for deposit/withdrawal (defaults to true) */
  updateAccountCash?: boolean;
}

// ============================================================================
// Company & Thesis
// ============================================================================

export type CompanyStatus = 'portfolio' | 'watchlist';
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

export interface ThesisDocument {
  frontmatter: ThesisFrontmatter;
  content: string;
  sections: ThesisSections;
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
  current_price_override: number | null;
  buy_below: number | null;
  sell_above: number | null;
  baseline: ValuationBaseline;
  probabilities: ValuationProbabilities;
  driver_model: DriverModelConfig;
  dcf_model: DcfModelConfig;
  target_price_model: TargetPriceModelConfig;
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
// Quarters & Briefs
// ============================================================================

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

export type MarketDataSource = 'live' | 'cache' | 'override' | 'fallback';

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
  updatedAt: string;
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
  shares: number;
  gavLocal: number;
  gavNok: number;
  currentPrice: number | null;
  fxRateToNok: number;
  dailyChangeLocal: number | null;
  dailyChangePct: number | null;
  dailyChangeNok: number;
  marketValueLocal: number;
  marketValueNok: number;
  costBasisLocal: number;
  costBasisNok: number;
  unrealizedGainLocal: number;
  unrealizedGainNok: number;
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
  currentPrice: number | null;
  dailyChangePct: number | null;
  targetWeightPct: number;
  conviction: ConvictionLevel;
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
  | 'upcoming_earnings';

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
  portfolioValueNok: number;
  portfolioReturnPct: number;
  osebxReturnPct: number | null;
  sp500ReturnPct: number | null;
}

export interface PortfolioPerformanceResult {
  range: HistoryRange;
  points: PortfolioPerformancePoint[];
  startDate: string | null;
  endDate: string | null;
  totalReturnPct: number | null;
  cagrPct: number | null;
  osebxReturnPct: number | null;
  sp500ReturnPct: number | null;
  isFallback: boolean;
}

export interface PortfolioSummaryTotals {
  /** Equity + investment cash + savings (BSU/høyrente) */
  totalWealthWithSavingsNok: number;
  /** Equity + investment cash (excludes savings/BSU) */
  totalInvestmentValueNok: number;
  /** Market value of equities only */
  equityValueNok: number;
  /** Cash on investment accounts (ASK/AF/IKZ) */
  investmentCashNok: number;
  /** Cash on savings accounts (BSU/Høyrente) */
  savingsCashNok: number;
  totalCostBasisNok: number;
  totalUnrealizedGainNok: number;
  totalUnrealizedGainPct: number;
  totalRealizedGainNok: number;
  totalDividendsNok: number;
  totalReturnNok: number;
  totalReturnPct: number;
  dailyChangeNok: number;
  dailyChangePct: number;
  positionsCount: number;
  watchlistCount: number;
}

export interface PortfolioResponse {
  dataSource: DataSourceBadge;
  summary: PortfolioSummaryTotals;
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
  detectedEncoding: 'utf-8' | 'utf-16le' | 'utf-16be';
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
