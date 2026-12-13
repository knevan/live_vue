// @vitest-environment node
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, it, expect, vi } from "vitest"
import vuePlugin from "@vitejs/plugin-vue"
import { defineComponent, h } from "vue"
import { createLiveVue, withVaporInterop } from "./app.js"
import { getRender } from "./server.js"
import { hooksById } from "./use.js"
import { syncSlots } from "./inject.js"

const assetsDir = path.dirname(fileURLToPath(import.meta.url))

const VUE_36_ONLY_EXPORTS = [
  "vaporInteropPlugin",
  "createVaporApp",
  "createVaporSSRApp",
  "defineVaporComponent",
  "defineVaporAsyncComponent",
  "defineVaporCustomElement",
  "defineVaporSSRCustomElement",
  "isVaporComponent",
  "isVaporInteropEnabled",
  "setVaporInteropEnabled",
]

function listProductionAssetFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...listProductionAssetFiles(fullPath))
    } else if (/\.(ts|js|mjs)$/.test(entry.name) && !/\.(test|spec|bench)\.(ts|js|mjs)$/.test(entry.name)) {
      results.push(fullPath)
    }
  }
  return results
}

describe("Vue 3.6 Vapor toolchain & backward compatibility", () => {
  it("does not statically import Vue 3.6-only APIs in production entrypoints", () => {
    const files = listProductionAssetFiles(assetsDir)
    expect(files.length).toBeGreaterThan(0)

    const violations: string[] = []
    const vueImportRegex = /import\s+[\s\S]*?\s+from\s+["']vue(?:\/[^"']*)?["']/g

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8")
      const imports = content.match(vueImportRegex) ?? []
      for (const stmt of imports) {
        for (const sym of VUE_36_ONLY_EXPORTS) {
          if (new RegExp(`\\b${sym}\\b`).test(stmt)) {
            violations.push(`${path.relative(assetsDir, file)} imports ${sym}`)
          }
        }
      }
    }

    expect(violations).toEqual([])
  })

  it("compiles <script setup vapor> SFCs for client and SSR via @vitejs/plugin-vue", async () => {
    const plugin = vuePlugin()
    const configResolved =
      typeof plugin.configResolved === "function" ? plugin.configResolved : plugin.configResolved?.handler
    expect(configResolved).toBeTypeOf("function")

    const resolvedConfig = {
      root: process.cwd(),
      command: "build",
      isProduction: true,
      define: {},
      build: { sourcemap: false },
      logger: { warn: () => {}, error: () => {}, info: () => {} },
    }
    configResolved?.call({} as any, resolvedConfig as any)

    const transformFn = typeof plugin.transform === "function" ? plugin.transform : plugin.transform?.handler
    const loadFn = typeof plugin.load === "function" ? plugin.load : plugin.load?.handler
    expect(transformFn).toBeTypeOf("function")
    expect(loadFn).toBeTypeOf("function")

    const ctx = {
      environment: { config: resolvedConfig },
      error(err: unknown) {
        throw err
      },
    }

    // 1. Plain JS <script setup vapor> compiles inline for both client (Vapor) and SSR (vue/server-renderer)
    const jsSource = `<script setup vapor>
const props = defineProps({ count: Number })
</script>
<template><div>{{ props.count }}</div></template>`

    const clientResult = await transformFn?.call(ctx as any, jsSource, "VaporSmoke.vue", { ssr: false })
    const clientCode = typeof clientResult === "string" ? clientResult : clientResult?.code
    expect(clientCode).toBeTruthy()
    expect(clientCode).toContain("__vapor: true")
    expect(clientCode).toContain("_template(")

    const ssrResult = await transformFn?.call(ctx as any, jsSource, "VaporSmoke.vue", { ssr: true })
    const ssrCode = typeof ssrResult === "string" ? ssrResult : ssrResult?.code
    expect(ssrCode).toBeTruthy()
    expect(ssrCode).toContain("__vapor: true")
    expect(ssrCode).toContain("__ssrInlineRender: true")
    expect(ssrCode).toContain("vue/server-renderer")

    // 2. TypeScript <script setup lang="ts" vapor> emits a vapor=true virtual module and loads compiled Vapor code
    const tsSource = `<script setup lang="ts" vapor>
const props = defineProps<{ count: number }>()
</script>
<template><div>{{ props.count }}</div></template>`

    const tsResult = await transformFn?.call(ctx as any, tsSource, "VaporTsSmoke.vue", { ssr: false })
    const tsWrapperCode = typeof tsResult === "string" ? tsResult : tsResult?.code
    expect(tsWrapperCode).toContain("vapor=true&lang.ts")

    const virtualMatch = tsWrapperCode?.match(/"(VaporTsSmoke\.vue\?[^"]+)"/)
    expect(virtualMatch?.[1]).toBeTruthy()
    const tsLoaded = await loadFn?.call(ctx as any, virtualMatch![1], { ssr: false })
    const tsCompiledCode = typeof tsLoaded === "string" ? tsLoaded : tsLoaded?.code
    expect(tsCompiledCode).toMatch(/__vapor:\s*true|defineVaporComponent/)
    expect(tsCompiledCode).toContain("_template(")
  })
})

