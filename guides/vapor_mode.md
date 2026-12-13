# Vue 3.6 Vapor Mode (Hybrid / Interop)

Vue 3.6 introduces **Vapor Mode**, a compilation strategy that compiles `<script setup vapor>` components into direct, fine-grained DOM operations instead of Virtual DOM (VDOM) diffing.

LiveVue's micro-island architecture pairs naturally with Vapor Mode: Phoenix LiveView already optimizes server diffs and wire patches, and Vapor Mode removes VNode allocation and diffing overhead inside heavy interactive islands (large tables, LiveStreams, dashboards, and forms).

LiveVue supports **Hybrid / Interop Vapor Mode** out of the box with zero breaking changes for Vue 3.4 / 3.5 users. You can opt individual components into `<script setup vapor>` incrementally while keeping full compatibility with VDOM components, UI libraries (PrimeVue, Vuetify, HeadlessUI, etc.), slots, `v-inject`, `Link`, and SSR.

> **Note on Pure Vapor (`live_vue/vapor`):** Hybrid Mode is the recommended path up to and through Vue `3.6.0`. A zero-VDOM Pure Vapor entry point (`live_vue/vapor`) is planned as a follow-up after Vue `3.6.0` stable finalizes its runtime APIs.

---

## Requirements

| Package | Minimum Version | Notes |
|---|---|---|
| `vue` | `>= 3.6.0-rc.15` (recommended: `3.6.0+`) | LiveVue remains backward-compatible with `vue ^3.4.0` when Vapor Mode is not used. |
| `@vitejs/plugin-vue` | `>= 6.0.11` (tested with `6.1.1`) | Required to compile `<script setup vapor>` for both client and SSR builds. |

---

## Setup (`withVaporInterop`)

In a standard LiveVue app, `assets/vue/index.js` is shared between the browser entrypoint (`assets/js/app.js`) and the SSR entrypoint (`assets/js/server.js`).

> **Important (SSR compatibility):** Do **not** put `import { vaporInteropPlugin } from "vue"` in your shared `assets/vue/index.js`. Vue's Node/SSR entry (`vue/index.mjs`) does not export `vaporInteropPlugin`, so a named import in a shared module will throw a `SyntaxError` in `LiveVue.SSR.ViteJS` dev mode.

Instead, keep `assets/vue/index.js` unchanged and enable Vapor interop in your **client-only** `assets/js/app.js` using `withVaporInterop`:

```js
// assets/js/app.js (client-only)
import "phoenix_html"
import { Socket } from "phoenix"
import { LiveSocket } from "phoenix_live_view"
import { vaporInteropPlugin } from "vue"
import { getHooks, withVaporInterop } from "live_vue"
import liveVueApp from "../vue"

const csrfToken = document.querySelector("meta[name='csrf-token']")?.getAttribute("content")

const liveSocket = new LiveSocket("/live", Socket, {
  params: { _csrf_token: csrfToken },
  hooks: getHooks(withVaporInterop(liveVueApp, vaporInteropPlugin)),
})

liveSocket.connect()
```

Your `assets/js/server.js` needs **no changes** — `@vitejs/plugin-vue` automatically compiles `<script setup vapor>` components into standard `vue/server-renderer` output during SSR builds (`QuickBEAM`, `NodeJS`, and `ViteJS`):

```js
// assets/js/server.js (unchanged)
import { getRender } from "live_vue/server"
import liveVueApp from "../vue"

export const render = getRender(liveVueApp)
```

### How `withVaporInterop` Works

- Installs `vaporInteropPlugin` on the Vue app **before** `app.mount(el)` by wrapping `context.plugin`, so it works seamlessly with both LiveVue's default `setup` and custom `setup` functions (Pinia, PrimeVue, i18n, etc.).
- Automatically skips installation when `context.ssr === true` or when `vaporInteropPlugin` is `null` / `undefined`.
- Keeps `live_vue` free of static Vue 3.6 imports so Vue 3.4 / 3.5 consumers never encounter bundler missing-export errors.

---

## Writing Vapor Components in LiveVue

Add the `vapor` attribute to `<script setup>`:

```vue
<script setup lang="ts" vapor>
import { useLiveVue, useLiveEvent, Link } from "live_vue"

interface Item {
  id: number
  name: string
  score: number
}

const props = defineProps<{
  items: Item[]
}>()

// Always use useLiveVue() instead of $live in Vapor templates
const live = useLiveVue()

useLiveEvent<{ message: string }>("notice", ({ message }) => {
  console.log("Server notice:", message)
})
</script>

<template>
  <div>
    <Link patch="/items?sort=score">Sort by Score</Link>

    <table>
      <tbody>
        <tr v-for="item in props.items" :key="item.id">
          <td>{{ item.id }}</td>
          <td>{{ item.name }}</td>
          <td>{{ item.score }}</td>
          <td>
            <button @click="live.pushEvent('boost', { id: item.id })">Boost</button>
          </td>
        </tr>
      </tbody>
    </table>

    <slot />
  </div>
</template>
```

