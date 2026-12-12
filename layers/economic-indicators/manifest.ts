import { ChartNoAxesColumn } from '@lucide/vue'
import { defineAppModule } from '../core/lib/core/module-registry'

export default defineAppModule({
  id: 'economic-indicators',
  name: '经济指标',
  dependsOn: ['core', 'sme-roster', 'cultivation'],
  routes: ['/api/economic-indicators'],
  clientPages: [{ page: 'economic-indicators', paths: ['/economic-indicators'] }, { page: 'indicator-workbook', paths: ['/indicator-workbook'] }, { page: 'enterprise-panorama', paths: ['/enterprise-panorama'] }],
  jobKinds: [{ kind: 'legacy-indicator-pull', label: '旧源年度指标同步', pullDescription: '按年度更新旧源指标，保留手工录入、采用决定和材料。', group: { id: 'indicators', label: '年度指标' }, spec: 'legacyIndicatorPullSpec' }],
  nav: [{ title: '经济指标', url: '/economic-indicators', icon: ChartNoAxesColumn }, { title: '企业综合查询', url: '/enterprise-panorama', icon: ChartNoAxesColumn }],
})
