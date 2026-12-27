// Only the documents supplied by the desktop host enter this process.
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
const lab = require('../../course-lab/lab.js')
const server = new Server({name:'openagent-course-library',version:'1.0.0'},{capabilities:{tools:{}}})
server.setRequestHandler(ListToolsRequestSchema, async () => ({tools:[{
  name:'search_documents', description:'在会话文档中检索并返回带文件名、行号的来源片段。',
  inputSchema:{type:'object',properties:{query:{type:'string'},documents:{type:'array',items:{type:'object',
    properties:{name:{type:'string'},text:{type:'string'}},required:['name','text']}}}, required:['query','documents']}
}]}))
server.setRequestHandler(CallToolRequestSchema, async request => {
  const { name, arguments: args } = request.params
  if (name !== 'search_documents' || typeof args?.query !== 'string' || !args.query.trim() || args.query.length > 500 || !Array.isArray(args.documents)) throw Error('文档检索参数无效')
  const docs: {name:string;text:string}[] = args.documents
  if (!docs.length || docs.length>100 || docs.some(d=>typeof d.name!=='string' || typeof d.text!=='string') || docs.reduce((n,d)=>n+d.text.length,0)>1_000_000) throw Error('请先上传文本资料，每次总计不超过 100 万字符。')
  const found = lab.rag({docs, query:args.query, size:320, overlap:50,topK:5})
  const sources = found.reranked.filter((row:{coverage:number})=>row.coverage>0).slice(0,5)
  return {content:[{type:'text',text:JSON.stringify({sources})}]}
})
server.connect(new StdioServerTransport()).catch(()=>{process.exitCode=1})
