import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/experiment/batch/template', name: 'template-batch', component: () => import('../views/TemplateBatchPage.vue') },
    { path: '/experiment/test', name: 'test-automation', component: () => import('../views/TestAutomationEntryPage.vue') },
    { path: '/experiment/test/multi', component: () => import('../views/MultiFeedPage.vue') },
    { path: '/experiment/test/timing', component: () => import('../views/FeedTimingPage.vue') },
    { path: '/experiment/batch', name: 'batch-experiment', component: () => import('../views/GuidedEntryPage.vue') },
    { path: '/', name: 'dashboard', component: () => import('../views/Dashboard.vue') },
    { path: '/control', name: 'control', component: () => import('../views/ControlPanel.vue') },
    { path: '/experiment', name: 'experiment', component: () => import('../views/ExperimentPage.vue') },
    { path: '/experiment/editor', name: 'experiment-editor', component: () => import('../views/ExperimentEditor.vue') },
    { path: '/campaigns', name: 'campaigns', component: () => import('../views/CampaignPage.vue') },
    { path: '/history', name: 'history', component: () => import('../views/HistoryPage.vue') },
  ],
})

export default router
