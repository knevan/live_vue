import { test, expect } from "@playwright/test"
import { syncLV } from "../../utils.js"

test.describe("Vue 3.6 Vapor Hybrid Mode E2E", () => {
  test("SSR renders v-ssr={true} Vapor island and skips v-ssr={false} before client JS", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false })
    const page = await context.newPage()

    await page.goto("/vapor-hybrid")

    // SSR-enabled Vapor island has pre-rendered HTML and slots
    await expect(page.locator("[data-pw-title]")).toHaveText("Vapor Island")
    await expect(page.locator("[data-pw-count]")).toHaveText("Count: 1")
    await expect(page.locator("[data-pw-nested-tag]")).toHaveText("Tag: alpha")
    await expect(page.locator("[data-pw-default-slot]")).toContainText("Initial Default Slot")
    await expect(page.locator("[data-pw-badge-slot]")).toContainText("v1")

    // v-ssr={false} Vapor islands are empty before client JS mounts
    await expect(page.locator("#vapor-client-only-island [data-pw-client-only]")).toHaveCount(0)
    await expect(page.locator("#vapor-stream-island [data-pw-streams]")).toHaveCount(0)

    await context.close()
  })

  test("hydrates v-ssr={true} and mounts v-ssr={false} Vapor islands without hydration warnings or errors", async ({
    page,
  }) => {
    const warnings = []
    const pageErrors = []
    page.on("console", msg => {
      if (msg.type() === "warning" || msg.type() === "error") {
        warnings.push(`${msg.type()}: ${msg.text()}`)
      }
    })
    page.on("pageerror", err => pageErrors.push(err.message))

    await page.goto("/vapor-hybrid")
    await syncLV(page)

    // Both SSR-hydrated and client-only Vapor islands are interactive
    await page.locator("[data-pw-local-btn]").click()
    await expect(page.locator("[data-pw-local-btn]")).toHaveText("Local clicks: 1")

    await expect(page.locator("[data-pw-client-only-label]")).toHaveText("Client-Only Vapor (1)")
    await page.locator("[data-pw-client-only-btn]").click()
    await expect(page.locator("[data-pw-client-only-btn]")).toHaveText("Client clicks: 1")

    expect(pageErrors).toEqual([])
    const vueWarnings = warnings.filter(w => /\[Vue warn\]|Hydration|hydration mismatch/i.test(w))
    expect(vueWarnings).toEqual([])
  })

  test("applies reactive props and applyPatch diffs including dynamic key add and remove", async ({ page }) => {
    await page.goto("/vapor-hybrid")
    await syncLV(page)

    // Confirm prop-diff is active on the island
    await expect(page.locator("#vapor-main-island")).toHaveAttribute("data-use-diff", "true")
    await expect(page.locator("[data-pw-title]")).toHaveText("Vapor Island")
    await expect(page.locator("[data-pw-extra-keys]")).toHaveText("Keys: initial_key")

    // Scalar diff update (also propagates to v-ssr={false} island)
    await page.locator("[data-pw-btn-scalar]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-title]")).toHaveText("Vapor Patched")
    await expect(page.locator("[data-pw-count]")).toHaveText("Count: 99")
    await expect(page.locator("[data-pw-client-only-label]")).toHaveText("Client-Only Vapor (99)")

    // Nested diff update
    await page.locator("[data-pw-btn-nested]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-nested-tag]")).toHaveText("Tag: beta")

    // Dynamic key addition via applyPatch
    await page.locator("[data-pw-btn-add-key]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-extra-keys]")).toHaveText("Keys: dynamic_key,initial_key")
    await expect(page.locator("[data-pw-extra-json]")).toContainText('"dynamic_key":"dynamic_val"')

    // Dynamic key removal via applyPatch
    await page.locator("[data-pw-btn-remove-key]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-extra-keys]")).toHaveText("Keys: dynamic_key")
    await expect(page.locator("[data-pw-extra-json]")).not.toContainText("initial_key")
  })

  test("handles LiveStreams operations (append, update, positive/negative limit, batch delete, clear)", async ({
    page,
  }) => {
    await page.goto("/vapor-hybrid")
    await syncLV(page)

    await expect(page.locator("[data-pw-stream-count]")).toHaveText("Stream count: 3")
    await expect(page.locator("[data-pw-stream-item]")).toHaveText(["1:Item 1", "2:Item 2", "3:Item 3"])

    // Append item
    await page.locator("[data-pw-stream-append]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-stream-count]")).toHaveText("Stream count: 4")
    await expect(page.locator('[data-pw-stream-item="4"]')).toHaveText("4:Appended")

    // Update existing item in-place
    await page.locator("[data-pw-stream-update]").click()
    await syncLV(page)
    await expect(page.locator('[data-pw-stream-item="1"]')).toHaveText("1:Item 1 Edited")

    // Batch delete items 1 and 3
    await page.locator("[data-pw-stream-batch-delete]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-stream-item]")).toHaveText(["2:Item 2", "4:Appended"])

    // Prepend 2 items with positive limit 4 (keeps first 4)
    await page.locator("[data-pw-stream-prepend-limit]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-stream-count]")).toHaveText("Stream count: 4")
    await expect(page.locator("[data-pw-stream-item]")).toHaveText([
      "6:Top B",
      "5:Top A",
      "2:Item 2",
      "4:Appended",
    ])

    // Append 2 items with negative limit -4 (keeps last 4)
    await page.locator("[data-pw-stream-append-limit]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-stream-count]")).toHaveText("Stream count: 4")
    await expect(page.locator("[data-pw-stream-item]")).toHaveText([
      "2:Item 2",
      "4:Appended",
      "7:End X",
      "8:End Y",
    ])

    // Clear stream
    await page.locator("[data-pw-stream-clear]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-stream-count]")).toHaveText("Stream count: 0")
    await expect(page.locator("[data-pw-stream-item]")).toHaveCount(0)
  })

  test("supports useLiveForm + child Vapor useField, useLiveEvent, useLiveUpload, and Link", async ({ page }) => {
    await page.goto("/vapor-hybrid")
    await syncLV(page)

    // 1. useLiveEvent
    await page.locator("[data-pw-btn-notice]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-notice-list]")).toContainText("Hello from LiveEvent")

    // 2. Link patch & useLiveNavigation inside Vapor (preserves local state)
    await page.locator("[data-pw-local-btn]").click()
    await expect(page.locator("[data-pw-local-btn]")).toHaveText("Local clicks: 1")
    await page.locator("[data-pw-link-details]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-current-tab]")).toHaveText("Tab: details")
    await expect(page.locator("[data-pw-local-btn]")).toHaveText("Local clicks: 1")

    await page.locator("[data-pw-nav-patch]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-current-tab]")).toHaveText("Tab: nav-patched")
    await expect(page.locator("[data-pw-local-btn]")).toHaveText("Local clicks: 1")

    // 2b. v-on:boost (data-handlers + defineEmits), useEventReply, and useLiveConnection
    await page.locator("[data-pw-btn-emit-boost]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-count]")).toHaveText("Count: 11")

    await page.locator("[data-pw-btn-event-reply]").click()
    await expect(page.locator("[data-pw-event-reply-result]")).toHaveText("reply:vapor", { timeout: 3000 })
    await expect(page.locator("[data-pw-conn-status]")).toHaveText("connected")

    // 3. useLiveForm + child Vapor useField validation & submission
    await page.locator("[data-pw-form-name]").fill("A")
    await page.locator("[data-pw-form-name]").blur()
    await expect(page.locator("[data-pw-child-field-badge]")).toHaveText("Child field: A")
    await expect(page.locator("[data-pw-form-name-error]")).toContainText("must be at least 2 characters", {
      timeout: 3000,
    })

    await page.locator("[data-pw-form-name]").fill("Ada Lovelace")
    await page.locator("[data-pw-form-email]").fill("ada@example.com")
    await expect(page.locator("[data-pw-child-field-badge]")).toHaveText("Child field: Ada Lovelace")
    await expect(page.locator("[data-pw-form-valid]")).toHaveText("Form valid: true", { timeout: 3000 })

    await page.locator("[data-pw-form-submit]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-server-submitted]")).toContainText("Ada Lovelace", { timeout: 3000 })
    await expect(page.locator("[data-pw-form-name]")).toHaveValue("", { timeout: 3000 })

    // 4. useLiveUpload
    await page.locator("[data-pw-upload-add]").click()
    await expect(page.locator("[data-pw-upload-queued]")).toHaveText("Queued: 1", { timeout: 3000 })
    await page.locator("[data-pw-upload-submit]").click()
    await syncLV(page)
    await expect(page.locator("[data-pw-upload-done]")).toHaveText("Uploaded: vapor.txt", { timeout: 3000 })
  })

  test("renders and dynamically updates default and named Phoenix data-slots", async ({ page }) => {
    await page.goto("/vapor-hybrid")
    await syncLV(page)

    await expect(page.locator("[data-pw-default-slot]")).toContainText("Initial Default Slot")
    await expect(page.locator("[data-pw-badge-slot]")).toContainText("v1")

    await page.locator("[data-pw-btn-update-slots]").click()
    await syncLV(page)

    await expect(page.locator("[data-pw-default-slot]")).toContainText("Updated Default Slot")
    await expect(page.locator("[data-pw-badge-slot]")).toContainText("v2")
  })

  for (const scenario of [
    { mode: "vdom-vapor", layoutEngine: "vdom", pageEngine: "vapor", sidebarEngine: "vdom" },
    { mode: "vapor-vdom", layoutEngine: "vapor", pageEngine: "vdom", sidebarEngine: "vdom" },
    { mode: "vapor-vapor", layoutEngine: "vapor", pageEngine: "vapor", sidebarEngine: "vapor" },
  ]) {
    test(`v-inject cross-boundary (${scenario.mode}): SSR, hydration, hook isolation, and child state preservation`, async ({
      browser,
      page,
    }) => {
      // 1. SSR renders injected tree before JS
      const ssrContext = await browser.newContext({ javaScriptEnabled: false })
      const ssrPage = await ssrContext.newPage()
      await ssrPage.goto(`/vapor-hybrid/inject/${scenario.mode}`)
      await expect(ssrPage.locator(`[data-pw-layout="${scenario.layoutEngine}"]`)).toBeVisible()
      await expect(ssrPage.locator('[data-pw-injected-label="main"]')).toHaveText("Initial Page")
      await expect(ssrPage.locator('[data-pw-injected-label="sidebar"]')).toHaveText("Sidebar Panel")
      await ssrContext.close()

      // 2. Client hydration with console warning check
      const warnings = []
      const pageErrors = []
      page.on("console", msg => {
        if (msg.type() === "warning" || msg.type() === "error") {
          warnings.push(`${msg.type()}: ${msg.text()}`)
        }
      })
      page.on("pageerror", err => pageErrors.push(err.message))

      await page.goto(`/vapor-hybrid/inject/${scenario.mode}`)
      await syncLV(page)

      await expect(page.locator(`[data-pw-layout="${scenario.layoutEngine}"]`)).toBeVisible()
      await expect(page.locator('[data-pw-injected-role="main"]')).toHaveAttribute(
        "data-pw-engine",
        scenario.pageEngine
      )
      await expect(page.locator('[data-pw-injected-role="sidebar"]')).toHaveAttribute(
        "data-pw-engine",
        scenario.sidebarEngine
      )

      // Each injected component receives its own LiveVue hook via useLiveVue()
      await expect(page.locator('[data-pw-injected-hook-id="main"]')).toHaveText("vh-page")
      await expect(page.locator('[data-pw-injected-hook-id="sidebar"]')).toHaveText("vh-sidebar")

      // Scoped slot props propagate reactively from layout to both injected slots
      await expect(page.locator('[data-pw-injected-layout-count="main"]')).toHaveText("Layout: 0")
      await expect(page.locator('[data-pw-injected-layout-count="sidebar"]')).toHaveText("Layout: 0")
      await page.locator("[data-pw-layout-btn]").click()
      await expect(page.locator('[data-pw-injected-layout-count="main"]')).toHaveText("Layout: 1")
      await expect(page.locator('[data-pw-injected-layout-count="sidebar"]')).toHaveText("Layout: 1")

      // Increment child local counter inside injected main component
      await page.locator('[data-pw-injected-btn="main"]').click()
      await page.locator('[data-pw-injected-btn="main"]').click()
      await expect(page.locator('[data-pw-injected-btn="main"]')).toHaveText("Child clicks: 2")

      // Update parent layout prop -> child local state must be preserved!
      await page.locator("[data-pw-bump-parent]").click()
      await syncLV(page)
      await expect(page.locator("[data-pw-parent-version]")).toHaveText("Parent v2")
      await expect(page.locator('[data-pw-injected-btn="main"]')).toHaveText("Child clicks: 2")

      // Update injected page prop reactively -> child local state still preserved!
      await page.locator("[data-pw-update-page-label]").click()
      await syncLV(page)
      await expect(page.locator('[data-pw-injected-label="main"]')).toHaveText("Updated Page")
      await expect(page.locator('[data-pw-injected-btn="main"]')).toHaveText("Child clicks: 2")

      expect(pageErrors).toEqual([])
      const vueWarnings = warnings.filter(w => /\[Vue warn\]|Hydration|hydration mismatch/i.test(w))
      expect(vueWarnings).toEqual([])
    })
  }
})
