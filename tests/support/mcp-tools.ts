type ToolPage = { tools: readonly unknown[]; nextCursor?: string }

/** Follow the server's opaque cursor with the same client and credentials on each request. */
export async function listAllMcpTools<Page extends ToolPage>(
  readPage: (params: { cursor?: string }) => Promise<Page>,
): Promise<{ tools: Page['tools'][number][] }> {
  const tools: Page['tools'][number][] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await readPage(cursor === undefined ? {} : { cursor })
    tools.push(...page.tools)
    cursor = page.nextCursor
    if (cursor !== undefined && seen.has(cursor)) throw new Error('MCP tools/list repeated its cursor')
    if (cursor !== undefined) seen.add(cursor)
  } while (cursor !== undefined)
  return { tools }
}
