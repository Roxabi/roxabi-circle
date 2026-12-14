import type { LoginAddressProofOptions } from '../login-addresses/plugin'

/** Internal Kit composition. No public option reaches it until the whole ADR-0031 lifecycle ships (go-silex/unkillable-kit#726). */
export type KitComposition = {
  /** Holder operations list, request and prove on the mount (ADR-0031 D4, D6, D8). */
  loginAddressProofs?: LoginAddressProofOptions
}
