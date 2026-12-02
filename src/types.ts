/**
 * Response types for Gaffer API v1 endpoints
 */

/**
 * Shared pagination structure used across paginated API responses
 */
export interface Pagination {
  limit: number
  offset: number
  total: number
  hasMore: boolean
}

export interface ProjectEntry {
  id: string
  name: string
  description?: string | null
  retentionDays?: number | null
  organization: {
    id: string
    name: string
    slug: string
  }
  createdAt: string
  updatedAt: string
}

export interface ProjectsResponse {
  projects: ProjectEntry[]
  pagination: Pagination
}

export interface AnalyticsResponse {
  analytics: {
    projectId: string
    projectName: string
    period: {
      days: number
      start: string
      end: string
    }
    healthScore: number
    passRate: number | null
    testRunCount: number
    totalTests: number
    flakyTestCount: number
    trend: 'up' | 'down' | 'stable'
    computedAt: string
  }
}

export interface TestHistoryEntry {
  testRunId: string
  createdAt: string
  branch?: string
  commitSha?: string
  test: {
    name: string
    status: 'passed' | 'failed' | 'skipped' | 'pending'
    durationMs: number
    filePath?: string
    /** Failure message for failed entries, null otherwise. */
    message?: string | null
  }
}

export interface TestHistoryResponse {
  history: TestHistoryEntry[]
  summary: {
    totalRuns: number
    passedRuns: number
    failedRuns: number
    passRate: number | null
    searchedBy: 'testName' | 'filePath'
    searchValue: string
  }
}

export interface FlakyTest {
  name: string
  /** Suite path and title, plus ` [project]` for multi-project Playwright. Older APIs omit it. */
  fullName?: string
  failureRate: number
  failureCount: number
  /** @deprecated Alias of failureRate: a failure rate, not a flip rate. */
  flipRate: number
  /** @deprecated Alias of failureCount: a failure count, not status flips. */
  flipCount: number
  totalRuns: number
  lastSeen: string
  flakinessScore: number
}

export interface FlakyTestsResponse {
  flakyTests: FlakyTest[]
  summary: {
    threshold: number
    totalFlaky: number
    period: number
  }
  meta?: { appliedDays: number, requestedDays: number, clampedByPlan: true }
}

export interface TestRunEntry {
  id: string
  uniqueId: string
  description?: string
  branch?: string
  commitSha?: string
  framework?: string
  tags?: Record<string, unknown>
  summary: {
    passed: number
    failed: number
    skipped: number
    total: number
    durationMs?: number
  }
  createdAt: string
}

export interface TestRunsResponse {
  testRuns: TestRunEntry[]
  pagination: Pagination
}

export interface ApiErrorResponse {
  error: {
    code: string
    message: string
    details?: unknown
  }
}

export interface ReportFile {
  filename: string
  size: number
  contentType: string
  downloadUrl: string
}

export interface ReportResponse {
  testRunId: string
  projectId: string
  projectName: string
  resultSchema?: string
  files: ReportFile[]
  /** How long the download URLs are valid in seconds (present when using presigned URLs) */
  urlExpiresInSeconds?: number
}

export interface SlowestTestEntry {
  name: string
  fullName: string
  filePath?: string
  framework?: string
  avgDurationMs: number
  p95DurationMs: number
  runCount: number
}

export interface SlowestTestsResponse {
  slowestTests: SlowestTestEntry[]
  summary: {
    projectId: string
    projectName: string
    period: number
    totalReturned: number
  }
}

export interface GafferConfig {
  apiKey: string
  baseUrl: string
}

/** Every status a parsed test can have; also the details `status` filter values. */
export type TestCaseStatus = 'passed' | 'failed' | 'skipped' | 'flaky' | 'timedOut'

/** `new`: not failing on main. `failing_on_main`: failing there. `flaky`: failed and passed. */
export type FailureLabel = 'new' | 'failing_on_main' | 'flaky'

