<script setup lang="ts" vapor>
import { useField } from "live_vue"

const nameField = useField("name")
</script>

<template>
  <span data-pw-child-field-badge>Child field: {{ nameField.value.value || "(empty)" }}</span>
</template>
