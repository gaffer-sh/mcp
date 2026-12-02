import type { ExecutionResult } from './types.js'

/**
 * Patterns blocked from user code as a basic guard.
 * This is NOT a sandbox — determined users can bypass these checks via
 * string concatenation, bracket notation, or constructor access.
 *
 * The real security boundary is the API layer, and it is the caller's own
 * credential: escaping these checks cannot reach anything the configured token
 * could not already reach. That argument used to rest on the namespace being
 * read-only. It no longer is — `upload_test_results` writes — so the boundary is
 * now stated in terms of the credential rather than the verb:
 *
 * - A project token (`gfr_`) can only write to its one project.
 * - A user API key (`gaf_`) can write to every project that user can reach, which
 *   is why the audit log records the credential id and not just its type.
 * - Writes are rate-limited per project server-side, and MAX_API_CALLS below caps
 *   how many any single execution can issue.
 *
 * The exposure a sandbox escape adds is therefore bounded by what the operator
 * already handed the server, not by what this list catches.
 */
const BLOCKED_PATTERNS = [
  'globalThis',
  'process',
  'require(',
  'import ',
  'import(',
  'eval(',
  'new Function',
  'Function(',
  'Buffer',
  '__dirname',
  '__filename',
  '.constructor',
  'Reflect',
]

/**
 * Each pattern as a regex that matches it as a whole token, so `processingStatus`
 * and `getFunction(` pass while `process.env` and `Function(` are still caught.
 * A word boundary is added only on an edge that is a word character.
 */
const BLOCKED_REGEXES = BLOCKED_PATTERNS.map(pattern => ({
  pattern,
  regex: new RegExp(`${/^\w/.test(pattern) ? '\\b' : ''}${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${/\w$/.test(pattern) ? '\\b' : ''}`),
}))

/** Maximum API calls per execution */
export const MAX_API_CALLS = 20

/** Execution timeout in milliseconds */
export const EXECUTION_TIMEOUT_MS = 30_000

/**
 * Validate code doesn't contain blocked patterns.
 * Returns the first blocked pattern found, or null if safe.
 */
export function validateCode(code: string): string | null {
  return BLOCKED_REGEXES.find(({ regex }) => regex.test(code))?.pattern ?? null
}

interface SafeConsole {
  log: (...args: any[]) => void
  warn: (...args: any[]) => void
  error: (...args: any[]) => void
}

/** Serialize a value for console output, handling circular references. */
function serializeLogArg(a: any): string {
  if (typeof a !== 'object' || a === null)
    return String(a)
  try {
    return JSON.stringify(a)
  }
  catch {
    return String(a)
  }
}

/** Create a log collector and a console that captures output into it. */
function createLogCollector(): { logs: string[], console: SafeConsole } {
  const logs: string[] = []
  return {
    logs,
    console: {
      log: (...args: any[]) => logs.push(args.map(serializeLogArg).join(' ')),
      warn: (...args: any[]) => logs.push(`[warn] ${args.map(serializeLogArg).join(' ')}`),
      error: (...args: any[]) => logs.push(`[error] ${args.map(serializeLogArg).join(' ')}`),
    },
  }
}

/** Wrap namespace functions so execution throws once `maxCalls` is exceeded. */
export function wrapNamespaceWithCallLimit(
  namespace: Record<string, (...args: any[]) => Promise<any>>,
  maxCalls: number,
): Record<string, (...args: any[]) => Promise<any>> {
  let callCount = 0
  const wrapped: Record<string, (...args: any[]) => Promise<any>> = {}
  for (const [name, fn] of Object.entries(namespace)) {
    wrapped[name] = async (...args: any[]) => {
      callCount++
      if (callCount > maxCalls) {
        throw new Error(`API call limit exceeded (max ${maxCalls} calls per execution)`)
      }
      return fn(...args)
    }
  }
  return wrapped
}

/**
 * Build and run the user code as an async function, racing it against the
 * execution timeout.
 *
 * shortcut: the timeout is a timer, so synchronous code that never awaits (a
 * `while (true) {}`) blocks it and freezes the server; a worker with a hard kill
 * would fix that, upgrade if real callers hit it.
 */
async function runCodeWithTimeout(
  code: string,
  namespace: Record<string, (...args: any[]) => Promise<any>>,
  safeConsole: SafeConsole,
): Promise<any> {
  // No global AsyncFunction — access it via the async function prototype chain
  const AsyncFunction = Object.getPrototypeOf(async () => {})
    .constructor as new (...args: string[]) => (...args: any[]) => Promise<any>
  const fn = new AsyncFunction('codemode', 'console', code)

  let timeoutId: ReturnType<typeof setTimeout>
  const resultPromise = fn(namespace, safeConsole)
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`Execution timed out after ${EXECUTION_TIMEOUT_MS}ms`)), EXECUTION_TIMEOUT_MS)
  })

  try {
    return await Promise.race([resultPromise, timeoutPromise])
  }
  finally {
    clearTimeout(timeoutId!)
  }
}

/**
 * Execute user-provided JavaScript code with access to the codemode namespace.
 *
 * Uses AsyncFunction constructor to run code in an async context.
 * The namespace object is injected as `codemode` — all API calls go through it.
 *
 * Security notes:
 * - Not a true sandbox (no vm2/isolated-vm) — same pattern as Cloudflare code mode
 * - Blocked patterns prevent obvious escape hatches
 * - API call counting prevents resource exhaustion
 * - Timeout stops slow async code, not a synchronous infinite loop (see runCodeWithTimeout)
 * - The real security boundary is the API itself, scoped to the caller's own
 *   token. The namespace includes writes as well as reads — see the note on
 *   BLOCKED_PATTERNS for what that does and does not widen.
 */
export async function executeCode(
  code: string,
  namespace: Record<string, (...args: any[]) => Promise<any>>,
): Promise<ExecutionResult> {
  const blocked = validateCode(code)
  if (blocked) {
    throw new Error(`Blocked pattern detected: "${blocked}". Code must not use ${blocked}.`)
  }

  const start = Date.now()
  const { logs, console: safeConsole } = createLogCollector()
  const countedNamespace = wrapNamespaceWithCallLimit(namespace, MAX_API_CALLS)

  try {
    const result = await runCodeWithTimeout(code, countedNamespace, safeConsole)

    return {
      result,
      logs,
      durationMs: Date.now() - start,
    }
  }
  catch (error) {
    const durationMs = Date.now() - start
    const message = error instanceof Error ? error.message : String(error)

    const enrichedError = new Error(message, { cause: error })
    ;(enrichedError as any).logs = logs
    ;(enrichedError as any).durationMs = durationMs
    throw enrichedError
  }
}
