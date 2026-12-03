import { randomUUID } from 'node:crypto'
import type { ProviderUsage, ResetConsumeOutcome, ResetCredit } from './common.js'

export interface ResetConfirmation {
  ticket: string
  expiresAt: number
  creditExpiresAt?: number
}

/** Manual-only redemption. Tickets are single-use; uncertain submissions park the account. */
export class ResetRedemption {
  private tickets = new Map<string, { account: string; creditId: string; expiresAt: number }>()
  private busy = new Set<string>()
  private uncertain = new Set<string>()
  constructor(
    private readonly read: (account: string, signal: AbortSignal) => Promise<ProviderUsage>,
    private readonly consume: (account: string, creditId: string, requestId: string, signal: AbortSignal) => Promise<ResetConsumeOutcome>,
    private readonly invalidate: (account: string) => void,
  ) {}

  /** The first unexpired credit, earliest expiry first. */
  private available(usage: ProviderUsage): ResetCredit | undefined {
    if (usage.resetCreditsError) throw new Error('Reset credits could not be verified.')
    return usage.resetCredits?.filter(credit => credit.id && (credit.expiresAt === undefined || credit.expiresAt > Date.now()))
      .sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity))[0]
  }

  async prepare(account: string, signal: AbortSignal): Promise<ResetConfirmation> {
    if (this.busy.has(account) || this.uncertain.has(account)) throw new Error('Reset blocked: an operation is pending or its outcome is uncertain. Check Codex before retrying.')
    const credit = this.available(await this.read(account, signal))
    if (!credit?.id) throw new Error('No available reset credit.')
    for (const [key, value] of this.tickets) if (value.account === account || value.expiresAt <= Date.now()) this.tickets.delete(key)
    const ticket = randomUUID()
    const expiresAt = Date.now() + 60_000
    this.tickets.set(ticket, { account, creditId: credit.id, expiresAt })
    return { ticket, expiresAt, ...(credit.expiresAt === undefined ? {} : { creditExpiresAt: credit.expiresAt }) }
  }

  async redeem(account: string, ticket: string, signal: AbortSignal): Promise<ResetConsumeOutcome> {
    const pending = this.tickets.get(ticket)
    this.tickets.delete(ticket)
    if (!pending || pending.account !== account || pending.expiresAt <= Date.now()) throw new Error('Confirmation expired. Start again.')
    if (this.busy.has(account) || this.uncertain.has(account)) throw new Error('Reset blocked: operation pending or uncertain.')
    this.busy.add(account)
    try {
      const usage = await this.read(account, signal)
      if (usage.resetCreditsError) throw new Error('Reset credits could not be verified.')
      const stillAvailable = usage.resetCredits?.some(credit => credit.id === pending.creditId
        && (credit.expiresAt === undefined || credit.expiresAt > Date.now())) === true
      if (!stillAvailable) throw new Error('The selected reset is no longer available.')
      // Mark before submission: no blind retry after transport or response ambiguity.
      this.uncertain.add(account)
      let outcome: ResetConsumeOutcome
      try {
        outcome = await this.consume(account, pending.creditId, randomUUID(), signal)
      } catch {
        throw new Error('Reset outcome could not be confirmed. Do not retry or restart to bypass this block; verify credits and limits in Codex first.')
      }
      this.uncertain.delete(account)
      return outcome
    } finally {
      this.invalidate(account)
      this.busy.delete(account)
    }
  }
}
