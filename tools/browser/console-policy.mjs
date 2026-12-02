/** Expected signed-out startup errors must be backed by an actual 401 and a bounded number of diagnostics. */
export function createConsolePolicy() {
  let refresh401 = 0
  let renewLogs = 0
  let meLogs = 0
  return {
    response(response) {
      if (response.status === 401 && new URL(response.url).pathname.endsWith('/auth/refresh')) refresh401++
    },
    expected(args) {
      if (args[0]?.value === '[features/auth/accountClient.ts:renew] Operation failed' && args[2]?.value === 'expected:auth-renew-401') { renewLogs++; return true }
      if (args[0]?.value === '[features/auth/accountClient.ts:me] Operation failed' && args[2]?.value === 'expected:auth-me-401') { meLogs++; return true }
      return false
    },
    verify() {
      // React StrictMode can share one refresh between two startup me() calls.
      if (renewLogs !== refresh401 || meLogs > 2 * refresh401) throw new Error(`Signed-out diagnostics do not match refresh responses: ${refresh401}/${renewLogs}/${meLogs}`)
    },
  }
}
