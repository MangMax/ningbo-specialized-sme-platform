import { ocrPageHttp106 } from '../../../../utils/ocr-page-http-106'

defineRouteMeta({
  openAPI: {
    tags: ['OCR'],
    summary: '按文件 ID 与页号读 OCR 结果',
    description: '使用管理员会话或具备 files:read 权限的 REST API 密钥。按文件 ID 和页号读取 OCR 结果。results[].version 是该页后续写入使用的版本。',
    security: [{ adminSession: [] }, { localAdminSession: [] }, { bearerAuth: [] }, { apiKeyHeader: [] }],
    parameters: [
      { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
      { name: 'page', in: 'path', required: true, schema: { type: 'integer', minimum: 1, maximum: 2000 } },
    ],
    responses: { 200: { description: '单页结果。', content: { 'application/json': { schema: { type: 'object', properties: { file: { type: 'object' }, page: { type: 'integer' }, pages: { type: 'array', items: { type: 'integer' } }, markdown: { type: 'string' }, results: { type: 'array', items: { type: 'object', properties: { page: { type: 'integer' }, version: { type: 'string' }, engine: { type: 'string' }, model: { type: 'string', nullable: true }, channel: { type: 'string' }, createdAt: { type: 'string' }, chars: { type: 'integer' }, pageRelPath: { type: 'string', nullable: true }, url: { type: 'string', nullable: true } } } } } } } } }, 400: { description: '参数或字段非法。' }, 401: { description: '会话或密钥缺失、过期或已撤销' }, 403: { description: '文件读取权限不足' }, 404: { description: '文件不存在/写入目标已移出;读取页不存在。' }, 409: { description: '预期页版本不符。' }, 415: { description: '写入目标不是 PDF。' } },
  },
})

export default defineEventHandler(event => ocrPageHttp106(event, 'get'))
