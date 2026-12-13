<script setup lang="ts" vapor>
import { computed, onMounted, ref } from "vue"
import {
  useLiveVue,
  useLiveEvent,
  useLiveNavigation,
  useLiveForm,
  useLiveUpload,
  useEventReply,
  useLiveConnection,
  Link,
  type Form,
  type UploadConfig,
} from "live_vue"
import VaporFieldBadge from "./vapor_field_badge.vue"

interface VaporFormData {
  name: string
  email: string
}

const props = defineProps<{
  tab: string
  data: {
    title: string
    count: number
    meta: { tag: string }
    extra: Record<string, string>
  }
  form: Form<VaporFormData>
  upload: UploadConfig
  uploadedFiles: Array<{ name: string; size: number }>
}>()

const emit = defineEmits<{
  (e: "boost", payload: { delta: number }): void
}>()

const live = useLiveVue()
const nav = useLiveNavigation()
const { data: replyData, execute: runEchoReply } = useEventReply<{ echoed: string }, { text: string }>("echo_reply")
const { isConnected } = useLiveConnection()
const isHydrated = ref(false)
onMounted(() => {
  isHydrated.value = true
})
const localHydratedClicks = ref(0)
const notices = ref<string[]>([])

useLiveEvent<{ message: string }>("vapor_notice", payload => {
  notices.value.push(payload.message)
})

const extraKeys = computed(() => Object.keys(props.data.extra).sort())

// useLiveForm
const liveForm = useLiveForm(() => props.form, {
  changeEvent: "validate_form",
  submitEvent: "submit_form",
  debounceInMiliseconds: 50,
})
const nameField = liveForm.field("name")
const emailField = liveForm.field("email")

const submitForm = async () => {
  await liveForm.submit()
}

// useLiveUpload
const { entries, addFiles, submit: submitUpload } = useLiveUpload(() => props.upload, {
  changeEvent: "validate_upload",
  submitEvent: "save_upload",
})

const triggerUploadFromTest = () => {
  const file = new File(["vapor upload payload"], "vapor.txt", { type: "text/plain" })
  addFiles([file])
}

// LiveView event helpers
const pushUpdateScalar = () => live.pushEvent("update_scalar", { title: "Vapor Patched", count: 99 })
const pushUpdateNested = () => live.pushEvent("update_nested", { tag: "beta" })
const pushAddDynamicKey = () => live.pushEvent("add_dynamic_key", { key: "dynamic_key", value: "dynamic_val" })
const pushRemoveDynamicKey = () => live.pushEvent("remove_dynamic_key", { key: "initial_key" })
const pushNotice = () => live.pushEvent("trigger_notice", { message: "Hello from LiveEvent" })
const pushUpdateSlots = () =>
  live.pushEvent("update_slots", { default: "Updated Default Slot", badge: "v2" })
</script>

<template>
  <div data-pw-vapor-island>
    <h1 data-pw-title>{{ props.data.title }}</h1>
    <div data-pw-count>Count: {{ props.data.count }}</div>
    <div data-pw-nested-tag>Tag: {{ props.data.meta.tag }}</div>
    <div data-pw-extra-keys>Keys: {{ extraKeys.join(",") }}</div>
    <div data-pw-extra-json>{{ JSON.stringify(props.data.extra) }}</div>

    <!-- Hydration interactive state -->
    <button type="button" data-pw-local-btn @click="localHydratedClicks++">
      Local clicks: {{ localHydratedClicks }}
    </button>

    <!-- Props & diff controls -->
    <div>
      <button type="button" data-pw-btn-scalar @click="pushUpdateScalar">Update Scalar</button>
      <button type="button" data-pw-btn-nested @click="pushUpdateNested">Update Nested</button>
      <button type="button" data-pw-btn-add-key @click="pushAddDynamicKey">Add Key</button>
      <button type="button" data-pw-btn-remove-key @click="pushRemoveDynamicKey">Remove Key</button>
    </div>

    <!-- Navigation via VDOM Link & useLiveNavigation inside Vapor -->
    <nav>
      <span data-pw-current-tab>Tab: {{ props.tab }}</span>
      <Link patch="/vapor-hybrid/details" data-pw-link-details>Go Details</Link>
      <Link patch="/vapor-hybrid/overview" data-pw-link-overview>Go Overview</Link>
      <button type="button" data-pw-nav-patch @click="nav.patch('/vapor-hybrid/nav-patched')">Nav Patch</button>
    </nav>

    <!-- v-on:boost (data-handlers), useEventReply, and useLiveConnection -->
    <section data-pw-interop-extras>
      <button type="button" data-pw-btn-emit-boost @click="emit('boost', { delta: 10 })">Emit Boost +10</button>
      <button type="button" data-pw-btn-event-reply @click="runEchoReply({ text: 'vapor' })">Run Event Reply</button>
      <span data-pw-event-reply-result>{{ replyData?.echoed || "" }}</span>
      <span data-pw-conn-status>{{ isHydrated ? (isConnected ? "connected" : "disconnected") : "" }}</span>
    </section>

    <!-- Phoenix data-slots (default & named) -->
    <section data-pw-slots>
      <div data-pw-default-slot><slot /></div>
      <div data-pw-badge-slot><slot name="badge" /></div>
      <button type="button" data-pw-btn-update-slots @click="pushUpdateSlots">Update Slots</button>
    </section>

    <!-- useLiveEvent -->
    <section data-pw-events>
      <button type="button" data-pw-btn-notice @click="pushNotice">Trigger Notice</button>
      <div data-pw-notice-list>{{ notices.join(" | ") }}</div>
    </section>

    <!-- useLiveForm + child Vapor useField -->
    <section data-pw-form-section>
      <VaporFieldBadge />
      <div data-pw-form-valid>Form valid: {{ liveForm.isValid.value ? "true" : "false" }}</div>
      <input
        :value="nameField.inputAttrs.value.value"
        @input="nameField.inputAttrs.value.onInput"
        @blur="nameField.inputAttrs.value.onBlur"
        :name="nameField.inputAttrs.value.name"
        :id="nameField.inputAttrs.value.id"
        data-pw-form-name
      />
      <div v-if="nameField.errorMessage.value" data-pw-form-name-error>{{ nameField.errorMessage.value }}</div>
      <input
        :value="emailField.inputAttrs.value.value"
        @input="emailField.inputAttrs.value.onInput"
        @blur="emailField.inputAttrs.value.onBlur"
        :name="emailField.inputAttrs.value.name"
        :id="emailField.inputAttrs.value.id"
        data-pw-form-email
      />
      <div v-if="emailField.errorMessage.value" data-pw-form-email-error>{{ emailField.errorMessage.value }}</div>
      <button type="button" data-pw-form-submit @click="submitForm">Submit Form</button>
    </section>

    <!-- useLiveUpload -->
    <section data-pw-upload-section>
      <button type="button" data-pw-upload-add @click="triggerUploadFromTest">Add Vapor File</button>
      <button type="button" data-pw-upload-submit @click="submitUpload">Upload Vapor File</button>
      <div data-pw-upload-queued>Queued: {{ entries.length }}</div>
      <div data-pw-upload-done>Uploaded: {{ props.uploadedFiles.map(f => f.name).join(",") }}</div>
    </section>
  </div>
</template>
