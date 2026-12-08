// @vitest-environment node

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import liveVuePlugin from "./vitePlugin"

const loadSsrManifestModule = (root, opts = {}) => {
  const plugin = liveVuePlugin(opts)
  plugin.configResolved?.({ root })
  const id = plugin.resolveId?.("live_vue/ssrManifest")
  return plugin.load?.(id)
}

describe("liveVuePlugin ssr manifest module", () => {
  it("embeds the SSR manifest as a virtual module", () => {
    const projectRoot = mkdtempSync(path.join(tmpdir(), "live-vue-"))
    const root = path.join(projectRoot, "assets")
    mkdirSync(root)
    try {
      const manifestPath = path.join(root, "../priv/static/.vite/ssr-manifest.json")
      mkdirSync(path.dirname(manifestPath), { recursive: true })
      writeFileSync(manifestPath, JSON.stringify({ "App.vue": ["/assets/app.js"] }))

      expect(loadSsrManifestModule(root)).toBe(`export default {"App.vue":["/assets/app.js"]}`)
    } finally {
      rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  it("returns an empty manifest when the file is missing", () => {
    const projectRoot = mkdtempSync(path.join(tmpdir(), "live-vue-"))
    const root = path.join(projectRoot, "assets")
    mkdirSync(root)
    try {
      expect(loadSsrManifestModule(root)).toBe("export default {}")
    } finally {
      rmSync(projectRoot, { recursive: true, force: true })
    }
  })
})

describe("liveVuePlugin phoenix_wtransport resolution", () => {
  it("resolves phoenix_wtransport from Mix deps directory when not in node_modules", async () => {
    const projectRoot = mkdtempSync(path.join(tmpdir(), "live-vue-wt-"))
    const assetsRoot = path.join(projectRoot, "assets")
    const wtEntry = path.join(projectRoot, "deps/phoenix_wtransport/assets/js/phoenix_wtransport.js")
    mkdirSync(assetsRoot, { recursive: true })
    mkdirSync(path.dirname(wtEntry), { recursive: true })
    writeFileSync(wtEntry, "export default class WebTransportTransport {}")

    try {
      const plugin = liveVuePlugin()
      plugin.configResolved?.({ root: assetsRoot, build: { ssr: false } })
      const resolved = await plugin.resolveId?.("phoenix_wtransport")
      expect(resolved).toBe(wtEntry)
    } finally {
      rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  it("prefers node_modules/alias resolution via this.resolve when available", async () => {
    const plugin = liveVuePlugin()
    plugin.configResolved?.({ root: process.cwd(), build: { ssr: false } })
    const customTarget = "/custom/node_modules/phoenix_wtransport/index.js"
    const ctx = {
      resolve: async () => ({ id: customTarget }),
    }
    const resolved = await plugin.resolveId?.call(ctx, "phoenix_wtransport", "/app/assets/js/app.js", {})
    expect(resolved).toEqual({ id: customTarget })
  })
})
