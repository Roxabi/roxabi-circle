/** Codes of thrown Kit errors (ADR-0032 D3). Trials add their own codes. */
export const INSTRUCTIONS_ERROR_CODES = [
  'DEFINITION_INVALID',
  'AUTOMATION_UNKNOWN',
  'INPUT_INVALID',
] as const

export type InstructionsErrorCode = (typeof INSTRUCTIONS_ERROR_CODES)[number]

/** Message is the code. No content, input, cause or SQL. */
export class InstructionsError extends Error {
  readonly code: InstructionsErrorCode

  constructor(code: InstructionsErrorCode) {
    super(code)
    this.name = 'InstructionsError'
    this.code = code
  }
}
