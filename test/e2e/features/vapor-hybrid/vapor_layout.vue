<script setup lang="ts" vapor>
import { ref } from "vue"

const props = defineProps<{
  mode: string
  parentVersion: number
}>()

const layoutClicks = ref(0)
</script>

<template>
  <div data-pw-layout="vapor">
    <div data-pw-layout-mode>Mode: {{ props.mode }}</div>
    <div data-pw-parent-version>Parent v{{ props.parentVersion }}</div>
    <button type="button" data-pw-layout-btn @click="layoutClicks++">Layout clicks: {{ layoutClicks }}</button>
    <aside data-pw-layout-sidebar><slot name="sidebar" :layout-count="layoutClicks" /></aside>
    <main data-pw-layout-main><slot :layout-count="layoutClicks" /></main>
  </div>
</template>
