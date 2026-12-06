import { mcp } from 'nitro-mcp-toolkit/servers'
import { createRosterMcpHttpHandler } from './mcp-http-handler'

export default createRosterMcpHttpHandler({ server: mcp })
