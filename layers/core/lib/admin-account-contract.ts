export interface AdminAccountSummary {
  id: string
  name: string
  email: string
  banned: boolean
  accountManager: boolean
}

export type AdminAccountCommand =
  | { action: 'create'; name: string; email: string; password: string }
  | { action: 'disable' | 'restore'; id: string }