### Supported LiveVue Features in Hybrid Vapor Mode

All core LiveVue features are verified in Hybrid Vapor Mode:

- Reactive `props` and `applyPatch` (`prop-diff`), including dynamic key additions and deletions
- `LiveStreams` (`stream`, `limit`, in-place updates, batch deletes, clear/reset)
- All composables: `useLiveVue()`, `useLiveEvent()`, `useLiveNavigation()`, `useLiveForm()` (including child Vapor `useField()` / `useArrayField()`), `useLiveUpload()`, `useEventReply()`, `useLiveConnection()`
- `<Link>` navigation component (`href`, `patch`, `navigate`, `replace`)
- Phoenix `data-slots` (default & named slots, including dynamic updates)
- `v-inject` across all boundaries (`VDOM layout ↔ Vapor page`, `Vapor layout ↔ VDOM page`, and `Vapor ↔ Vapor`) with child state preserved across parent updates
- SSR + client hydration (`v-ssr={true}` and `v-ssr={false}`)

---

## Important Caveats & Best Practices

### 1. Use `useLiveVue()` Instead of `$live` in Vapor Templates

In Vue 3.6 Vapor components, `app.config.globalProperties` is **not** exposed to template scope. Accessing `$live` directly inside a `<script setup vapor>` template throws `ReferenceError: $live is not defined`.

```vue
<!-- ❌ Avoid in <script setup vapor> -->
<template>
  <button @click="$live.pushEvent('inc', {})">Increment</button>
</template>

<!-- ✅ Use useLiveVue() instead (works on both client and SSR) -->
<script setup lang="ts" vapor>
import { useLiveVue } from "live_vue"
const live = useLiveVue()
</script>

<template>
  <button @click="live.pushEvent('inc', {})">Increment</button>
</template>
```

### 2. Keep VDOM ↔ Vapor Boundaries Outside High-Frequency `v-for` Loops

Hybrid interop bridges VDOM and Vapor components cleanly, but crossing the VDOM ↔ Vapor boundary has a small per-instance wrapper cost.

- **Good:** Make the entire list, table, or LiveStream container a single `<script setup vapor>` component (and keep child row components Vapor as well).
- **Avoid:** Rendering hundreds of `<script setup vapor>` child components inside a VDOM `v-for` loop (or hundreds of VDOM child components inside a Vapor `v-for` loop).

### 3. SSR Hydration Tips

- Client-only values such as `live.el?.id` differ between SSR (`mockLive`) and the browser DOM. Populate them inside `onMounted()` rather than rendering them during initial setup to avoid hydration mismatches.
- As in standard LiveVue, `LiveStreams` are delivered via `data-streams-diff` on the client rather than initial SSR props; set `v-ssr={false}` on islands dedicated to LiveStreams (or default array props safely).

---

## Benchmark: VDOM vs Hybrid Vapor (LiveVue `applyPatch`)

Measured in Chromium (Brave Beta, production Vite bundle, `vue@3.6.0-rc.19`, `@vitejs/plugin-vue@6.1.1`) on an identical 4-column table component updated via LiveVue's `applyPatch`:

| Scenario | VDOM (Median) | Hybrid Vapor (Median) | Speedup |
|---|---:|---:|---:|
| **500 rows** — Initial mount | 6.90 ms | 7.60 ms | ~0.91× |
| **500 rows** — 1-row `applyPatch` update | 1.70 ms | <0.10 ms *(0.04 ms mean)* | **~42×** |
| **500 rows** — 100-row in-place `applyPatch` | 1.90 ms | 1.00 ms | **1.90×** |
| **500 rows** — Batch 50 upserts + 50 deletes | 3.50 ms | 2.80 ms | **1.25×** |
| **500 rows** — Rolling 100× `[upsert, limit -500]` | 5.80 ms | 4.20 ms | **1.38×** |
| **2,000 rows** — Initial mount | 24.45 ms | 19.65 ms | **1.24×** |
| **2,000 rows** — 1-row `applyPatch` update | 6.90 ms | <0.10 ms *(0.02 ms mean)* | **~370×** |
| **2,000 rows** — 100-row in-place `applyPatch` | 5.35 ms | 0.40 ms | **13.4×** |
| **2,000 rows** — Batch 50 upserts + 50 deletes | 10.30 ms | 6.70 ms | **1.54×** |
| **2,000 rows** — Rolling 100× `[upsert, limit -2000]` | 11.85 ms | 7.65 ms | **1.55×** |

Because Vapor updates individual DOM bindings directly (`O(1)` per changed field) instead of diffing all `N` VNodes, targeted prop patches and LiveStream updates scale dramatically better on large lists.
