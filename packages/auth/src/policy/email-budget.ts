import { hashApiKey } from '../keys'

/**
 * Bucket of an address's Better Auth e-mail budget: the address lower-cased as `findUserByEmail`
 * does, not trimmed, as a SHA-256 pseudonym. Fixed size, no address in clear, but guessable from
 * a list of addresses.
 */
export async function emailBudgetKey(address: string): Promise<string> {
  return `ba-auth-email:${await hashApiKey(address.toLowerCase())}`
}
