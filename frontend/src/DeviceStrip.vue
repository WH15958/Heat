<script setup lang="ts">
import type { StatusCount } from './utils/deviceStatus'

const selected = defineModel<string>({ required: true })
defineProps<{
  items: { key: string; name: string; count: number; connectedCount: number; connectionLabel: string; attention: StatusCount[] }[]
  stale?: boolean
}>()
</script>

<template>
  <nav v-if="items.length" class="device-selector">
    <button v-for="item in items" :key="item.key" type="button" class="device-choice" :data-kind="item.key"
      :aria-pressed="selected === item.key" @click="selected = item.key">
      <span class="choice-header">
        <span class="device-icon" aria-hidden="true"></span>
        <span class="choice-text">
          <strong>{{ item.name }}</strong>
          <span class="choice-meta" :class="{ online: !stale && item.connectedCount > 0 && item.connectedCount === item.count && item.attention.every(s => s.tone === 'success') }">
            {{ stale ? '待采样' : item.connectionLabel }}
          </span>
        </span>
      </span>
      <span v-if="!stale && item.attention.length" class="choice-alerts">
        <span v-for="status in item.attention" :key="status.label" class="attention" :class="status.tone">
          {{ item.count > 1 ? `${status.count} 台` : '' }}{{ status.label }}
        </span>
      </span>
    </button>
  </nav>
</template>

<style scoped>
.device-selector { display: flex; gap: 10px; min-width: 0; overflow-x: auto; scrollbar-width: thin; padding: 2px 1px 4px; }
.device-choice { display: flex; flex-direction: column; align-items: center; gap: 5px; flex: 1 0 144px; min-width: 0; padding: 12px 6px; background: #ffffffeb; border: 1px solid var(--edge); color: #263e59; text-align: left; cursor: pointer; border-radius: 16px; font: inherit; transition: border-color .18s, background .18s; }
.device-choice:hover { border-color: var(--bloom); }
.device-choice[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: linear-gradient(112deg, var(--wash), #fff 120%); color: var(--bloom); }
.device-choice:focus-visible { outline-offset: -4px; }
.choice-header { display: flex; align-items: center; gap: clamp(6px, .75vw, 14px); }
.device-icon { width: clamp(34px, 3.4vw, 60px); aspect-ratio: 1; background: var(--symbol) center / contain no-repeat; flex-shrink: 0; }
.choice-text { display: grid; gap: 5px; min-width: 76px; white-space: nowrap; font-size: 15px; }
.choice-meta { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #566e88; }
.choice-meta::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #9baabe; }
.online::before { background: #12a581; }
.choice-alerts { display: flex; flex-wrap: wrap; justify-content: center; gap: 2px 8px; }
.attention { font-size: 12px; font-weight: 600; color: #995109; }
.attention.danger { color: #b33330; }
.attention.primary { color: var(--bloom); }
.attention.success { color: #06765f; }
@media (max-width: 1199px) {
  .device-selector { gap: 7px; }
  .device-choice { flex-basis: 124px; padding: 10px 4px; border-radius: 12px; }
  .choice-header { gap: 6px; }
  .choice-text { min-width: 70px; font-size: 14px; gap: 3px; }
  .device-icon { width: 30px; }
  .choice-meta { font-size: 11px; gap: 4px; }
  .attention { font-size: 11px; }
}
@media (min-width: 901px) {
  .device-selector { flex-direction: column; width: clamp(168px, 13vw, 200px); min-height: 0; gap: 8px; padding: 0; overflow-y: auto; overscroll-behavior: contain; }
  .device-choice { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 9px; flex: none; padding: clamp(5px, 3vh - 14px, 14px) 9px; border-radius: 14px; }
  .choice-header { display: contents; }
  .device-icon { grid-row: 1 / 3; width: clamp(34px, 3vw, 48px); }
  .choice-text { gap: 3px; }
  .choice-alerts { grid-column: 2; justify-content: flex-start; }
}
</style>
