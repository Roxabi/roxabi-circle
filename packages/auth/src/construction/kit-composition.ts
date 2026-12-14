import type { LoginAddressProofOptions } from '../login-addresses/plugin'

/** Internal Kit composition. No public option reaches it until the whole ADR-0031 lifecycle ships (go-silex/unkillable-kit#726). */
export type KitComposition = {
  /** Holder operations list, request and prove on the mount (ADR-0031 D4, D6, D8). */
  loginAddressProofs?: LoginAddressProofOptions
  /**
   * Resolve an address held in the login address set in the lookups of password sign-in and
   * sign-up, magic-link verification and password reset, and tag a reset to the current verified
   * primary as `recovery` (ADR-0031 D7, D8). Requires `emailPort` and `emailConfig` (D9).
   */
  loginAddressResolution?: true
}
