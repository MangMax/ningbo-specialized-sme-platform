import { defineAppModule } from '../core/lib/core/module-registry'
import { HISTORY_PULL, serviceJobs } from './lib/history'

export default defineAppModule({
  id: 'enterprise-history',
  name: '企业服务历史',
  routes: ['/api/enterprise-history', '/api/visit-transfers'],
  clientPages: [{ page: 'enterprise-history', paths: ['/enterprise-history'] }, { page: 'visit-transfers', paths: ['/visit-transfers'] }],
  enterpriseLinks: [{ label: '企业服务历史', to: (enterpriseId: number) => `/enterprise-history?enterpriseId=${enterpriseId}` }],
  jobKinds: [{
    kind: HISTORY_PULL, label: '走访与流转同步', group: { id: 'enterprise', label: '企业基础库' },
    spec: 'historyPullSpec', pullDescription: '同步走访和流转原单，不发起新的审批。',
  }, ...serviceJobs],
})
