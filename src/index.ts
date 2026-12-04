#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { GafferApiClient } from './api-client.js'
import { createGafferMcpServer, executeCode } from './codemode/index.js'

/**
 * Gaffer MCP Server over stdio. The server itself is built in
 * `codemode/server.ts`, shared with HTTP hosts.
 */
async function main() {
  // stderr only: stdout is the JSON-RPC channel.
  console.error('@gaffer-sh/mcp is deprecated. Use the hosted endpoint https://app.gaffer.sh/mcp instead: https://gaffer.sh/docs/mcp/')

  const apiKey = process.env.GAFFER_API_KEY
  if (!apiKey) {
    console.error('Error: GAFFER_API_KEY environment variable is required')
    console.error('Connect to https://app.gaffer.sh/mcp instead. Setup: https://gaffer.sh/docs/mcp/')
    process.exit(1)
  }

  const server = createGafferMcpServer(GafferApiClient.fromEnv(), executeCode)

  // Connect via stdio transport
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

// Run the server
main().catch((error) => {
  console.error('Fatal error:', error)
  process.exit(1)
})
