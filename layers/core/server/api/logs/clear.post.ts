import { createLoggingRoute } from '../../utils/logging-route'
defineRouteMeta({ openAPI: { tags: ['日志'], summary: '确认范围清理运行日志', description: '仅限管理员浏览器会话（需同源 CSRF），API Key 一律拒绝。JSON {from,to,confirm:true}，可带摘要精确筛选，module 接受已登记的模块 id 或 :unlabeled；时间范围必填。每次最多1000条，hasMore提示继续；清理结果另记 source=log 事件。不触碰业务库/审计/文件。请求最大4096字节。', security: [{ adminSession: [] }, { localAdminSession: [] }], responses: { 200: { description: 'deleted,hasMore' }, 400: { description: '范围或确认缺失' }, 401: { description: '未认证请求拒绝' }, 403: { description: 'API Key 或跨站请求拒绝' } } } })
export default createLoggingRoute('clear')