export interface TestCaseDetail {
  name: string
  fullName: string
  status: TestCaseStatus
  durationMs: number | null
  filePath: string | null
  error: string | null
  errorStack: string | null
  /** Optional: older API deployments omit these. */
  suite?: string | null
  line?: number | null
  retryAttempt?: number | null
  /** ISO 8601 UTC; present only when the report recorded it (Playwright JSON). */
  startedAt?: string
  stoppedAt?: string
  workerIndex?: number
  /** Playwright JSON only; omitted when the test attached nothing. */
  attachments?: TestAttachment[]
  /** Stable test identity; omitted for runs uploaded before test keys. */
  testKey?: string
  /** On failed, timedOut and flaky tests only; null until labelled. Older APIs omit it. */
  failureLabel?: FailureLabel | null
  /** Only on `failing_on_main` with a known commit: the main run where it started failing. */
  failingSince?: { commitSha: string, reportId: string }
  /** Flaky in any run on any branch in the last 14 days; present once labelled. */
  recentlyFlaky?: boolean
}

/** `file` is a filename within the run's upload, or null when it was not uploaded. */
export interface TestAttachment {
  name: string
  contentType: string
  file: string | null
}

export interface TestRunDetailsResponse {
  testRunId: string
  commitSha: string | null
  branch: string | null
  framework: string | null
  createdAt: string
  summary: {
    passed: number
    failed: number
    skipped: number
    total: number
    /** Optional: older API deployments omit it. */
    flaky?: number
  }
  tests: TestCaseDetail[]
  /** True when every failed or flaky test on this page has its label. Older APIs omit it. */
  verdictsReady?: boolean
  pagination: Pagination
}

export interface CompareTestMetric {
  testRunId: string
  commit: string | null
  branch: string | null
  status: 'passed' | 'failed' | 'skipped'
  durationMs: number | null
  createdAt: string
}

export interface CompareTestResponse {
  testName: string
  before: CompareTestMetric
  after: CompareTestMetric
  change: {
    durationMs: number | null
    percentChange: number | null
    statusChanged: boolean
  }
}

/**
 * Coverage summary response
 */
export interface CoverageSummaryResponse {
  hasCoverage: boolean
  current?: {
    lines: number
    branches: number
    functions: number
  }
  trend?: {
    direction: 'up' | 'down' | 'stable'
    change: number
  }
  totalReports: number
  latestReportDate?: string | null
  lowestCoverageFiles?: Array<{
    path: string
    coverage: number
  }>
  message?: string
}

/**
 * Coverage metric with counts and percentage
 */
export interface CoverageMetric {
  covered: number
  total: number
  percentage: number
}

/**
 * Coverage file entry
 */
export interface CoverageFileEntry {
  path: string
  lines: {
    covered: number
    total: number
    percentage: number
  }
  branches: {
    covered: number
    total: number
    percentage: number
  }
  functions: {
    covered: number
    total: number
    percentage: number
  }
}

/**
 * Coverage files response
 */
export interface CoverageFilesResponse {
  hasCoverage: boolean
  files: CoverageFileEntry[]
  pagination: Pagination
  overallCoverage?: number | null
  message?: string
}

/**
 * Risk area entry
 */
export interface RiskAreaEntry {
  filePath: string
  coverage: number
  failureCount: number
  riskScore: number
  testNames: string[]
}

/**
 * Coverage risk areas response
 */
export interface CoverageRiskAreasResponse {
  hasCoverage: boolean
  hasTestResults: boolean
  riskAreas: RiskAreaEntry[]
  message?: string
  analysisParams: {
    days: number
    coverageThreshold: number
  }
}

/**
 * Browser URL response
 */
export interface BrowserUrlResponse {
  url: string
  filename: string
  testRunId: string
  expiresAt: string
  expiresInSeconds: number
}

/**
 * Failed test entry within a failure cluster
 */
export interface FailedTestEntry {
  name: string
  fullName: string
  errorMessage: string
  filePath: string | null
}

/**
 * Failure cluster grouping similar errors
 */
export interface FailureClusterEntry {
  representativeError: string
  count: number
  tests: FailedTestEntry[]
  similarity: number
}

/**
 * Failure clusters response
 */
export interface FailureClustersResponse {
  clusters: FailureClusterEntry[]
  totalFailures: number
}

