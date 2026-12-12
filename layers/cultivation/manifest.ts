import { defineAppModule } from '../core/lib/core/module-registry'

export const cultivationManifest = defineAppModule({
  id: 'cultivation',
  name: '培育与申报',
  dependsOn: ['core'],
  routes: ['/api/cultivation'],
  clientPages: [{ page: 'cultivation', paths: ['/cultivation'] }],
  enterpriseLinks: [{ label: '培育与申报', to: (id: number) => `/cultivation/enterprises/${id}` }],
  jobKinds: [{
    kind: 'cultivation-pull', label: '拉取培育与申报', spec: 'cultivationPullSpec',
    pullDescription: '同步培育库成员、历次申报和各轮辅导记录，不发起派工或审核。',
    group: { id: 'cultivation', label: '培育与申报' },
  }],
})
