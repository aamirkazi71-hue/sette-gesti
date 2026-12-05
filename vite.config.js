import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // GitHub Pages serves the site under /<repo>/; the deploy workflow sets BASE_PATH
  base: process.env.BASE_PATH || '/',
  plugins: [react(), tailwindcss()],
  build: {
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        // keep three / r3f in their own long-cached chunks
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('/three/')) return 'three'
          if (id.includes('@react-three') || id.includes('three-stdlib') || id.includes('troika')) return 'r3f'
          if (id.includes('gsap') || id.includes('lenis') || id.includes('framer-motion') || id.includes('motion-dom')) return 'motion'
        },
      },
    },
  },
})
