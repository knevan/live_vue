<script setup lang="ts" vapor>
import { useLiveVue } from "live_vue"

interface StreamItem {
  id: number
  name: string
  __dom_id?: string
}

const props = defineProps<{
  items: StreamItem[]
}>()

const live = useLiveVue()
</script>

<template>
  <section data-pw-streams>
    <div data-pw-stream-count>Stream count: {{ props.items.length }}</div>
    <ul data-pw-stream-list>
      <li v-for="item in props.items" :key="item.id" :data-pw-stream-item="item.id">
        {{ item.id }}:{{ item.name }}
      </li>
    </ul>
    <button type="button" data-pw-stream-append @click="live.pushEvent('stream_append', { name: 'Appended' })">
      Append
    </button>
    <button
      type="button"
      data-pw-stream-update
      @click="live.pushEvent('stream_update_first', { name: 'Item 1 Edited' })"
    >
      Update First
    </button>
    <button type="button" data-pw-stream-prepend-limit @click="live.pushEvent('stream_prepend_limit', {})">
      Prepend Limit 4
    </button>
    <button type="button" data-pw-stream-append-limit @click="live.pushEvent('stream_append_limit', {})">
      Append Limit -4
    </button>
    <button type="button" data-pw-stream-batch-delete @click="live.pushEvent('stream_batch_delete', { ids: [1, 3] })">
      Batch Delete 1 & 3
    </button>
    <button type="button" data-pw-stream-clear @click="live.pushEvent('stream_clear', {})">Clear</button>
  </section>
</template>
