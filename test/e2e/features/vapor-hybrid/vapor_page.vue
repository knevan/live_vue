<script setup lang="ts" vapor>
import { onMounted, ref } from "vue"
import { useLiveVue } from "live_vue"

const props = defineProps<{
  label: string
  role: string
  layoutCount?: number
}>()

const live = useLiveVue()
const childClicks = ref(0)
const hookId = ref("")

onMounted(() => {
  hookId.value = live.el?.id || ""
})
</script>

<template>
  <div :data-pw-injected-role="props.role" data-pw-engine="vapor">
    <span :data-pw-injected-label="props.role">{{ props.label }}</span>
    <span :data-pw-injected-layout-count="props.role">Layout: {{ props.layoutCount ?? 0 }}</span>
    <span :data-pw-injected-hook-id="props.role">{{ hookId }}</span>
    <button type="button" :data-pw-injected-btn="props.role" @click="childClicks++">
      Child clicks: {{ childClicks }}
    </button>
  </div>
</template>
