import { parseRoute105 } from '../../../utils/parse-maintenance-route'
defineRouteMeta({ openAPI: {
  security: [{ adminSession: [] }, { localAdminSession: [] }, { bearerAuth: [] }, { apiKeyHeader: [] }],
  tags: ['Files'], summary: '#105 仅更正解析状态,保留全部段', description: '使用同源管理员会话或具备 business:write 权限的 REST API 密钥。更正 parseState 并保留全部分段。提交 expectedVersion、idempotencyKey 和 reason。提供 parts 或将状态设为 null 会返回 400。版本冲突与重放规则同 PUT。',
  parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'integer', minimum: 1 } }],
  requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['parseState','expectedVersion','idempotencyKey','reason'], properties: {
    parseState: { type: 'string', enum: ['unparsed','parsed','failed'] }, expectedVersion: { type: 'string', description: '64位小写SHA-256版本' }, idempotencyKey: { type: 'string', description: '去空白后1–200字符' },
    actor: { $ref: '#/paths/~1api~1files~1{id}~1parse-result/put/requestBody/content/application~1json/schema/properties/actor' }, reason: { type: 'string', description: '去空白后1–2000字符' },
  } } } } },
  responses: { 200: { description: '{receiptId,replayed,state}' }, 400: { description: '非法状态/parts/未知字段' }, 401: { description: '会话或密钥缺失、过期或已撤销' }, 403: { description: '写权限不足或会话未通过同源校验' }, 404: { description: '文件不存在' }, 409: { description: '版本/幂等/已移出冲突' } },
} })
export default parseRoute105('status')
