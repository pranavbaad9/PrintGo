import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'pdf-vendor', test: /node_modules[\\/]pdf-lib/ },
            { name: 'crypto-vendor', test: /node_modules[\\/]node-forge/ },
            { name: 'charts-vendor', test: /node_modules[\\/](recharts|d3-)/ },
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|react-router-dom)[\\/]/ },
          ],
        },
      },
    },
  },
})
