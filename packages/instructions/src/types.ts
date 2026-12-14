/** One Organization and one Automation: every operation reads and writes only this scope. */
export type InstructionScope = {
  /** From the App's authorized server context, never from a request body. */
  readonly organizationId: string
  readonly automationKey: string
}

/** How a revision came to be: an edit, or a copy of a Product default version. */
export type InstructionRevisionOrigin =
  | { readonly origin: 'edit'; readonly defaultVersion: null }
  | { readonly origin: 'default-copy'; readonly defaultVersion: string }

/** Revision metadata, without content. */
export type InstructionRevisionSummary = InstructionRevisionOrigin & {
  /** Kit-minted, opaque, unique in the store. */
  readonly id: string
  /** 1 for the first revision of the scope, then one more per append. */
  readonly sequence: number
  /** The head it was appended against; `null` for the first. */
  readonly parentId: string | null
  /** The actor id the App supplied from its authenticated principal. */
  readonly actorId: string
  /** Epoch milliseconds on the server clock at planning. */
  readonly createdAt: number
}

/** A revision with its content. */
export type InstructionRevision = InstructionRevisionSummary & { readonly content: string }

export type InstructionRefusalReason =
  | 'revision-not-found'
  | 'head-conflict'
  | 'content-invalid'
  | 'trial-quota-exhausted'
  | 'trial-not-found'

export type InstructionRefusal<R extends InstructionRefusalReason> = {
  readonly ok: false
  readonly reason: R
}

/** Trials one Organization may reserve per UTC day, over all its Automations (ADR-0032 D5). */
export const INSTRUCTION_TRIALS_PER_DAY = 5

/** Why a charged trial failed. */
export type InstructionTrialFailure =
  | 'inference-failed'
  | 'budget-refused'
  | 'output-invalid'
  | 'validator-error'
  | 'ceiling-exceeded'

/** A stored trial: its charge and, once finished, its outcome. It never holds content. */
export type InstructionTrial = {
  readonly id: string
  readonly revisionId: string
  /** The actor id the App supplied from its authenticated principal. */
  readonly actorId: string
  /** `YYYY-MM-DD`: the UTC day of the reservation on the server clock, which it is charged to. */
  readonly day: string
  /** Epoch milliseconds on the server clock. */
  readonly reservedAt: number
  /** The definition's Profile and ceiling at reservation; every attempt used them. */
  readonly profile: string
  readonly ceiling: {
    readonly attempts: number
    readonly outputTokens: number
    readonly totalTokens: number
  }
} & (
  | {
      /** Charged, never evidence: the finish rolled back or never ran. Nothing completes it. */
      readonly outcome: 'unfinished'
      readonly failure: null
      readonly attempts: null
      readonly tokens: null
      readonly finishedAt: null
    }
  | {
      /** Success evidence for this Organization, Automation and revision. */
      readonly outcome: 'succeeded'
      readonly failure: null
      /** Attempts made. */
      readonly attempts: number
      /** Reported total tokens over every attempt. */
      readonly tokens: number
      readonly finishedAt: number
    }
  | {
      readonly outcome: 'failed'
      readonly failure: InstructionTrialFailure
      readonly attempts: number
      readonly tokens: number
      readonly finishedAt: number
    }
)
