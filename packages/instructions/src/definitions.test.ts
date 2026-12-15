import { describe, expect, it } from 'vitest'
import { defineInstructionAutomations, type InstructionAutomationDefinition } from './definitions'
import { InstructionsError } from './errors'

function definition(): InstructionAutomationDefinition {
  return {
    key: 'example.summary',
    inference: { profile: 'trial', attempts: 2, outputTokens: 64, totalTokens: 256 },
    default: { version: 'v1', content: 'marker-default' },
  }
}

describe('automation definitions', () => {
  it('copies and deeply freezes definitions independently of the input', () => {
    const item = {
      key: 'example.summary',
      inference: { profile: 'trial', attempts: 2, outputTokens: 64, totalTokens: 256 },
      default: { version: 'v1', content: 'marker-default' },
    }
    const input = [item]
    const set = defineInstructionAutomations(input)
    expect(Object.isFrozen(set)).toBe(true)
    expect(Object.isFrozen(set.automations)).toBe(true)
    expect(Object.isFrozen(set.automations[0])).toBe(true)
    expect(Object.isFrozen(set.automations[0]?.inference)).toBe(true)
    expect(Object.isFrozen(set.automations[0]?.default)).toBe(true)
    const original = structuredClone(set.automations)
    item.key = 'changed'
    item.inference.attempts = 9
    item.default.content = 'marker-changed'
    input.push({ ...item })
    expect(set.automations).toEqual(original)
  })

  const valid = definition()
  const invalid: [string, unknown][] = [
    ['uppercase key', [{ ...valid, key: 'Example' }]],
    ['digit key', [{ ...valid, key: '1example' }]],
    ['long key', [{ ...valid, key: 'a'.repeat(65) }]],
    ['duplicate', [valid, valid]],
    ...['a/b', ''].map((profile): [string, unknown] => [
      `profile ${profile}`,
      [{ ...valid, inference: { ...valid.inference, profile } }],
    ]),
    ...(['attempts', 'outputTokens', 'totalTokens'] as const).flatMap((field) =>
      [0, -1, 1.5].map((value): [string, unknown] => [
        `${field} ${value}`,
        [{ ...valid, inference: { ...valid.inference, [field]: value } }],
      ]),
    ),
    ...['', 'a/b', 'a'.repeat(65)].map((version): [string, unknown] => [
      `version ${version}`,
      [{ ...valid, default: { ...valid.default, version } }],
    ]),
    ...['', 'x'.repeat(16385), '\ud800'].map((content): [string, unknown] => [
      'invalid default content',
      [{ ...valid, default: { ...valid.default, content } }],
    ]),
    ['unknown field', [{ ...valid, extra: 'marker-secret' }]],
  ]
  it.each(invalid)('rejects %s without exposing input', (_, input) => {
    try {
      defineInstructionAutomations(input as InstructionAutomationDefinition[])
      throw new Error('expected rejection')
    } catch (error) {
      expect(error).toBeInstanceOf(InstructionsError)
      expect(error).toMatchObject({ code: 'DEFINITION_INVALID', message: 'DEFINITION_INVALID' })
      expect((error as Error).cause).toBeUndefined()
      expect(JSON.stringify(error)).not.toContain('marker-')
    }
  })
})
