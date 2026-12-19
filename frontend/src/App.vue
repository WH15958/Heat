<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import './styles/theme.css'
import logo from './assets/theme/logo.webp'
import './styles/bloom.css'
import { defaults } from './utils/xiaowen'
import BloomSettings from './BloomSettings.vue'
import cat from './assets/theme/sleeping-cat.webp'
import BloomCompanion from './BloomCompanion.vue'
import { isOfflineDemo, previewLink } from './previewMode'

const companion = ref(true)
const preferences = ref({ ...defaults })
const recall = ref(0)
const settingsOpen = ref(false)

const route = useRoute()
const menuOpen = ref(false)
const experimentOpen = ref(route.path.startsWith('/experiment'))
const navigation = [
  { path: '/', label: '实时仪表盘', icon: 'dashboard', caption: '运行概览' },
  { path: '/control', label: '设备控制', icon: 'control', caption: '设备工作台' },
  { path: '/experiment', label: '实验自动化', icon: 'experiment', caption: '实验工作台' },
  { path: '/campaigns', label: '智能实验', icon: 'campaign', caption: '探索与记录' },
  { path: '/history', label: '实验历史', icon: 'history', caption: '实验档案' },
]
const currentPage = computed(() => route.path.startsWith('/experiment/batch') ? { label: '引导式实验', caption: '实验条件与固定流程' } : route.path === '/experiment/editor' ? { label: '搭建式实验', caption: '实验编排' } : navigation.find(item => item.path === route.path) || navigation[0]!)
watch(() => route.path, () => { menuOpen.value = false; if (route.path.startsWith('/experiment')) experimentOpen.value = true })
</script>

<template>
  <div class="heat-shell" :class="{ 'bloom-quiet': !companion }" :data-page="route.path">
    <svg class="icon-definitions" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <symbol id="dashboard" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></symbol>
        <symbol id="control" viewBox="0 0 24 24"><path d="M5 3v7m0 4v7M12 3v12m0 4v2M19 3v2m0 4v12"/><circle cx="5" cy="12" r="2"/><circle cx="12" cy="17" r="2"/><circle cx="19" cy="7" r="2"/></symbol>
        <symbol id="experiment" viewBox="0 0 24 24"><path d="M9 3h6M10 3v7L4 19a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M7 15h10"/></symbol>
        <symbol id="campaign" viewBox="0 0 24 24"><path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z"/></symbol>
        <symbol id="history" viewBox="0 0 24 24"><path d="M5 5h14v16H5zM9 3h6v4H9zM8 12h8M8 16h6"/></symbol>
      </defs>
    </svg>
    <a href="#main-content" class="skip-link">跳至主要内容</a>
    <aside class="app-sidebar" :class="{ 'is-open': menuOpen }" @keydown.esc="menuOpen = false">
      <RouterLink :to="previewLink('/')" class="brand" aria-label="HEAT 实时仪表盘"><img :src="logo" alt="HEAT" /><span>实验控制平台</span></RouterLink>
      <button class="mobile-menu" type="button" aria-controls="main-navigation" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">
        <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path :d="menuOpen ? 'M5 5l14 14M5 19 19 5' : 'M3 5h18M3 12h18M3 19h18'" /></svg>{{ menuOpen ? '收起' : '导航' }}
      </button>
      <span class="nav-caption">工作空间</span>
      <nav id="main-navigation" aria-label="主导航">
        <template v-for="item in navigation" :key="item.path">
          <template v-if="item.path === '/experiment'">
            <button class="nav-item experiment-toggle" aria-label="实验自动化" title="实验自动化" :class="{ active: route.path.startsWith('/experiment') }" type="button" :aria-expanded="experimentOpen" aria-controls="experiment-navigation" @click="experimentOpen = !experimentOpen">
              <svg class="nav-icon" aria-hidden="true"><use href="#experiment" /></svg><span class="experiment-label">实验自动化</span><svg class="nav-chevron" :class="{ expanded: experimentOpen }" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
            </button>
            <div v-if="experimentOpen" id="experiment-navigation" class="experiment-subnav">
              <RouterLink to="/experiment/batch" :class="{active: route.path.startsWith('/experiment/batch')}" :aria-current="route.path.startsWith('/experiment/batch') ? 'page' : undefined">引导式实验</RouterLink>
              <RouterLink to="/experiment/editor" :class="{active: route.path === '/experiment/editor' || route.path === '/experiment'}" :aria-current="route.path === '/experiment/editor' ? 'page' : undefined">搭建式实验</RouterLink>
            </div>
          </template>
          <RouterLink v-else :to="previewLink(item.path)" :aria-label="item.label" :title="item.label" class="nav-item" :class="{ active: route.path === item.path }">
            <svg class="nav-icon" aria-hidden="true"><use :href="`#${item.icon}`" /></svg><span>{{ item.label }}</span>
          </RouterLink>
        </template>
      </nav>
      <div class="nav-spacer"></div>
      <div class="bloom-tools">
        <BloomSettings v-model="companion" v-model:preferences="preferences" v-model:open="settingsOpen" @recall="recall++" />
      </div>
    </aside>
    <main id="main-content" class="app-main" :class="{ 'control-main': route.path === '/control', 'dashboard-main': route.path === '/' }" tabindex="-1">
      <header class="page-heading">
        <div class="page-title">
          <p>{{ currentPage.caption }}</p>
          <h1>{{ currentPage.label }}</h1>
          <div v-if="isOfflineDemo" class="preview-note">
            <strong>离线演示</strong><span>{{ route.path === '/control' ? '模拟设备未连接，控制已禁用' : '模拟数据，不连接设备' }}</span>
          </div>
        </div>
        <span v-if="companion" class="bloom-art" aria-hidden="true"></span>
        <BloomCompanion v-if="companion" v-model:preferences="preferences" :recall="recall" :paused="settingsOpen || menuOpen" :page="route.path" />
      </header>
      <router-view />
      <div class="workspace-footer"><span>HEAT · 实验控制平台</span><img :src="cat" alt="" /></div>
    </main>
  </div>
