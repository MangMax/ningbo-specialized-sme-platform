import { ocrPageHttp106 } from '../../../../utils/ocr-page-http-106'

defineRouteMeta({
  openAPI: {
    tags: ['OCR'],
    summary: '按文件 ID 与页号写回 OCR 结果',
    description: '使用同源管理员会话或具备 files:write 权限的 REST API 密钥。写入指定页的 OCR 结果。expectedVersion 须与当前页版本一致，新建页传 null。发生冲突时返回 409。',
    parameters: [
      { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
      { name: 'page', in: 'path', required: true, schema: { type: 'integer', minimum: 1, maximum: 2000 } },
    ],
    security: [{ adminSession: [] }, { localAdminSession: [] }, { bearerAuth: [] }, { apiKeyHeader: [] }],
    requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['markdown', 'expectedVersion'], properties: { markdown: { type: 'string' }, engine: { type: 'string' }, model: { type: 'string', nullable: true }, expectedVersion: { type: 'string', nullable: true, description: '读回的不透明页版本;null=预期不存在;必填' } } } } } },
    responses: { 200: { description: '单页结果。', content: { 'application/json': { schema: { type: 'object', properties: { file: { type: 'object' }, channel: { type: 'string', enum: ['upload'] }, source: { type: 'string', enum: ['markdown'] }, written: { type: 'integer' }, pages: { type: 'array', items: { type: 'integer' } }, pageCount: { type: 'integer', nullable: true }, renderedPageImages: { type: 'integer', nullable: true }, warning: { type: 'string', nullable: true } } } } } }, 400: { description: '参数或字段非法。' }, 401: { description: '会话或密钥缺失、过期或已撤销' }, 403: { description: '写权限不足或会话未通过同源校验' }, 404: { description: '文件不存在/写入目标已移出;读取页不存在。' }, 409: { description: '预期页版本不符。' }, 415: { description: '写入目标不是 PDF。' } },
  },
})

export default defineEventHandler(event => ocrPageHttp106(event, 'save'))
