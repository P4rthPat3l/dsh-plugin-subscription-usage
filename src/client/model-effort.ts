/**
 * Reasoning-effort carry-over for DSH's model picker.
 *
 * A model switch in the composer seat or the `/model` popup submits only the
 * new provider/model, so the Host falls back to that model's own default
 * effort: a session running `max` is reset to `low` on every switch and the
 * level has to be picked again. Both entries share one submission,
 * `ctx.modelDirectories.directoryFor(sessionId).select(selection)`, so this
 * module wraps that method and keeps the session's effective level when the
 * new model advertises it.
 *
 * The picker belongs to `@deepseek-ai/dsh-client-ui-model-selection`, which
 * exposes no slot or service hook for the selection it submits; wrapping the
 * shared method is the smallest way to change it without forking that plugin.
 * If DSH starts carrying the effort itself, delete this module and its
 * install call in `index.ts`.
 */

/** A provider/model choice with the optional adapter-owned reasoning level. */
export interface ModelEffortSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

/** The catalog facts a carry decision needs about one model. */
interface ModelEffortModel {
  id: string
  reasoning?: {
    efforts: readonly { id: string }[]
    defaultEffort?: string
  }
}

/** The directory snapshot both picker entries render from. */
export interface ModelEffortState {
  current: ModelEffortSelection | null
  groups: readonly { id: string; models: readonly ModelEffortModel[] }[]
}

/** The directory face {@link installEffortCarry} wraps. */
interface SelectableModelDirectory {
  store: { getSnapshot(): ModelEffortState }
  select(selection: ModelEffortSelection): Promise<unknown>
}

/** The model-directory service face {@link installEffortCarry} wraps. */
interface SelectableModelDirectories {
  directoryFor(sessionId: string): SelectableModelDirectory
}

function modelOf(state: ModelEffortState, selection: ModelEffortSelection): ModelEffortModel | undefined {
  const group = state.groups.find(entry => entry.id === selection.provider)
  return group?.models.find(entry => entry.id === selection.model)
}

/**
 * Keep the session's effective reasoning effort when `selection` switches to
 * another model that advertises it.
 *
 * A picker-supplied level for the new model (the `/model` popup fills in its
 * default) is treated as no choice; an explicit level other than that default
 * is left alone, and a same-model selection is always the user's own edit.
 * @param state - the session directory snapshot before the switch.
 * @param selection - the provider/model/reasoning choice about to be submitted.
 */
export function carryEffort(state: ModelEffortState, selection: ModelEffortSelection): ModelEffortSelection {
  const current = state.current
  if (current === null) return selection
  if (current.provider === selection.provider && current.model === selection.model) return selection
  const reasoning = modelOf(state, selection)?.reasoning
  if (reasoning === undefined) return selection
  if (selection.reasoningEffort !== undefined && selection.reasoningEffort !== reasoning.defaultEffort) return selection
  const effort = current.reasoningEffort ?? modelOf(state, current)?.reasoning?.defaultEffort
  if (effort === undefined || !reasoning.efforts.some(level => level.id === effort)) return selection
  return { ...selection, reasoningEffort: effort }
}

/**
 * Replace the directory class's `select` with the carrying wrapper. Every
 * session's directory is an instance of the same class, so one patch covers
 * the two picker entries and their existing and future sessions.
 * @param directory - any directory from the wrapped service.
 * @returns the disposer that restores the original method.
 */
function wrapDirectoryClass(directory: SelectableModelDirectory): () => void {
  const prototype: unknown = Object.getPrototypeOf(directory)
  if (typeof prototype !== 'object' || prototype === null) return () => undefined
  const select: unknown = Reflect.get(prototype, 'select')
  if (typeof select !== 'function') return () => undefined
  const wrapped = function (this: SelectableModelDirectory, selection: ModelEffortSelection): Promise<unknown> {
    return select.call(this, carryEffort(this.store.getSnapshot(), selection))
  }
  Reflect.set(prototype, 'select', wrapped)
  return () => { Reflect.set(prototype, 'select', select) }
}

/**
 * Make the picker carry the session's effort across model switches.
 *
 * `directoryFor` is wrapped only until the first directory arrives: that
 * instance supplies the class whose `select` the picker calls on every
 * submission. Cordis runs the disposer when the service is replaced or the
 * plugin unloads.
 */
export function installEffortCarry(service: SelectableModelDirectories): () => void {
  const directoryFor = service.directoryFor
  let restore: (() => void) | undefined
  service.directoryFor = function (sessionId) {
    const directory = directoryFor.call(this, sessionId)
    restore ??= wrapDirectoryClass(directory)
    return directory
  }
  return () => {
    service.directoryFor = directoryFor
    restore?.()
  }
}
