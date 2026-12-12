import { createApp, createSSRApp, reactive, type App } from "vue"
import { migrateToLiveVueApp } from "./app.js"
import type { ComponentMap, LiveVueApp, LiveVueOptions, LiveHook, Hook } from "./types.js"
import { liveInjectKey, hooksById } from "./use.js"
import { getProps, getElementId } from "./attrs.js"
import { decodeCompactPatch } from "./compactPatch.js"
import { applyPatch } from "./jsonPatch.js"
import { registerInjector, unregisterInjector, syncSlots } from "./inject.js"

const shouldHydrate = (el: HTMLElement): boolean =>
  el.getAttribute("data-ssr") === "true" && el.hasChildNodes()

const destroyedHooks = new WeakSet<object>()
const lastAppliedDiffs = new WeakMap<
  object,
  { propsDiff: string | null; streamsDiff: string | null; slots: string | null }
>()

export const getVueHook = ({ resolve, setup }: LiveVueApp): Hook => ({
  async mounted() {
    destroyedHooks.delete(this)
    const el = this.el as HTMLElement
    const componentName = el.getAttribute("data-name")

    // Initialise `this.vue` *synchronously*, before awaiting the
    // component import. `updated()`, `reconnected()`, and
    // `destroyed()` all dereference `this.vue` — if a LiveView
    // patch fires while we're awaiting `resolve(...)` (which can
    // return a real Promise when the consumer uses lazy globs
    // like `import.meta.glob(..., { eager: false })`), those
    // handlers would otherwise throw against an undefined
    // `this.vue`. `app: null` is filled in once the Vue app is
    // actually constructed below.
    const rawPropsDiff = el.getAttribute("data-props-diff")
    const rawStreamsDiff = el.getAttribute("data-streams-diff")
    const rawSlots = el.getAttribute("data-slots")
    lastAppliedDiffs.set(this, { propsDiff: rawPropsDiff, streamsDiff: rawStreamsDiff, slots: rawSlots })

    const props = reactive(getProps(el, this.liveSocket))
    applyPatch(props, decodeCompactPatch(rawStreamsDiff))
    this.vue = { props, slots: reactive({}), app: null }

    const elementId = getElementId(el)
    if (elementId) hooksById.set(elementId, this as LiveHook)
    syncSlots(elementId)

    const component = componentName ? await resolve(componentName) : null
    if (destroyedHooks.has(this)) return

    const targetId = el.getAttribute("data-inject")
    if (targetId && elementId && component) {
      const slotName = el.getAttribute("data-inject-slot") || "default"
      registerInjector(elementId, targetId, slotName, component)
      return
    }

    if (!component) return
    const makeApp = shouldHydrate(el) ? createSSRApp : createApp

    const app = setup({
      createApp: makeApp,
      component,
      props,
      slots: this.vue.slots,
      plugin: {
        install: (app: App) => {
          app.provide(liveInjectKey, this as LiveHook)
          app.config.globalProperties.$live = this as LiveHook
        },
      },
      el: this.el,
      ssr: false,
    })

    if (!app) throw new Error("Setup function did not return a Vue app!")

    this.vue.app = app
  },
  updated() {
    const cache = lastAppliedDiffs.get(this) ?? { propsDiff: null, streamsDiff: null, slots: null }
    if (this.el.getAttribute("data-use-diff") === "true") {
      const rawPropsDiff = this.el.getAttribute("data-props-diff")
      if (rawPropsDiff !== cache.propsDiff) {
        cache.propsDiff = rawPropsDiff
        applyPatch(this.vue.props, decodeCompactPatch(rawPropsDiff))
      }
    } else {
      Object.assign(this.vue.props, getProps(this.el, this.liveSocket))
      cache.propsDiff = this.el.getAttribute("data-props-diff")
    }
    const rawStreamsDiff = this.el.getAttribute("data-streams-diff")
    if (rawStreamsDiff !== cache.streamsDiff) {
      cache.streamsDiff = rawStreamsDiff
      applyPatch(this.vue.props, decodeCompactPatch(rawStreamsDiff))
    }
    const rawSlots = this.el.getAttribute("data-slots")
    if (rawSlots !== cache.slots) {
      cache.slots = rawSlots
      syncSlots(getElementId(this.el as HTMLElement))
    }
    lastAppliedDiffs.set(this, cache)
  },
  reconnected() {
    const rawPropsDiff = this.el.getAttribute("data-props-diff")
    const rawStreamsDiff = this.el.getAttribute("data-streams-diff")
    const rawSlots = this.el.getAttribute("data-slots")
    lastAppliedDiffs.set(this, { propsDiff: rawPropsDiff, streamsDiff: rawStreamsDiff, slots: rawSlots })
    Object.assign(this.vue.props, getProps(this.el, this.liveSocket))
    applyPatch(this.vue.props, decodeCompactPatch(rawStreamsDiff))
    syncSlots(getElementId(this.el as HTMLElement))
  },
  destroyed() {
    destroyedHooks.add(this)
    lastAppliedDiffs.delete(this)
    const elementId = getElementId(this.el as HTMLElement)
    if (elementId) {
      unregisterInjector(elementId)
      hooksById.delete(elementId)
    }

    const instance = this.vue.app
    if (instance) {
      // LiveSocket.replaceMain keeps the outgoing element connected while destroying old views,
      // waiting for phx:page-loading-stop so components stay visible until page swap.
      // For in-place removals (e.g. conditional rendering or stream deletes), the element is
      // already detached and phx:page-loading-stop never fires, so unmount immediately.
      if (this.el.isConnected) {
        window.addEventListener("phx:page-loading-stop", () => instance.unmount(), { once: true })
      } else {
        instance.unmount()
      }
    }
  },
})

/**
 * Returns the hooks for the LiveVue app.
 * @param components - The components to use in the app.
 * @param options - The options for the LiveVue app.
 * @returns The hooks for the LiveVue app.
 */
type VueHooks = { VueHook: Hook }
type getHooksAppFn = (app: LiveVueApp) => VueHooks
type getHooksComponentsOptions = { initializeApp?: LiveVueOptions["setup"] }
type getHooksComponentsFn = (components: ComponentMap, options?: getHooksComponentsOptions) => VueHooks

export const getHooks: getHooksComponentsFn | getHooksAppFn = (
  componentsOrApp: ComponentMap | LiveVueApp,
  options?: getHooksComponentsOptions
) => {
  const app = migrateToLiveVueApp(componentsOrApp, options ?? {})
  return { VueHook: getVueHook(app) }
}
