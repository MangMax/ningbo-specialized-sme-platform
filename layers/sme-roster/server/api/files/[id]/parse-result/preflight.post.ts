import { parseRoute105 } from '../../../../utils/parse-maintenance-route'
defineRouteMeta({ openAPI: {
  security: [{ adminSession: [] }, { localAdminSession: [] }, { bearerAuth: [] }, { apiKeyHeader: [] }],
  tags: ['Files'], summary: '#310 冻结解析实际输入',
  description: '使用同源管理员会话或具备 business:write 权限的 REST API 密钥。按文件当前字节校验登记的 SHA-256。选择 OCR 输入时，提交实际读取的页号和 OCR 版本。预检返回独立的 inputRef 和 expectedVersion，须在提交时原样带回。',
  parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'integer', minimum: 1 } }],
  requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['kind'], properties: {
    verifyPhysicalPages: { type: 'boolean', description: '#669 可选:真实PDFium物理页数与内容epoch核实;Office/不可读PDF返回409;不渲染不使用OCR' },
    kind: { type: 'string', enum: ['file','ocr'] }, pages: { type: 'array', maxItems: 10000, description: 'ocr必填且非空、页号不重复;file省略或[]', items: { type: 'object', additionalProperties: false, required: ['page','version'], properties: { page: { type: 'integer', minimum: 1 }, version: { type: 'string', description: 'OCR页版本id:revision,两部分均为无前导0的十进制正整数' } } } },
  } } } } },
  responses: { 200: { description: '{expectedVersion,inputRef:{format:1,fileId,relPath,sha256,kind,pages:[{page,version}]}};no-store' }, 400: { description: '非法选择/重复页' }, 401: { description: '会话或密钥缺失、过期或已撤销' }, 403: { description: '写权限不足或会话未通过同源校验' }, 404: { description: '文件不存在' }, 409: { description: '磁盘/登记身份不一致或OCR版本已变化;重新读取核实后预检' } },
} })
export default parseRoute105('preflight')
