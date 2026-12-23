import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

export default defineConfig({
  plugins: [
    vue(),
    AutoImport({
      resolvers: [ElementPlusResolver()],
    }),
    Components({
      resolvers: [ElementPlusResolver()],
    }),
  ],
  build: {
    outDir: resolve(__dirname, '../src/web/static'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 400,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, '/')

          if (normalizedId.includes('/node_modules/echarts/')) {
            if (normalizedId.includes('/echarts/charts/') || normalizedId.includes('/echarts/lib/chart/')) {
              return 'echarts-charts'
            }
            if (normalizedId.includes('/echarts/components/') || normalizedId.includes('/echarts/lib/component/')) {
              return 'echarts-components'
            }
            if (normalizedId.includes('/echarts/features/') || normalizedId.includes('/echarts/lib/feature/')) {
              return 'echarts-features'
            }
            if (normalizedId.includes('/echarts/renderers/') || normalizedId.includes('/echarts/lib/renderer/')) {
              return 'echarts-renderers'
            }
            return 'echarts-core'
          }

          if (normalizedId.includes('/node_modules/zrender/')) {
            return 'zrender'
          }

          if (normalizedId.includes('/node_modules/element-plus/')) {
            const componentMatch = normalizedId.match(/\/element-plus\/es\/components\/([^/]+)\//)
            if (componentMatch) {
              return `element-plus-${componentMatch[1]}`
            }
            if (normalizedId.includes('/element-plus/es/directives/')) {
              return 'element-plus-directives'
            }
            if (normalizedId.includes('/element-plus/es/hooks/')) {
              return 'element-plus-hooks'
            }
            if (normalizedId.includes('/element-plus/es/tokens/')) {
              return 'element-plus-tokens'
            }
            if (normalizedId.includes('/element-plus/es/utils/')) {
              return 'element-plus-utils'
            }
            return 'element-plus-core'
          }

          if (normalizedId.includes('/node_modules/@floating-ui/')) {
            return 'floating-ui'
          }

          if (normalizedId.includes('/node_modules/@codemirror/lang-yaml/')) {
            return 'codemirror-yaml'
          }

          if (normalizedId.includes('/node_modules/@codemirror/view/')) {
            return 'codemirror-view'
          }

          if (normalizedId.includes('/node_modules/@codemirror/state/')) {
            return 'codemirror-state'
          }

          if (normalizedId.includes('/node_modules/@codemirror/')
              || normalizedId.includes('/node_modules/codemirror/')) {
            return 'codemirror-core'
          }

          if (normalizedId.includes('/node_modules/@lezer/')) {
            return 'codemirror-parser'
          }

          if (normalizedId.includes('/node_modules/yaml/')) {
            return 'yaml'
          }

          if (normalizedId.includes('/node_modules/vue/') || normalizedId.includes('/node_modules/vue-router/')) {
            return 'vue-vendor'
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:8000',
        ws: true,
      },
    },
  },
})