</template>

<style scoped>
.control-main { height: calc(100dvh - var(--topbar)); display: flex; flex-direction: column; overflow: hidden; padding-bottom: 14px; }
.control-main > .workspace-footer { display: none; }
.control-main :deep(.control-panel) { flex: 1; min-height: 0; }
@media (min-width: 901px) {
  .dashboard-main { height: 100dvh; display: flex; flex-direction: column; overflow: hidden; padding-bottom: 14px; }
  .dashboard-main > .workspace-footer { display: none; }
}
@media (max-width: 900px) and (max-height: 620px) {
  .control-main { height: auto; overflow: visible; }
  .control-main :deep(.control-panel) { overflow: visible; }
  .control-main :deep(.connection-bar) { position: sticky; top: var(--topbar); z-index: 100; }
}
.experiment-toggle { box-sizing: border-box; width: 100%; background: transparent; font-family: inherit; font-size: inherit; text-align: left; cursor: pointer; padding-right: 10px; gap: 10px; }
.experiment-label { white-space: nowrap; flex-shrink: 0; }
.nav-chevron { margin-left: auto; width: 12px; height: 12px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; transition: transform .15s; }
.nav-chevron.expanded { transform: rotate(180deg); }
.experiment-subnav { display: grid; gap: 4px; padding: 0 12px 12px 44px; }
.experiment-subnav a { padding: 10px 14px; border-radius: 8px; color: #56738f; text-decoration: none; font-size: 14px; }
.experiment-subnav a:hover, .experiment-subnav a.active { color: #147bc4; background: #e6f3ff; }
@media (min-width: 768px) and (max-width: 1199px) { .nav-chevron { display: none; } .experiment-subnav { padding: 0 0 8px; margin-inline: -4px; } .experiment-subnav a { padding: 8px 0; text-align: center; font-size: 12px; white-space: nowrap; } }
</style>
