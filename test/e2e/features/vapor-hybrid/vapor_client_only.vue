<script setup lang="ts" vapor>
import { ref } from "vue"

const props = defineProps<{
  label: string
  count: number
}>()

const clicks = ref(0)
</script>

<template>
  <section data-pw-client-only>
    <span data-pw-client-only-label>{{ props.label }} ({{ props.count }})</span>
    <button type="button" data-pw-client-only-btn @click="clicks++">Client clicks: {{ clicks }}</button>
  </section>
</template>
