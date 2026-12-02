import type { GafferApiClient } from '../api-client.js'
import type { TestCaseDetail, TestCaseStatus } from '../types.js'
import { z } from 'zod'

const TEST_STATUSES = ['passed', 'failed', 'skipped', 'flaky', 'timedOut'] as const satisfies readonly TestCaseStatus[]

/**
 * Input schema for get_test_run_details tool
 */
export const getTestRunDetailsInputSchema = {
  testRunId: z
    .string()
    .describe('The test run ID to get details for. Use list_test_runs to find test run IDs.'),
  projectId: z
    .string()
    .optional()
    .describe('Project ID. Required for user API keys (gaf_). Not needed for project tokens — omit and it resolves automatically.'),
  status: z
    .enum(TEST_STATUSES)
    .optional()
    .describe('Filter tests by status. Returns only tests matching this status. "flaky" selects tests that failed then passed on retry, "timedOut" those that hit the test timeout.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    .describe('Maximum number of tests to return (default: 100, max: 500)'),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Number of tests to skip for pagination (default: 0)'),
}

/**
 * Output schema for get_test_run_details tool
 */
export const getTestRunDetailsOutputSchema = {
  testRunId: z.string(),
  commitSha: z.string().nullable(),
  branch: z.string().nullable(),
  framework: z.string().nullable(),
  createdAt: z.string(),
  summary: z.object({
    passed: z.number(),
    failed: z.number(),
    skipped: z.number(),
    total: z.number(),
    flaky: z.number().optional(),
  }),
  tests: z.array(z.object({
    name: z.string(),
    fullName: z.string(),
    status: z.enum(TEST_STATUSES),
    durationMs: z.number().nullable(),
    filePath: z.string().nullable(),
    error: z.string().nullable(),
    errorStack: z.string().nullable(),
    suite: z.string().nullable().optional(),
    line: z.number().nullable().optional(),
    retryAttempt: z.number().nullable().optional(),
    startedAt: z.string().optional(),
    stoppedAt: z.string().optional(),
    workerIndex: z.number().optional(),
    attachments: z.array(z.object({
      name: z.string(),
      contentType: z.string(),
      file: z.string().nullable(),
    })).optional(),
    testKey: z.string().optional(),
    failureLabel: z.enum(['new', 'failing_on_main', 'flaky']).nullable().optional(),
    failingSince: z.object({ commitSha: z.string(), reportId: z.string() }).optional(),
    recentlyFlaky: z.boolean().optional(),
  })),
  verdictsReady: z.boolean().optional(),
  pagination: z.object({
    total: z.number(),
    limit: z.number(),
    offset: z.number(),
    hasMore: z.boolean(),
  }),
}

export interface GetTestRunDetailsInput {
  testRunId: string
  projectId?: string
  status?: TestCaseStatus
  limit?: number
  offset?: number
}

export interface GetTestRunDetailsOutput {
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
    flaky?: number
  }
  tests: TestCaseDetail[]
  verdictsReady?: boolean
  pagination: {
    total: number
    limit: number
    offset: number
    hasMore: boolean
  }
}

/**
 * Execute get_test_run_details tool
 */
export async function executeGetTestRunDetails(
  client: GafferApiClient,
  input: GetTestRunDetailsInput,
): Promise<GetTestRunDetailsOutput> {
  const response = await client.getTestRunDetails({
    projectId: input.projectId,
    testRunId: input.testRunId,
    status: input.status,
    limit: input.limit,
    offset: input.offset,
  })

  return {
    testRunId: response.testRunId,
    commitSha: response.commitSha,
    branch: response.branch,
    framework: response.framework,
    createdAt: response.createdAt,
    summary: response.summary,
    tests: response.tests,
    ...(response.verdictsReady !== undefined && { verdictsReady: response.verdictsReady }),
    pagination: response.pagination,
  }
}

/**
 * Tool metadata
 */
export const getTestRunDetailsMetadata = {
  name: 'get_test_run_details',
  title: 'Get Test Run Details',
  description: `Get parsed test results for a specific test run.

Parameters:
- testRunId (required): The test run ID to get details for
- projectId (optional): Project ID — required for user API keys, auto-resolved for project tokens
- status (optional): Filter by test status: "passed", "failed", "skipped", "flaky" or "timedOut"
- limit (optional): Max tests to return (default: 100, max: 500)
- offset (optional): Pagination offset (default: 0)

Returns:
- testRunId: The test run ID
- commitSha: Git commit SHA (null if not recorded)
- branch: Git branch name (null if not recorded)
- framework: Test framework (e.g., "playwright", "vitest")
- createdAt: When the test run was created (ISO 8601)
- summary: Overall counts (passed, failed, skipped, total, flaky)
- tests: Array of individual test results with:
  - name: Short test name
  - fullName: Full test name including describe blocks
  - status: Test status (passed, failed, skipped, flaky, timedOut)
  - durationMs: Test duration in milliseconds (null if not recorded)
  - filePath: Test file path (null if not recorded)
  - error: Error message for failed tests (null otherwise)
  - errorStack: Full stack trace for failed tests (null otherwise)
  - suite: Enclosing suite or describe block (null if not recorded)
  - line: Line number of the test in its file (null if not recorded)
  - retryAttempt: Retry attempt that produced this result (null if not recorded)
  - startedAt / stoppedAt: Wall-clock window of the test, ISO 8601 UTC (omitted unless the report records it; Playwright JSON does)
  - workerIndex: 0-based Playwright worker that ran the test (omitted if not recorded)
  - attachments: Files the test attached on its last attempt (Playwright JSON only; omitted when none), each with:
    - name: Attachment name as the reporter wrote it (e.g. "trace", "screenshot", "video")
    - contentType: MIME type
    - file: Filename within this run's upload (a path, not a URL), or null when the file was not uploaded
  - testKey: Stable identity of the test across runs (omitted for runs uploaded before test keys)
  - failureLabel: On failed, timedOut and flaky tests only, against the default branch (null while not yet labelled, or when verdictsReady is true and the project has no default-branch run to compare with):
    - "new": the test is not already failing on the default branch, so this change likely caused the failure; start here.
    - "failing_on_main": the test already fails on the default branch, so this change did not cause it.
    - "flaky": the test failed and passed on this same commit, so the failure is not a reliable signal.
  - failingSince: For "failing_on_main" only, when known: the default-branch run where it started failing (commitSha, reportId)
  - recentlyFlaky: The test was flaky in some run on any branch in the last 14 days (present once labelled)
- verdictsReady: false means some failures on this page are not labelled yet (labels land a few seconds after upload); call again in a few seconds.
- pagination: Pagination info (total, limit, offset, hasMore)

Use cases:
- "Show me all failed tests from this test run"
- "Get the test results from commit abc123"
- "List tests that took the longest in this run"
- "Find tests with errors in the auth module"
- "Which of these failures did my change cause?" (failureLabel "new")

Note: For aggregate analytics like flaky test detection or duration trends,
use get_test_history, get_flaky_tests, or get_slowest_tests instead.`,
}
