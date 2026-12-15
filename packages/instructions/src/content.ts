/** Upper bound of instructions and Product default content, in UTF-8 bytes (ADR-0032 D2). */
export const INSTRUCTION_CONTENT_MAX_BYTES = 16_384

/** UTF-8 bytes of the code point starting at unit `i`; 0 for a lone surrogate. */
function codePointBytes(value: string, i: number): number {
  const unit = value.charCodeAt(i)
  if (unit < 0x80) return 1
  if (unit < 0x800) return 2
  if (unit < 0xd800 || unit > 0xdfff) return 3
  const next = value.charCodeAt(i + 1)
  return unit <= 0xdbff && next >= 0xdc00 && next <= 0xdfff ? 4 : 0
}

/** Non-empty, well-formed UTF-16 (so valid UTF-8) and at most the bound in UTF-8 bytes. */
export function isInstructionContent(value: unknown): value is string {
  // Every UTF-16 unit encodes to at least one byte.
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.length > INSTRUCTION_CONTENT_MAX_BYTES) return false
  let total = 0
  for (let i = 0; i < value.length; i++) {
    const bytes = codePointBytes(value, i)
    if (bytes === 0) return false
    if (bytes === 4) i++
    total += bytes
    if (total > INSTRUCTION_CONTENT_MAX_BYTES) return false
  }
  return true
}
