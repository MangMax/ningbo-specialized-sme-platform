import { defineAppModule } from '../core/lib/core/module-registry'
import { HISTORY_PULL } from './lib/history'

export default defineAppModule({
  id: 'enterprise-history',
  name: '走访与转办',
  routes: ['/api/enterprise-history'],
  clientPages: [{ page: 'enterprise-history', paths: ['/enterprise-history'] }],
  enterpriseLinks: [{ label: '走访与转办', to: (enterpriseId: number) => `/enterprise-history?enterpriseId=${enterpriseId}` }],
  jobKinds: [{
    kind: HISTORY_PULL, label: '走访与转办同步', group: { id: 'enterprise', label: '企业基础库' },
    spec: 'historyPullSpec', pullDescription: '同步走访和转办原单，不发起新的审批。',
  }],
})
