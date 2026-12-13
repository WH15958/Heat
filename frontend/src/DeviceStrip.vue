<script setup lang="ts">
const selected = defineModel<string>({ required: true })
defineProps<{
  items: { key: string; name: string; count: number; connectedCount: number; attention: string[] }[]
  stale?: boolean
}>()
</script>

<template>
  <nav v-if="items.length" class="device-selector">
    <button v-for="item in items" :key="item.key" type="button" class="device-choice" :data-kind="item.key"
      :aria-pressed="selected === item.key" @click="selected = item.key">
      <span class="device-icon" aria-hidden="true"></span>
      <span class="choice-text">
        <strong>{{ item.name }}</strong>
        <span class="choice-meta" :class="{ online: !stale && item.connectedCount > 0 }">
          {{ stale ? `${item.count} 台 · 待采样` : `${item.connectedCount} / ${item.count} 已连接` }}
        </span>
        <span v-if="item.attention.length" class="attention">{{ item.attention.join('、') }}</span>
      </span>
    </button>
  </nav>
</template>

<style scoped>
.device-selector { display: flex; gap: 10px; min-width: 0; overflow-x: auto; scrollbar-width: thin; padding: 2px 1px 4px; }
.device-choice { display: flex; align-items: center; justify-content: center; gap: clamp(6px, .75vw, 14px); flex: 1 0 138px; min-width: 0; padding: 15px 7px; background: #ffffffeb; border: 1px solid var(--edge); color: #263e59; text-align: left; cursor: pointer; border-radius: 16px; font: inherit; transition: border-color .18s, background .18s; }
.device-choice:hover { border-color: var(--bloom); }
.device-choice[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: linear-gradient(112deg, var(--wash), #fff 120%); color: var(--bloom); }
.device-choice:focus-visible { outline-offset: -4px; }
.device-icon { width: clamp(34px, 3.4vw, 60px); aspect-ratio: 1; background: var(--symbol) center / contain no-repeat; flex-shrink: 0; }
.choice-text { display: grid; gap: 5px; font-size: 15px; }
.choice-meta { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #566e88; }
.choice-meta::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #9baabe; }
.online::before { background: #12a581; }
.attention { font-size: 12px; color: #995109; }
@media (max-width: 999px) {
  .device-selector { gap: 7px; }
  .device-choice { padding: 10px 6px; flex-basis: 107px; flex-direction: column; gap: 3px; text-align: center; }
  .choice-text { font-size: 14px; gap: 3px; }
  .device-icon { width: 30px; }
}
@media (max-width: 767px) {
  .device-choice { flex-basis: 128px; flex-direction: row; padding: 10px 4px; border-radius: 12px; text-align: left; }
  .device-icon { width: 26px; }
  .choice-meta { font-size: 11px; gap: 4px; }
}
</style>
