import { parseRoute105 } from '../../../utils/parse-maintenance-route'
defineRouteMeta({ openAPI: {
  security: [{ adminSession: [] }, { localAdminSession: [] }, { bearerAuth: [] }, { apiKeyHeader: [] }],
  tags: ['Files'], summary: '#105 替换全部代理解析段',
  description: '使用同源管理员会话或具备 business:write 权限的 REST API 密钥。全量替换 parts。传入空数组可恢复由出处派生的分段。历史解析结果可用 expectedVersion 提交。已绑定输入的结果还须携带预检返回的 inputRef。省略 parseState 时置为 parsed。相同幂等键和请求可读回原回执，版本或输入冲突返回 409。',
  parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'integer', minimum: 1 } }],
  requestBody: { required: true, content: { 'application/json': { schema: {
    type: 'object', additionalProperties: false, required: ['parts','expectedVersion','idempotencyKey','reason'], properties: {
      parts: { type: 'array', maxItems: 1000, items: { type: 'object', additionalProperties: false, required: ['titleCode','eventKind'], properties: {
        declarationId: { type: 'string', format: 'uuid', description: '稳定声明身份;修改坐标时携带,不得引用别的文件或已撤回声明' },
        pageRanges: { type: 'array', maxItems: 1000, description: '1起物理页闭区间;省略保留,[]显式清空;非空必须verifyPhysicalPages预检后commit', items: { type: 'object', additionalProperties: false, required: ['start','end'], properties: { start: { type: 'integer', minimum: 1 }, end: { type: 'integer', minimum: 1 } } } },
        titleCode: { type: 'string', enum: ['little_giant','specialized_sme','innovative_sme'] }, eventKind: { type: 'string', enum: ['award','review','maintain','nurture'] },
        year: { type: 'integer', minimum: 1900, maximum: 2100, nullable: true }, batch: { type: 'integer', minimum: 1, nullable: true }, attachment: { type: 'string', description: '最多500字符', nullable: true }, rowCount: { type: 'integer', minimum: 0 },
      } } },
      parseState: { type: 'string', enum: ['unparsed','parsed','failed'] }, expectedVersion: { type: 'string', description: '64位小写SHA-256版本' },
      inputRef: { $ref: '#/paths/~1api~1files~1{id}~1parse-result~1commit/post/requestBody/content/application~1json/schema/properties/inputRef' },
      idempotencyKey: { type: 'string', description: '去空白后1–200字符' }, actor: { type: 'object', description: '可省略。服务器根据当前会话或密钥记录操作人。', additionalProperties: false, required: ['type','id'], properties: { type: { type: 'string', enum: ['user','agent'] }, id: { type: 'string', description: '去空白后1–200字符' } } }, reason: { type: 'string', description: '去空白后1–2000字符' },
    },
  } } } },
  responses: { 200: { description: '{receiptId,replayed,state}; state 与 GET 一致。' }, 400: { description: '重复段/非法或未知字段整批拒绝' }, 401: { description: '会话或密钥缺失、过期或已撤销' }, 403: { description: '写权限不足或会话未通过同源校验' }, 404: { description: '文件不存在' }, 409: { description: '版本/幂等/已移出冲突' } },
} })
export default parseRoute105('replace')
