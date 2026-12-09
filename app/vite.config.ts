import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { createCoingeckoMiddleware } from './viteCoingeckoMiddleware.ts'
import { createJupiterMiddleware } from './viteJupiterMiddleware.ts'
import { createPushMiddleware } from './vitePushMiddleware.ts'

function coingeckoLocalProxy(env: Record<string, string>): Plugin {
  const cgMiddleware = createCoingeckoMiddleware({ env })
  const jupiterMiddleware = createJupiterMiddleware({ env })
  const pushMiddleware = createPushMiddleware({
    env,
    localStorePath: env.SOUNDING_LOCAL_PUSH_STORE_PATH?.trim() || undefined,
  })
  return {
    name: 'sounding-coingecko-proxy',
    configureServer(server) {
      server.middlewares.use(cgMiddleware)
      server.middlewares.use(jupiterMiddleware)
      server.middlewares.use(pushMiddleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(cgMiddleware)
      server.middlewares.use(jupiterMiddleware)
      server.middlewares.use(pushMiddleware)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const serverEnv = loadEnv(mode, '..', '')
  return {
    envDir: '..',
    plugins: [react(), coingeckoLocalProxy(serverEnv)],
  }
})
