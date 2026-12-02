import type {
  AnalyticsResponse,
  ApiErrorResponse,
  BrowserUrlResponse,
  CompareTestResponse,
  CoverageFilesResponse,
  CoverageRiskAreasResponse,
  CoverageSummaryResponse,
  FailureClustersResponse,
  FlakyTestsResponse,
  GafferConfig,
  IngestPayload,
  IngestResponse,
  LogFilesResponse,
  LogLinesResponse,
  ProjectsResponse,
  ReportResponse,
  SearchFailuresResponse,
  SlowestTestsResponse,
  TestCaseStatus,
  TestHistoryResponse,
  TestRunDetailsResponse,
  TestRunsResponse,
  UploadSessionDetailResponse,
  UploadSessionsResponse,
} from './types.js'
import pkg from '../package.json' with { type: 'json' }

// Request timeout in milliseconds (30 seconds)
const REQUEST_TIMEOUT_MS = 30000

// Retry configuration
const MAX_RETRIES = 3
const INITIAL_RETRY_DELAY_MS = 1000
const RETRYABLE_STATUS_CODES = [429, 500, 502, 503, 504]

/**
 * Sleep for a given number of milliseconds
 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Token type detection based on prefix
 */
export type TokenType = 'user' | 'project'

/**
 * Detect token type from prefix
 * - gaf_ = user API Key (read-only, cross-project)
 * - gfr_ = Project Token (single project)
 * - gao_ = OAuth access token from the hosted MCP sign-in. Behaves as a user
 *   key scoped to one organization; the server refuses its writes.
 */
export function detectTokenType(token: string): TokenType {
  if (token.startsWith('gaf_') || token.startsWith('gao_')) {
    return 'user'
  }
  if (token.startsWith('gfr_')) {
    return 'project'
  }
  throw new Error(
    `Unrecognized API key format. Expected a user API key (gaf_...) or project token (gfr_...). `
    + `Got: "${token.substring(0, 4)}...". Check your GAFFER_API_KEY environment variable.`,
  )
}

/**
 * Client options: the shared config plus hooks for hosts other than the stdio
 * server. Omitting both behaves exactly like the stdio package.
 */
export interface GafferClientOptions extends GafferConfig {
  /** Transport for every request. Defaults to global `fetch`; a host may serve it in-process. */
  fetch?: typeof fetch
  /** Sent as `X-Gaffer-Source`, which attributes the call server-side. Defaults to `mcp`. */
  source?: string
}

/**
 * Gaffer API v1 client for MCP server
 *
 * Supports two authentication modes:
 * 1. User API Keys (gaf_) - Read-only access to all user's projects
 * 2. Project Tokens (gfr_) - Single project access, auto-resolves projectId
 *
 * All methods use the unified /user/projects/:id/ route tree.
 * Project tokens auto-resolve their projectId via /project on first use.
 */
export class GafferApiClient {
  private apiKey: string
  private baseUrl: string
  public readonly tokenType: TokenType
  private resolveProjectIdPromise: Promise<string> | null = null
  private fetch: typeof fetch
  private source: string

  constructor(config: GafferClientOptions) {
    this.apiKey = config.apiKey
    this.baseUrl = config.baseUrl.replace(/\/$/, '') // Remove trailing slash
    this.tokenType = detectTokenType(config.apiKey)
    // Resolved per call, not captured, so a later-installed global fetch is still used.
    this.fetch = config.fetch ?? ((input, init) => fetch(input, init))
    this.source = config.source ?? 'mcp'
  }

  /**
   * Create client from environment variables
   *
   * Supports:
   * - GAFFER_API_KEY (for user API Keys gaf_ or project tokens gfr_)
   */
  static fromEnv(): GafferApiClient {
    const apiKey = process.env.GAFFER_API_KEY
    if (!apiKey) {
      throw new Error('GAFFER_API_KEY environment variable is required')
    }

    const baseUrl = process.env.GAFFER_API_URL || 'https://app.gaffer.sh'

    return new GafferApiClient({ apiKey, baseUrl })
  }

