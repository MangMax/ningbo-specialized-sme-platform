import { cultivationManifest } from '../layers/cultivation/public'
import core from '../layers/core/lib/core/manifest'
import roster from '../layers/sme-roster/manifest'

import { leadListsManifest } from '../layers/lead-lists/public'

import { economicIndicatorsManifest } from '../layers/economic-indicators/public'

import { enterpriseHistoryManifest } from '../layers/enterprise-history/public'

export const appManifests = [core, roster, leadListsManifest, economicIndicatorsManifest, cultivationManifest, enterpriseHistoryManifest] as const
