/**
 * Host half of the Session center bundle.
 *
 * Owns one job: periodically archive Sessions that the user has not touched
 * for `maxIdleDays`. The panel itself is entirely Client-side and calls the
 * existing Workspace remotes, so nothing here serves UI state.
 *
 * The sweep is deliberately conservative. It never touches a Session that is
 * live in this process (which covers a running turn, a pending interaction, an
 * open conversation, and any Session the Client still holds), never touches a
 * subagent Session, never touches a favorite (a DSH pin, because archiving
 * clears a pin), and never touches a Session whose idle time it cannot measure.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** Defaults mirror `cordis.patch.yml`; every field is re-validated here. */
const DEFAULTS = {
  autoArchive: true,
  maxIdleDays: 3,
  sweepIntervalMinutes: 30,
  initialDelaySeconds: 60,
  skipPinned: true,
}

/**
 * Read the row's config into a complete, validated shape.
 * A malformed value falls back to its default instead of rejecting activation,
 * so a typo cannot stop the panel from loading.
 * @param raw - the Loader row's `config` mapping.
 * @returns every field populated with a usable value.
 */
function normalizeConfig(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const number = (value, fallback, minimum) => (
    typeof value === 'number' && Number.isFinite(value) && value >= minimum ? value : fallback
  )
  return {
    autoArchive: input.autoArchive !== false,
    maxIdleDays: number(input.maxIdleDays, DEFAULTS.maxIdleDays, 1 / 24),
    sweepIntervalMinutes: number(input.sweepIntervalMinutes, DEFAULTS.sweepIntervalMinutes, 1),
    initialDelaySeconds: number(input.initialDelaySeconds, DEFAULTS.initialDelaySeconds, 0),
    skipPinned: input.skipPinned !== false,
  }
}

/**
 * Read the list-metadata projection for a Session that is not live.
 *
 * The persisted projection cache serves this by header alone with no I/O; a
 * cold Session with no cache row returns `undefined`, and the caller then skips
 * it rather than guessing an idle time.
 * @param cache - the projection cache service, when the profile mounts it.
 * @param projections - the projection registry, for the summary key set.
 * @param header - the Session header read from the query backend.
 * @returns the list metadata, or `undefined` when no cached value exists.
 */
function readListMetadata(cache, projections, header) {
  if (cache === undefined || projections === undefined) return undefined
  try {
    const keys = projections.summaryKeys()
    if (keys === undefined || keys.size === 0) return undefined
    const block = cache.cachedSnapshot(header, keys)
    const values = block === undefined ? undefined : block.values
    return values === undefined ? undefined : values.sessionListMetadata
  } catch {
    return undefined
  }
}

/**
 * One sweep: archive every eligible idle Session and report what it did.
 * @param ctx - the Host context owning this plugin.
 * @param config - normalized config.
 * @returns a short outcome summary for logging.
 */
async function sweep(ctx, config) {
  const query = ctx.get('sessionQuery')
  if (query === undefined) {
    return { skipped: 'no-session-query', archived: 0 }
  }
  const registry = ctx.workspaceRegistry
  const archivedBefore = new Set(registry.archivedSessionIds ?? [])
  const pinned = new Set(registry.pinnedSessionIds ?? [])
  const records = await query.listSessions()
  const cutoff = Date.now() - config.maxIdleDays * DAY_MS

  let archived = 0
  let held = 0
  for (const record of records) {
    const header = record.header
    const sessionId = header.id

    // A live Session is in use in this process: a running turn, a pending
    // interaction, an open conversation, or a retained Client scope.
    if (record.live === true) continue
    // Ungrouped Sessions have no recorded working directory; leave them alone.
    if (header.cwd === undefined) continue
    // A subagent's transcript is not a conversation the user returns to.
    if (header.origin === 'subagent') continue
    if (archivedBefore.has(sessionId)) continue
    if (config.skipPinned && pinned.has(sessionId)) continue

    const metadata = readListMetadata(
      ctx.get('sessionProjectionCache'),
      ctx.get('sessionProjections'),
      header,
    )
    // No cached metadata means no measured idle time: skip rather than guess.
    if (metadata === undefined) continue
    // A Session that never received a prompt carries nothing to preserve.
    if (metadata.blank === true) continue

    const lastActive = Math.max(
      typeof header.createdAt === 'number' ? header.createdAt : 0,
      typeof metadata.lastPromptAt === 'number' ? metadata.lastPromptAt : 0,
    )
    if (lastActive === 0 || lastActive > cutoff) continue

    try {
      await registry.archiveSession(sessionId)
      archived += 1
    } catch (error) {
      // `workspace/session-active` and friends: another owner still reports
      // work for this Session. Leave it visible and try again next sweep.
      held += 1
      ctx.logger?.info?.(
        `session-center: left "${sessionId}" visible: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  return { archived, held }
}

/** The sweep needs the Workspace registry; everything else is optional. */
export const inject = ['workspaceRegistry']

/**
 * Register the sweep.
 * @param ctx - Host plugin context.
 * @param rawConfig - the Loader row's config mapping.
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  if (!config.autoArchive) return

  let running = false
  let disposed = false

  const run = async () => {
    if (running || disposed) return
    running = true
    try {
      const outcome = await sweep(ctx, config)
      if (outcome.archived > 0 || outcome.held > 0) {
        ctx.logger?.info?.(
          `session-center: idle sweep archived ${String(outcome.archived)} session(s)`
          + (outcome.held > 0 ? `, left ${String(outcome.held)} with running work` : ''),
        )
      }
    } catch (error) {
      ctx.logger?.warn?.(
        `session-center: idle sweep failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      running = false
    }
  }

  ctx.effect(() => {
    // Let the Host finish opening Sessions and writing projection checkpoints
    // before the first pass, so a just-closed Session is measured accurately.
    const first = setTimeout(() => { void run() }, config.initialDelaySeconds * 1000)
    const every = setInterval(() => { void run() }, config.sweepIntervalMinutes * 60 * 1000)
    first.unref?.()
    every.unref?.()
    return () => {
      disposed = true
      clearTimeout(first)
      clearInterval(every)
    }
  }, 'session-center: idle archive sweep')
}