  /**
   * Check if using a user API Key (enables cross-project features)
   */
  isUserToken(): boolean {
    return this.tokenType === 'user'
  }

  /**
   * Resolve the project ID for the current token.
   * For project tokens, fetches from /project on first call and caches the Promise
   * to deduplicate concurrent calls.
   * For user tokens, requires explicit projectId.
   */
  async resolveProjectId(projectId?: string): Promise<string> {
    if (projectId) {
      return projectId
    }

    if (this.isUserToken()) {
      throw new Error('projectId is required when using a user API Key')
    }

    // Project token: resolve from /project endpoint (cached Promise deduplicates concurrent calls)
    if (!this.resolveProjectIdPromise) {
      this.resolveProjectIdPromise = this.request<{ project: { id: string } }>('/project')
        .then((response) => {
          if (!response?.project?.id) {
            throw new Error(
              'Failed to resolve project ID from token: unexpected response from /project endpoint. '
              + 'Ensure your project token (gfr_) is valid and the project still exists.',
            )
          }
          return response.project.id
        })
        .catch((error) => {
          // Clear cache on failure so next call retries
          this.resolveProjectIdPromise = null
          throw error
        })
    }

    return this.resolveProjectIdPromise
  }

  /**
   * Make authenticated request to Gaffer API with retry logic
   */
  private async request<T>(
    endpoint: string,
    params?: Record<string, string | number>,
    options?: { method?: 'GET' | 'POST', body?: unknown, retry?: boolean },
  ): Promise<T> {
    const url = new URL(`/api/v1${endpoint}`, this.baseUrl)

    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value))
        }
      }
    }

    const method = options?.method ?? 'GET'
    const serializedBody = options?.body === undefined ? undefined : JSON.stringify(options.body)

    // Reads retry freely. Writes must opt in, and today none do — see postJson.
    const maxRetries = (options?.retry ?? method === 'GET') ? MAX_RETRIES : 0

    let lastError: Error | null = null

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      // Set up request timeout
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

      try {
        const response = await this.fetch(url.toString(), {
          method,
          headers: {
            'X-API-Key': this.apiKey,
            'Accept': 'application/json',
            'User-Agent': `gaffer-mcp/${pkg.version}`,
            // Tags the request in Gaffer's audit log and analytics. Descriptive only.
            'X-Gaffer-Source': this.source,
            ...(serializedBody !== undefined && { 'Content-Type': 'application/json' }),
          },
          ...(serializedBody !== undefined && { body: serializedBody }),
          signal: controller.signal,
        })

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({})) as ApiErrorResponse

          // Check if we should retry this status code
          if (RETRYABLE_STATUS_CODES.includes(response.status) && attempt < maxRetries) {
            // For 429 (rate limit), use Retry-After header if available
            let delayMs = INITIAL_RETRY_DELAY_MS * (2 ** attempt)
            if (response.status === 429) {
              const retryAfter = response.headers.get('Retry-After')
              if (retryAfter) {
                delayMs = Math.max(delayMs, Number.parseInt(retryAfter, 10) * 1000)
              }
            }
            lastError = new Error(errorData.error?.message || `API request failed: ${response.status}`)
            await sleep(delayMs)
            continue
          }

          const errorMessage = errorData.error?.message || `API request failed: ${response.status}`
          throw new Error(errorMessage)
        }

        // await here, so the timeout still covers the body read before finally clears it
        return await response.json() as T
      }
      catch (error) {
        clearTimeout(timeoutId)

        if (error instanceof Error && error.name === 'AbortError') {
          lastError = new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms`)
          if (attempt < maxRetries) {
            await sleep(INITIAL_RETRY_DELAY_MS * (2 ** attempt))
            continue
          }
          throw lastError
        }

        // For network errors, retry
        if (error instanceof TypeError && attempt < maxRetries) {
          lastError = error
          await sleep(INITIAL_RETRY_DELAY_MS * (2 ** attempt))
          continue
        }

        throw error
      }
      finally {
        clearTimeout(timeoutId)
      }
    }

    // Should not reach here, but just in case
    throw lastError || new Error('Request failed after retries')
  }

  /**
   * POST a JSON body to the Gaffer API.
   *
   * Deliberately does not retry. Gaffer's write endpoints are not idempotent —
   * `POST /api/v1/ingest` mints a fresh upload per request, so a retried upload
   * lands under a new upload id and becomes a second test run rather than being
   * deduplicated. Duplicate runs would quietly skew flaky detection and health
   * scores, which is worse than surfacing a transient failure to the caller.
   *
   * If a write endpoint ever gains a real idempotency key, pass `retry: true`
   * for that call specifically rather than changing this default.
   */
  private async postJson<T>(
    endpoint: string,
    body: unknown,
    params?: Record<string, string | number>,
  ): Promise<T> {
    return this.request<T>(endpoint, params, { method: 'POST', body })
  }

  /**
   * Upload structured test results.
   *
   * Works with either token type: project tokens are already scoped to a
   * project, while user API keys must name one.
   */
  async uploadTestResults(
    payload: IngestPayload,
    projectId?: string,
  ): Promise<IngestResponse> {
    // Project tokens ignore the query param; user keys require it.
    const params = this.isUserToken()
      ? { projectId: await this.resolveProjectId(projectId) }
      : undefined

    return this.postJson<IngestResponse>('/ingest', payload, params)
  }

  /**
   * List all projects the user has access to.
   * Requires user API Key (gaf_). Not available with project tokens.
   */
  async listProjects(options: {
    organizationId?: string
    limit?: number
    offset?: number
  } = {}): Promise<ProjectsResponse> {
    if (!this.isUserToken()) {
      throw new Error('list_projects is not available with project tokens (gfr_). Your token is already scoped to a single project — call tools directly without passing projectId.')
    }

    return this.request<ProjectsResponse>('/user/projects', {
      ...(options.organizationId && { organizationId: options.organizationId }),
      ...(options.limit && { limit: options.limit }),
      ...(options.offset && { offset: options.offset }),
    })
  }

  /**
   * Get project health analytics
   */
  async getProjectHealth(options: {
    projectId?: string
    days?: number
  } = {}): Promise<AnalyticsResponse> {
    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<AnalyticsResponse>(`/user/projects/${projectId}/health`, {
      days: options.days || 30,
    })
  }

  /**
   * Get test history for a specific test
   */
  async getTestHistory(options: {
    projectId?: string
    testName?: string
    filePath?: string
    fullName?: string
    limit?: number
  }): Promise<TestHistoryResponse> {
    const testName = options.testName?.trim()
    const filePath = options.filePath?.trim()
    const fullName = options.fullName?.trim()

    if (![testName, filePath, fullName].some(Boolean)) {
      throw new Error('One of testName, filePath or fullName is required (and must not be empty)')
    }

    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<TestHistoryResponse>(`/user/projects/${projectId}/test-history`, {
      ...(testName && { testName }),
      ...(filePath && { filePath }),
      ...(fullName && { fullName }),
      ...(options.limit && { limit: options.limit }),
    })
  }

  /**
   * Get flaky tests for the project
   */
  async getFlakyTests(options: {
    projectId?: string
    threshold?: number
    limit?: number
    days?: number
  } = {}): Promise<FlakyTestsResponse> {
    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<FlakyTestsResponse>(`/user/projects/${projectId}/flaky-tests`, {
      // 0 is a real threshold ("list anything that ever failed"), so test for undefined.
      ...(options.threshold !== undefined && { threshold: options.threshold }),
      ...(options.limit && { limit: options.limit }),
      ...(options.days && { days: options.days }),
    })
  }

  /**
   * List test runs for the project
   */
  async getTestRuns(options: {
    projectId?: string
    commitSha?: string
    branch?: string
    status?: 'passed' | 'failed'
    limit?: number
    offset?: number
  } = {}): Promise<TestRunsResponse> {
    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<TestRunsResponse>(`/user/projects/${projectId}/test-runs`, {
      ...(options.commitSha && { commitSha: options.commitSha }),
      ...(options.branch && { branch: options.branch }),
      ...(options.status && { status: options.status }),
      ...(options.limit && { limit: options.limit }),
      ...(options.offset && { offset: options.offset }),
    })
  }

  /**
   * Get report files for a test run.
   * User-only: the /user/test-runs/:id/report route has no project-scoped equivalent,
   * so project tokens cannot access raw report downloads.
   */
  async getReport(testRunId: string): Promise<ReportResponse> {
    if (!this.isUserToken()) {
      throw new Error('getReport requires a user API Key (gaf_). Project tokens (gfr_) cannot access reports via API.')
    }

    if (!testRunId) {
      throw new Error('testRunId is required')
    }

    return this.request<ReportResponse>(`/user/test-runs/${testRunId}/report`)
  }

  /**
   * Get slowest tests for a project
   */
  async getSlowestTests(options: {
    projectId?: string
    days?: number
    limit?: number
    framework?: string
    branch?: string
  }): Promise<SlowestTestsResponse> {
    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<SlowestTestsResponse>(`/user/projects/${projectId}/slowest-tests`, {
      ...(options.days && { days: options.days }),
      ...(options.limit && { limit: options.limit }),
      ...(options.framework && { framework: options.framework }),
      ...(options.branch && { branch: options.branch }),
    })
  }

  /**
   * Get parsed test results for a specific test run
   */
  async getTestRunDetails(options: {
    projectId?: string
    testRunId: string
    status?: TestCaseStatus
    limit?: number
    offset?: number
  }): Promise<TestRunDetailsResponse> {
    if (!options.testRunId) {
      throw new Error('testRunId is required')
    }

    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<TestRunDetailsResponse>(
      `/user/projects/${projectId}/test-runs/${options.testRunId}/details`,
      {
        ...(options.status && { status: options.status }),
        ...(options.limit && { limit: options.limit }),
        ...(options.offset && { offset: options.offset }),
      },
    )
  }

  /**
   * Compare test metrics between two commits or test runs
   */
  async compareTestMetrics(options: {
    projectId?: string
    testName: string
    beforeCommit?: string
    afterCommit?: string
    beforeRunId?: string
    afterRunId?: string
  }): Promise<CompareTestResponse> {
    if (!options.testName) {
      throw new Error('testName is required')
    }

    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<CompareTestResponse>(
      `/user/projects/${projectId}/compare-test`,
      {
        testName: options.testName,
        ...(options.beforeCommit && { beforeCommit: options.beforeCommit }),
        ...(options.afterCommit && { afterCommit: options.afterCommit }),
        ...(options.beforeRunId && { beforeRunId: options.beforeRunId }),
        ...(options.afterRunId && { afterRunId: options.afterRunId }),
      },
    )
  }

  /**
   * Get coverage summary for a project
   */
  async getCoverageSummary(options: {
    projectId?: string
    days?: number
  }): Promise<CoverageSummaryResponse> {
    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<CoverageSummaryResponse>(
      `/user/projects/${projectId}/coverage-summary`,
      {
        ...(options.days && { days: options.days }),
      },
    )
  }

  /**
   * Get coverage files for a project with filtering
   */
  async getCoverageFiles(options: {
    projectId?: string
    filePath?: string
    minCoverage?: number
    maxCoverage?: number
    limit?: number
    offset?: number
    sortBy?: 'path' | 'coverage'
    sortOrder?: 'asc' | 'desc'
  }): Promise<CoverageFilesResponse> {
    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<CoverageFilesResponse>(
      `/user/projects/${projectId}/coverage/files`,
      {
        ...(options.filePath && { filePath: options.filePath }),
        ...(options.minCoverage !== undefined && { minCoverage: options.minCoverage }),
        ...(options.maxCoverage !== undefined && { maxCoverage: options.maxCoverage }),
        ...(options.limit && { limit: options.limit }),
        ...(options.offset && { offset: options.offset }),
        ...(options.sortBy && { sortBy: options.sortBy }),
        ...(options.sortOrder && { sortOrder: options.sortOrder }),
      },
    )
  }

  /**
   * Get risk areas (files with low coverage AND test failures)
   */
  async getCoverageRiskAreas(options: {
    projectId?: string
    days?: number
    coverageThreshold?: number
  }): Promise<CoverageRiskAreasResponse> {
    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<CoverageRiskAreasResponse>(
      `/user/projects/${projectId}/coverage/risk-areas`,
      {
        ...(options.days && { days: options.days }),
        ...(options.coverageThreshold !== undefined && { coverageThreshold: options.coverageThreshold }),
      },
    )
  }

  /**
   * Get a browser-navigable URL for viewing a test report
   */
  async getReportBrowserUrl(options: {
    projectId?: string
    testRunId: string
    filename?: string
  }): Promise<BrowserUrlResponse> {
    if (!options.testRunId) {
      throw new Error('testRunId is required')
    }

    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<BrowserUrlResponse>(
      `/user/projects/${projectId}/reports/${options.testRunId}/browser-url`,
      {
        ...(options.filename && { filename: options.filename }),
      },
    )
  }

  /**
   * Get failure clusters for a test run
   */
  async getFailureClusters(options: {
    projectId?: string
    testRunId: string
  }): Promise<FailureClustersResponse> {
    if (!options.testRunId) {
      throw new Error('testRunId is required')
    }

    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<FailureClustersResponse>(
      `/user/projects/${projectId}/test-runs/${options.testRunId}/failure-clusters`,
    )
  }

  /**
   * List upload sessions for a project
   */
  async listUploadSessions(options: {
    projectId?: string
    commitSha?: string
    branch?: string
    limit?: number
    offset?: number
  }): Promise<UploadSessionsResponse> {
    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<UploadSessionsResponse>(
      `/user/projects/${projectId}/upload-sessions`,
      {
        ...(options.commitSha && { commitSha: options.commitSha }),
        ...(options.branch && { branch: options.branch }),
        ...(options.limit && { limit: options.limit }),
        ...(options.offset && { offset: options.offset }),
      },
    )
  }

  /**
   * Get upload session detail with linked results
   */
  async getUploadSessionDetail(options: {
    projectId?: string
    sessionId: string
  }): Promise<UploadSessionDetailResponse> {
    if (!options.sessionId) {
      throw new Error('sessionId is required')
    }

    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<UploadSessionDetailResponse>(
      `/user/projects/${projectId}/upload-sessions/${options.sessionId}`,
    )
  }

  /**
   * Search across test failures by error message, stack trace, or test name
   */
  async searchFailures(options: {
    projectId?: string
    query?: string
    searchIn?: 'errors' | 'names' | 'all'
    days?: number
    branch?: string
    limit?: number
    offset?: number
  }): Promise<SearchFailuresResponse> {
    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<SearchFailuresResponse>(
      `/user/projects/${projectId}/search-failures`,
      {
        ...(options.query && { query: options.query }),
        ...(options.searchIn && { searchIn: options.searchIn }),
        ...(options.days && { days: options.days }),
        ...(options.branch && { branch: options.branch }),
        ...(options.limit && { limit: options.limit }),
        ...(options.offset && { offset: options.offset }),
      },
    )
  }

  /**
   * List a test run's attached log files, or read one page of one with `file`
   */
  async getTestRunLogs(options: {
    projectId?: string
    testRunId: string
    file?: string
    q?: string
    after?: number
    limit?: number
  }): Promise<LogFilesResponse | LogLinesResponse> {
    if (!options.testRunId) {
      throw new Error('testRunId is required')
    }

    const projectId = await this.resolveProjectId(options.projectId)
    return this.request<LogFilesResponse | LogLinesResponse>(
      `/user/projects/${projectId}/test-runs/${options.testRunId}/logs`,
      {
        ...(options.file && { file: options.file }),
        ...(options.q && { q: options.q }),
        ...(options.after !== undefined && { after: options.after }),
        ...(options.limit !== undefined && { limit: options.limit }),
      },
    )
  }
}