describe("withVaporInterop & Hybrid interop invariants", () => {
  it("installs vaporInteropPlugin before LiveVue plugin and mount on client", () => {
    const order: string[] = []
    const fakeVaporPlugin = {
      install() {
        order.push("vaporInterop")
      },
    }
    const livePlugin = {
      install() {
        order.push("liveVuePlugin")
      },
    }
    const mockApp = {
      use(plugin: any) {
        if (typeof plugin === "function") plugin(mockApp)
        else plugin.install(mockApp)
        return mockApp
      },
      mount() {
        order.push("mount")
      },
    }

    const baseApp = createLiveVue({
      resolve: () => defineComponent({ render: () => h("div") }),
      setup: ({ createApp, component, props, slots, plugin, el }) => {
        const app = createApp({ render: () => h(component, props, slots) })
        app.use(plugin)
        app.mount(el)
        return app
      },
    })

    const wrapped = withVaporInterop(baseApp, fakeVaporPlugin)
    wrapped.setup({
      createApp: (() => mockApp) as any,
      component: {},
      props: {},
      slots: {},
      plugin: livePlugin,
      el: {} as Element,
      ssr: false,
    })

    expect(order).toEqual(["vaporInterop", "liveVuePlugin", "mount"])
  })

  it("skips vaporInteropPlugin during SSR (ssr: true) and renders cleanly via getRender", async () => {
    const vaporInstall = vi.fn()
    const fakeVaporPlugin = { install: vaporInstall }
    const TestComponent = defineComponent({
      props: { count: Number },
      setup(props) {
        return () => h("div", { class: "ssr-vapor" }, String(props.count))
      },
    })

    const app = withVaporInterop(
      createLiveVue({
        resolve: () => TestComponent,
      }),
      fakeVaporPlugin
    )

    const render = getRender(app)
    const html = await render("TestComponent", { count: 42 }, {})

    expect(vaporInstall).not.toHaveBeenCalled()
    expect(html).toContain('<div class="ssr-vapor">42</div>')
  })

  it("returns the original LiveVueApp unchanged when vaporInteropPlugin is nullish", () => {
    const baseApp = createLiveVue({ resolve: () => ({}) })
    expect(withVaporInterop(baseApp, undefined)).toBe(baseApp)
    expect(withVaporInterop(baseApp, null)).toBe(baseApp)
  })

  it("syncSlots never invokes slot functions to check existence", () => {
    const existingSlot = vi.fn(() => h("span", "existing"))
    const mockEl = {
      getAttribute: (name: string) =>
        name === "data-slots" ? JSON.stringify({ default: Buffer.from("<p>hi</p>").toString("base64") }) : null,
    }
    const slotsObj: Record<string, () => unknown> = { stale: existingSlot }

    hooksById.set("slot-invariant-test", {
      el: mockEl,
      vue: { props: {}, slots: slotsObj, app: null },
    } as any)

    try {
      syncSlots("slot-invariant-test")
      expect(existingSlot).not.toHaveBeenCalled()
      expect("stale" in slotsObj).toBe(false)
      expect("default" in slotsObj).toBe(true)
    } finally {
      hooksById.delete("slot-invariant-test")
    }
  })
})
