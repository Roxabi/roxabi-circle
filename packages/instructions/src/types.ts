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

export type InstructionRefusalReason = 'revision-not-found' | 'head-conflict' | 'content-invalid'

export type InstructionRefusal<R extends InstructionRefusalReason> = {
  readonly ok: false
  readonly reason: R
}
