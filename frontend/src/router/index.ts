import { createRouter, createWebHistory } from 'vue-router'
import { isOfflineDemo, supportsPreview } from '../previewMode'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/experiment/batch/template', name: 'template-batch', component: () => import('../views/TemplateBatchPage.vue') },
    { path: '/experiment/batch/multi', redirect: ({query, hash}) => ({
      path: '/experiment/batch', hash, query: {...query, mode: 'flex'}
    }) },
    { path: '/experiment/batch/timing', component: () => import('../views/FeedTimingPage.vue') },
    // Keep shared history links and the original two-lane resume links distinct.
    { path: '/experiment/test', name: 'test-automation', redirect: ({query, hash}) => ({
      path: '/experiment/batch', hash,
      query: query.resume === '1' || query.new === '1' ? {...query, mode: 'flex', timing: '1'} : query,
    }) },
    { path: '/experiment/test/multi', redirect: ({query, hash}) => ({path: '/experiment/batch', hash, query: {...query, mode: 'flex'}}) },
    { path: '/experiment/test/timing', redirect: '/experiment/batch/timing' },
    { path: '/experiment/batch', name: 'batch-experiment', component: () => import('../views/GuidedEntryPage.vue') },
    { path: '/', name: 'dashboard', component: () => import('../views/Dashboard.vue') },
    { path: '/control', name: 'control', component: () => import('../views/ControlPanel.vue') },
    { path: '/experiment', name: 'experiment', component: () => import('../views/ExperimentPage.vue') },
    { path: '/experiment/editor', name: 'experiment-editor', component: () => import('../views/ExperimentEditor.vue') },
    { path: '/campaigns', name: 'campaigns', component: () => import('../views/CampaignPage.vue') },
    { path: '/history', name: 'history', component: () => import('../views/HistoryPage.vue') },
  ],
})

if (isOfflineDemo) {
  router.beforeEach(to => {
    if (supportsPreview(to.path)) {
      if (to.query.demo !== '1') return { path: to.path, query: { ...to.query, demo: '1' }, hash: to.hash }
      return true
    }
    // Start the real data source in a fresh document, outside the preview session.
    if (window.confirm('此页面没有离线演示。要退出演示并访问实际服务吗？')) {
      window.location.assign(router.resolve(to.fullPath).href)
    }
    return false
  })
}

// Old setup bookmarks may still point to a saved draft. Empty bookmarks use the new form.
router.beforeEach(async to => {
  if (to.path !== '/experiment/batch' || to.query.new !== '1' || to.query.resume === '1') return
  const { guidedMultiDraftKey, legacyGuidedDraftKey } = await import('../experiment/multiFeed')
  const { testDraftKey } = await import('../experiment/testAutomation')
  try {
    // Explicit draft destinations are already normalized by GuidedEntryPage;
    // keep them on the unified wizard instead of treating them as empty legacy links.
    if (['ab', 'legacy', 'multi', 'test'].includes(String(to.query.draft || ''))) return
    if (to.query.source === 'flex') {
      if (localStorage.getItem(testDraftKey)) return
    } else if (to.query.draft === 'ab' || localStorage.getItem(guidedMultiDraftKey)) return
    else if (localStorage.getItem(legacyGuidedDraftKey)) {
      return { path: to.path, query: { ...to.query, draft: 'ab' }, hash: to.hash }
    }
    return { path: '/experiment/batch', hash: to.hash, query: { mode: 'flex' } }
  } catch {
    return { path: '/experiment/batch' }
  }
})

export default router
