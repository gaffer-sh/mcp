import type { GafferApiClient } from '../api-client.js'
import { z } from 'zod'

/**
 * Input schema for get_flaky_tests tool
 */
export const getFlakyTestsInputSchema = {
  projectId: z
    .string()
    .optional()
    .describe('Project ID. Required for user API keys (gaf_). Not needed for project tokens — omit and it resolves automatically.'),
  threshold: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('Minimum failure rate to be considered flaky (0-1, default: the organization flaky threshold setting, 10% unless changed). Pass 0 to include tests that fail only rarely'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Maximum number of flaky tests to return (default: 50)'),
  days: z
    .number()
    .int()
    .min(1)
    .max(365)
    .optional()
    .describe('Analysis period in days (default: 30). Capped to the plan\'s analytics window: 30 days on Free, 90 on Pro, 180 on Team'),
}

/**
 * Output schema for get_flaky_tests tool
 */
export const getFlakyTestsOutputSchema = {
  flakyTests: z.array(z.object({
    name: z.string(),
    fullName: z.string().optional().describe('Tells apart entries that share a name, one per Playwright project'),
    failureRate: z.number().describe('Failed runs / total runs (0-1)'),
    failureCount: z.number().describe('Failed runs in the period'),
    flipRate: z.number().describe('Deprecated alias of failureRate. A failure rate, not a flip rate'),
    flipCount: z.number().describe('Deprecated alias of failureCount. A failure count, not status flips'),
    totalRuns: z.number(),
    lastSeen: z.string(),
    flakinessScore: z.number(),
  })),
  summary: z.object({
    threshold: z.number(),
    totalFlaky: z.number(),
    period: z.number(),
  }),
  meta: z.object({
    appliedDays: z.number(),
    requestedDays: z.number(),
    clampedByPlan: z.literal(true),
  }).optional().describe('Present only when the plan capped days: summary.period is appliedDays, not requestedDays'),
}

export interface GetFlakyTestsInput {
  projectId?: string
  threshold?: number
  limit?: number
  days?: number
}

export interface GetFlakyTestsOutput {
  flakyTests: Array<{
    name: string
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
  }>
  summary: {
    threshold: number
    totalFlaky: number
    period: number
  }
  meta?: { appliedDays: number, requestedDays: number, clampedByPlan: true }
}

/**
 * Execute get_flaky_tests tool
 */
export async function executeGetFlakyTests(
  client: GafferApiClient,
  input: GetFlakyTestsInput,
): Promise<GetFlakyTestsOutput> {
  const response = await client.getFlakyTests({
    projectId: input.projectId,
    threshold: input.threshold,
    limit: input.limit,
    days: input.days,
  })

  return {
    flakyTests: response.flakyTests,
    summary: response.summary,
    ...(response.meta && { meta: response.meta }),
  }
}

/**
 * Tool metadata
 */
export const getFlakyTestsMetadata = {
  name: 'get_flaky_tests',
  title: 'Get Flaky Tests',
  description: `Get the list of flaky tests in a project.

A test is counted as flaky when, over the period, its failure rate across passed
and failed runs is above threshold (default 10%) and below 90%, with at least 5
such runs. Skipped runs are ignored. So a test that failed 4 times in ~100 runs
(4%) is not listed at the default; pass threshold: 0 to include tests that
fail only rarely.
Tests are ranked by a composite flakinessScore that factors in flip behavior,
failure rate, and duration variability.

Returns:
- List of flaky tests sorted by flakinessScore (most flaky first), with:
  - name: Test name. Several entries can share one, one per Playwright project
  - fullName: Suite path and title, e.g. "Login > signs in [webkit]". Pass it to get_test_history to see that project's runs only
  - failureRate: Failed runs / total runs (0-1)
  - failureCount: Failed runs in the period
  - flipRate, flipCount: Deprecated aliases of failureRate and failureCount.
    They are failure counts, not flips between pass and fail
  - totalRuns: Total test executions analyzed
  - lastSeen: When the test last ran
  - flakinessScore: Composite score (0-1) combining flip proximity, failure rate, and duration variability
- Summary with threshold used, total count, and period (the days actually analyzed)
- meta: present only when days was capped to the plan's analytics window
  (30 days on Free, 90 on Pro, 180 on Team), with appliedDays and requestedDays

Use this after get_project_health shows flaky tests exist, to identify which
specific tests are flaky and need investigation.`,
}
