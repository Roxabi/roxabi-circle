/** Internal Kit composition. No public option reaches it until the whole ADR-0031 lifecycle ships (go-silex/unkillable-kit#726). */
export type KitComposition = {
  /**
   * Resolve a verified secondary in the lookups of password sign-in and sign-up, magic-link
   * verification and password reset, and tag a reset to the verified primary as `recovery`
   * (ADR-0031 D7, D8). Requires `emailPort` and `emailConfig` (D9).
   */
  loginAddressResolution?: true
}
