/** Codes of thrown Kit errors (ADR-0032 D3). */
export const INSTRUCTIONS_ERROR_CODES = [
  'DEFINITION_INVALID',
  'AUTOMATION_UNKNOWN',
  'INPUT_INVALID',
  'PROMPT_FAILED',
  'TRIAL_UNCONFIRMED',
] as const

export type InstructionsErrorCode = (typeof INSTRUCTIONS_ERROR_CODES)[number]

/**
 * Message is the code. No content, input, cause or SQL. Only `TRIAL_UNCONFIRMED` carries a
 * field, `trialId`: read that trial with `readInstructionTrial` to learn what was stored.
 */
export class InstructionsError extends Error {
  readonly code: InstructionsErrorCode
  /** Set on `TRIAL_UNCONFIRMED` only. */
  declare readonly trialId?: string

  constructor(code: Exclude<InstructionsErrorCode, 'TRIAL_UNCONFIRMED'>)
  constructor(code: 'TRIAL_UNCONFIRMED', trialId: string)
  constructor(code: InstructionsErrorCode, trialId?: string) {
    super(code)
    this.name = 'InstructionsError'
    this.code = code
    if (code === 'TRIAL_UNCONFIRMED') this.trialId = trialId
  }
}
