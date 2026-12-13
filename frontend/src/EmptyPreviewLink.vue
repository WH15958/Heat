<script setup lang="ts">
const development = import.meta.env.DEV
</script>

<template>
  <a v-if="development" href="?demo=1">打开只读演示</a>
</template>

<style scoped>
a { display: inline-flex; padding: 10px 18px; border-radius: 10px; background: var(--bloom); color: white; text-decoration: none; font-weight: 600; }
</style>
