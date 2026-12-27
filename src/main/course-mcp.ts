import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { resourcePath } from './env'

export async function courseLibrary(query?: string, documents?: {name:string;text:string}[]) {
  const client = new Client({name:'openagent-desktop',version:'0.1.0'})
  const transport = new StdioClientTransport({command:process.execPath,args:[resourcePath('course-mcp','server.cjs')],
    env:{ELECTRON_RUN_AS_NODE:'1'},stderr:'ignore'})
  try {
    await client.connect(transport)
    const {tools} = await client.listTools()
    if (query === undefined) return {server:client.getServerVersion(),tools}
    if (!tools.some(t=>t.name==='search_documents')) throw Error('课程资料服务未提供检索工具')
    const result = await client.callTool({name:'search_documents',arguments:{query, documents}})
    const item = Array.isArray(result.content) ? result.content[0] : undefined
    if (result.isError || item?.type !== 'text') throw Error(item?.text || '资料检索失败')
    return JSON.parse(item.text)
  } finally { await client.close() }
}