/**
 * Upload session summary entry
 */
export interface UploadSessionEntry {
  id: string
  projectId: string
  uniqueId: string
  tags: Record<string, string> | null
  commitSha: string | null
  branch: string | null
  processingStatus: 'receiving' | 'pending' | 'processing' | 'completed' | 'error' | 'timed_out'
  pendingFileCount: number
  failedFileCount: number
  createdAt: string
  updatedAt: string
}

/**
 * Upload sessions list response
 */
export interface UploadSessionsResponse {
  sessions: UploadSessionEntry[]
  pagination: Pagination
}

/**
 * Linked test run summary within an upload session detail
 */
export interface LinkedTestRunSummary {
  id: string
  framework: string | null
  summary: {
    passed: number
    failed: number
    skipped: number
    total: number
  }
  createdAt: string
}

/**
 * Linked coverage report summary within an upload session detail
 */
export interface LinkedCoverageReportSummary {
  id: string
  format: string
  createdAt: string
}

/**
 * Upload session detail response with linked results
 */
export interface UploadSessionDetailResponse {
  session: UploadSessionEntry
  testRuns: LinkedTestRunSummary[]
  coverageReports: LinkedCoverageReportSummary[]
}

/**
 * Search failure match entry
 */
export interface SearchFailureMatch {
  testName: string
  testRunId: string
  branch: string | null
  commitSha: string | null
  errorMessage: string | null
  /** The full stack trace, not truncated. */
  errorStack: string | null
  createdAt: string
}

/**
 * Search failures response
 */
export interface SearchFailuresResponse {
  matches: SearchFailureMatch[]
  total: number
  /** True when the scan caps cut the list short of the full window. */
  truncated: boolean
  /** The query that was searched for, or null when every failure was returned. */
  query: string | null
  /** Optional: older API deployments omit it. */
  pagination?: {
    limit: number
    offset: number
    hasMore: boolean
  }
}

/**
 * Structured test result accepted by POST /api/v1/ingest.
 */
export interface IngestTestResult {
  name: string
  status: 'passed' | 'failed' | 'skipped' | 'todo'
  durationMs: number
  filePath?: string
  error?: string
  retryCount?: number
  flaky?: boolean
  /** ISO 8601 wall-clock start of this test */
  startedAt?: string
}

export interface IngestCoverageMetrics {
  covered: number
  total: number
}

export interface IngestFileCoverage {
  path: string
  lines: IngestCoverageMetrics
  branches: IngestCoverageMetrics
  functions: IngestCoverageMetrics
}

export interface IngestCoverage {
  format: string
  lines: IngestCoverageMetrics
  branches: IngestCoverageMetrics
  functions: IngestCoverageMetrics
  files: IngestFileCoverage[]
}

/**
 * Request body for POST /api/v1/ingest.
 *
 * Mirrors the dashboard's ingest schema. The MCP tool derives runId, the
 * timestamps and the summary rather than asking the caller for them.
 */
export interface IngestPayload {
  /** Client-generated UUID, stored as the report's source key */
  runId: string
  framework: string
  branch?: string
  commitSha?: string
  ciProvider?: string
  /** ISO 8601 */
  startedAt: string
  /** ISO 8601 */
  finishedAt: string
  summary: {
    total: number
    passed: number
    failed: number
    skipped: number
    durationMs: number
  }
  tests: IngestTestResult[]
  coverage?: IngestCoverage
}

/**
 * Response from POST /api/v1/ingest. The upload is processed asynchronously,
 * so this returns immediately with a session id rather than a finished run.
 */
export interface IngestResponse {
  uploadSessionId: string
}

/** Response from GET .../test-runs/:testRunId/logs without `file`: the run's log files. */
export interface LogFilesResponse {
  files: Array<{ file: string, size: number }>
}

/** Response from GET .../test-runs/:testRunId/logs with `file`: one page of lines. */
export interface LogLinesResponse {
  file: string
  size: number
  lines: Array<{ offset: number, text: string }>
  nextAfter: number | null
  truncated: boolean
}
