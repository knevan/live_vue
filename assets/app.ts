import { type App, type Component, type Plugin, h } from "vue"
import type {
  ComponentOrComponentModule,
  ComponentOrComponentPromise,
  SetupContext,
  LiveVueOptions,
  ComponentMap,
  LiveVueApp,
} from "./types.js"

/**
 * Initializes a Vue app with the given options and mounts it to the specified element.
 * It's a default implementation of the `setup` option, which can be overridden.
 * If you want to override it, simply provide your own implementation of the `setup` option.
 */
export const defaultSetup = ({ createApp, component, props, slots, plugin, el }: SetupContext) => {
  const app = createApp({ render: () => h(component, props, slots) })
  app.use(plugin)
  app.mount(el)
  return app
}

export const migrateToLiveVueApp = (
  components: ComponentMap,
  options: { initializeApp?: (context: SetupContext) => App } = {}
): LiveVueApp => {
  if ("resolve" in components && "setup" in components) {
    return components as LiveVueApp
  } else {
    console.warn("deprecation warning:\n\nInstead of passing components, use createLiveVue({resolve, setup})")
    return createLiveVue({
      resolve: (name: string) => {
        for (const [key, value] of Object.entries(components)) {
          if (key.endsWith(`${name}.vue`) || key.endsWith(`${name}/index.vue`)) {
            return value
          }
        }
      },
      setup: options.initializeApp,
    })
  }
}

const resolveComponent = async (component: ComponentOrComponentModule): Promise<Component> => {
  if (typeof component === "function") {
    // it's an async component, let's try to load it
    component = await (component as () => Promise<ComponentOrComponentPromise>)()
  } else if (component instanceof Promise) {
    component = await component
  }

  if (component && "default" in component) {
    // if there's a default export, use it
    component = component.default
  }

  return component
}

export const createLiveVue = ({ resolve, setup }: LiveVueOptions) => {
  return {
    setup: setup || defaultSetup,
    resolve: async (path: string): Promise<Component> => {
      let component = resolve(path)
      if (!component) throw new Error(`Component ${path} not found!`)
      return await resolveComponent(component)
    },
  }
}

/**
 * Wraps a `LiveVueApp` so Vue 3.6's `vaporInteropPlugin` is installed on client apps
 * before mounting, while keeping `live_vue` free of static Vue 3.6 imports (preserving
 * Vue 3.4/3.5 compatibility) and safely skipping SSR where `vue`'s Node entry does not
 * export `vaporInteropPlugin`.
 */
export const withVaporInterop = (liveVueApp: LiveVueApp, vaporInteropPlugin?: Plugin<any> | null): LiveVueApp => {
  if (!vaporInteropPlugin) return liveVueApp

  return {
    ...liveVueApp,
    setup: context => {
      if (context.ssr) return liveVueApp.setup(context)

      const wrappedPlugin: Plugin<[]> = {
        install(app: App) {
          app.use(vaporInteropPlugin)
          app.use(context.plugin)
        },
      }

      return liveVueApp.setup({ ...context, plugin: wrappedPlugin })
    },
  }
}
