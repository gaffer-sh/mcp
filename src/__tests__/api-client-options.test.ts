import { afterEach, describe, expect, it, vi } from 'vitest'
import { GafferApiClient } from '../api-client.js'

const projects = { projects: [], pagination: { total: 0, limit: 50, offset: 0, hasMore: false } }

function headersOf(fetchMock: ReturnType<typeof vi.fn>): Record<string, string> {
  return fetchMock.mock.calls[0]![1].headers
}

describe('gafferApiClient transport options', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to the global fetch and X-Gaffer-Source: mcp', async () => {
    const globalFetch = vi.fn(async () => Response.json(projects))
    vi.stubGlobal('fetch', globalFetch)

    await new GafferApiClient({ apiKey: 'gaf_test', baseUrl: 'https://app.gaffer.sh' }).listProjects({})

    expect(globalFetch).toHaveBeenCalledOnce()
    expect(headersOf(globalFetch)['X-Gaffer-Source']).toBe('mcp')
    expect(headersOf(globalFetch)['User-Agent']).toMatch(/^gaffer-mcp\/\d+\.\d+\.\d+$/)
  })

  it('sends every request through the given fetch with the given source', async () => {
    const globalFetch = vi.fn()
    vi.stubGlobal('fetch', globalFetch)
    const hostFetch = vi.fn(async () => Response.json(projects))

    const client = new GafferApiClient({ apiKey: 'gaf_test', baseUrl: 'https://app.gaffer.sh', fetch: hostFetch, source: 'mcp-hosted' })
    await client.listProjects({})

    expect(globalFetch).not.toHaveBeenCalled()
    expect(hostFetch.mock.calls[0]![0]).toBe('https://app.gaffer.sh/api/v1/user/projects')
    expect(headersOf(hostFetch)).toMatchObject({ 'X-API-Key': 'gaf_test', 'X-Gaffer-Source': 'mcp-hosted' })
  })

  it('treats a hosted OAuth access token (gao_) as a user token', () => {
    const client = new GafferApiClient({ apiKey: 'gao_test', baseUrl: 'https://app.gaffer.sh' })
    expect(client.isUserToken()).toBe(true)
  })
})

describe('gafferApiClient getFlakyTests', () => {
  // GAF-601: threshold 0 was dropped as falsy, so the server applied its 10% default
  // and a test failing 4 of ~97 runs never showed up.
  it('sends threshold 0 instead of falling back to the server default', async () => {
    const hostFetch = vi.fn(async () => Response.json({ flakyTests: [], summary: { threshold: 0, totalFlaky: 0, period: 30 } }))
    const client = new GafferApiClient({ apiKey: 'gaf_test', baseUrl: 'https://app.gaffer.sh', fetch: hostFetch })

    await client.getFlakyTests({ projectId: 'p1', threshold: 0 })

    expect(new URL(hostFetch.mock.calls[0]![0] as string).searchParams.get('threshold')).toBe('0')
  })
})

describe('gafferApiClient request timeout', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('times out a response whose body stalls after the headers', async () => {
    vi.useFakeTimers()
    // Headers arrive, the body never does. Like real fetch, aborting the signal errors the body.
    const stalledFetch = vi.fn(async (_url: string, init: RequestInit) => new Response(new ReadableStream({
      start(controller) {
        init.signal!.addEventListener('abort', () => controller.error(init.signal!.reason))
      },
    }), { status: 200 }))

    const client = new GafferApiClient({ apiKey: 'gaf_test', baseUrl: 'https://app.gaffer.sh', fetch: stalledFetch as typeof fetch })
    const outcome = client.listProjects({}).catch((error: Error) => error)
    await vi.advanceTimersByTimeAsync(10 * 60_000)

    expect(await outcome).toMatchObject({ message: 'Request timed out after 30000ms' })
  })
})
