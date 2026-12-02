import type { GafferApiClient } from '../../api-client.js'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { executeGetTestRunDetails, getTestRunDetailsOutputSchema } from '../get-test-run-details.js'

const errorStack = 'AssertionError: boom\n    at auth.spec.ts:25:5'
const failedTest = {
  name: 'rejects',
  fullName: 'rejects',
  status: 'failed',
  durationMs: 200,
  filePath: null,
  error: 'boom',
  errorStack,
}

function clientReturning(summary: object, test: object, extra: object = {}) {
  return {
    getTestRunDetails: vi.fn().mockResolvedValue({
      ...extra,
      testRunId: 'rpt-1',
      commitSha: null,
      branch: null,
      framework: 'junit',
      createdAt: '2026-11-02T00:00:00.000Z',
      summary,
      tests: [test],
      pagination: { total: 1, limit: 100, offset: 0, hasMore: false },
    }),
  } as unknown as GafferApiClient
}

const outputSchema = z.object(getTestRunDetailsOutputSchema)

describe('get_test_run_details', () => {
  it('passes the API\'s errorStack through to the agent', async () => {
    const client = clientReturning({ passed: 0, failed: 1, skipped: 0, total: 1 }, failedTest)

    const result = await executeGetTestRunDetails(client, { testRunId: 'rpt-1' })

    expect(result.tests[0]!.errorStack).toBe(errorStack)
    // An API deployment without suite/line/retryAttempt/flaky or the failure label fields must still validate.
    expect(result.tests[0]).not.toHaveProperty('failureLabel')
    expect(result).not.toHaveProperty('verdictsReady')
    expect(outputSchema.safeParse(result).success).toBe(true)
  })

  it('passes failureLabel, failingSince, recentlyFlaky and verdictsReady through', async () => {
    const label = {
      testKey: 'b'.repeat(32),
      failureLabel: 'failing_on_main',
      failingSince: { commitSha: 'def', reportId: 'rpt-0' },
      recentlyFlaky: false,
    }
    const client = clientReturning({ passed: 0, failed: 1, skipped: 0, total: 1 }, { ...failedTest, ...label }, { verdictsReady: true })

    const result = await executeGetTestRunDetails(client, { testRunId: 'rpt-1' })

    expect(result.tests[0]).toMatchObject(label)
    expect(result.verdictsReady).toBe(true)
    expect(outputSchema.parse(result).tests[0]).toMatchObject(label)
  })

  it('validates a flaky test whose label is not written yet', async () => {
    const client = clientReturning(
      { passed: 0, failed: 0, skipped: 0, flaky: 1, total: 1 },
      { ...failedTest, status: 'flaky', failureLabel: null },
      { verdictsReady: false },
    )

    const result = await executeGetTestRunDetails(client, { testRunId: 'rpt-1', status: 'flaky' })

    expect(client.getTestRunDetails).toHaveBeenCalledWith(expect.objectContaining({ status: 'flaky' }))
    expect(result.verdictsReady).toBe(false)
    expect(outputSchema.parse(result).tests[0]!.failureLabel).toBeNull()
  })

  it('passes a null label through on a ready run whose project has no default-branch run (GAF-803)', async () => {
    const client = clientReturning(
      { passed: 0, failed: 1, skipped: 0, total: 1 },
      { ...failedTest, failureLabel: null, recentlyFlaky: false },
      { verdictsReady: true },
    )

    const result = await executeGetTestRunDetails(client, { testRunId: 'rpt-1' })

    expect(result.verdictsReady).toBe(true)
    expect(outputSchema.parse(result).tests[0]!.failureLabel).toBeNull()
  })

  it('passes suite, line, retryAttempt and summary.flaky through', async () => {
    const client = clientReturning(
      { passed: 0, failed: 1, skipped: 0, flaky: 1, total: 1 },
      { ...failedTest, suite: 'auth', line: 25, retryAttempt: 2 },
    )

    const result = await executeGetTestRunDetails(client, { testRunId: 'rpt-1' })

    expect(result.summary.flaky).toBe(1)
    expect(result.tests[0]).toMatchObject({ suite: 'auth', line: 25, retryAttempt: 2 })
    expect(outputSchema.safeParse(result).success).toBe(true)
  })

  it('passes each test\'s attachments through, including an unuploaded file', async () => {
    const attachments = [
      { name: 'trace', contentType: 'application/zip', file: 'login-chromium/trace.zip' },
      { name: 'screenshot', contentType: 'image/png', file: null },
    ]
    const client = clientReturning({ passed: 0, failed: 1, skipped: 0, total: 1 }, { ...failedTest, attachments })

    const result = await executeGetTestRunDetails(client, { testRunId: 'rpt-1' })

    expect(result.tests[0]!.attachments).toEqual(attachments)
    expect(outputSchema.parse(result).tests[0]!.attachments).toEqual(attachments)
  })
})
