import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin'
import { pdsPlugin } from 'pnpm-dep-source/vite'
import path from 'path'
import fs from 'fs'

/**
 * Requests for files that nothing serves get a 404, not the app. Vite's SPA fallback answers any unmatched request
 * that accepts HTML (`fetch`'s default `Accept: *\/*` does) with `index.html` and a 200, so a missing data file
 * reads as a corrupt one. Runs after that fallback has rewritten `req.url`; paths ending in a file extension other
 * than `.html` get the 404, except under `pages` (app routes whose paths end in one, e.g. the `/raw/*` file browser).
 * Dev server and `vite preview`.
 */
function missingFiles404Plugin(pages: RegExp[] = []): Plugin {
  const handler = (req: { url?: string, originalUrl?: string }, res: import('http').ServerResponse, next: () => void) => {
    const original = decodeURIComponent((req.originalUrl ?? req.url ?? '').split('?')[0])
    const isFile = /\.[A-Za-z0-9]+$/.test(original) && !original.endsWith('.html')
    if (req.url === '/index.html' && isFile && !pages.some(p => p.test(original))) {
      res.statusCode = 404
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.end(`Not found: ${original}\n`)
      return
    }
    next()
  }
  return {
    name: 'missing-files-404',
    configureServer: (server) => () => { server.middlewares.use(handler) },
    configurePreviewServer: (server) => () => { server.middlewares.use(handler) },
  }
}

/** Dev-only endpoint for the `/tune` page: POST a JSON body to
 *  `/__tune/write` and it's written to `src/map/tuning.json` (indented,
 *  trailing newline). The picker imports that file, so Vite HMR reloads
 *  the app with the new constants. Committed as the shipped defaults. */
function tuneWriterPlugin(): Plugin {
  return {
    name: 'tune-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__tune/write', (req, res, next) => {
        if (req.method !== 'POST') return next()
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          try {
            const body = Buffer.concat(chunks).toString('utf8')
            const parsed = JSON.parse(body)
            const file = path.resolve(__dirname, 'src/map/tuning.json')
            fs.writeFileSync(file, JSON.stringify(parsed, null, 4) + '\n')
            res.setHeader('Content-Type', 'application/json')
            res.statusCode = 200
            res.end(JSON.stringify({ ok: true, file }))
          } catch (err) {
            res.statusCode = 400
            res.end(JSON.stringify({ ok: false, error: String(err) }))
          }
        })
      })
    },
  }
}

/**
 * A client's dropped connection (a phone's browser resetting it, ECONNRESET) mustn't stop the dev server. Node
 * handles errors on its HTTP sockets until a request asks to upgrade; with `NO_HMR=1` nothing answers an old page's
 * HMR reconnect, so that socket hangs with no `error` listener, and its reset was thrown, killing the server.
 */
function survivesResetsPlugin(): Plugin {
  return {
    name: 'survives-resets',
    configureServer(server) {
      server.httpServer?.on('connection', socket => socket.on('error', () => socket.destroy()))
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    vanillaExtractPlugin(),
    pdsPlugin(),
    survivesResetsPlugin(),
    tuneWriterPlugin(),
    // `/raw/*`: the file browser's pages are named for their files
    missingFiles404Plugin([/^\/raw\//]),
  ],

  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
      // Prevent duplicate React across symlink boundary (pds local)
      'react': path.resolve(__dirname, 'node_modules/react'),
      'react-dom': path.resolve(__dirname, 'node_modules/react-dom'),
      'react/jsx-runtime': path.resolve(__dirname, 'node_modules/react/jsx-runtime'),
      'react-dom/client': path.resolve(__dirname, 'node_modules/react-dom/client'),
    },
    dedupe: ['react', 'react-dom'],
  },

  build: {
    outDir: 'dist',
  },

  server: {
    port: 4006,
    host: true,
    // Any Host: reached over the tailnet by MagicDNS short name (e.g. `m3:4006`).
    allowedHosts: true,
    // `NO_HMR=1`: no websocket, so no hot updates. For review from a phone: its browser drops the socket when the
    // tab is in the background, and Vite's client reloads the whole page when it reconnects.
    ...process.env.NO_HMR ? { ws: false as const } : {},
    // Prod's APIs by default, through this server, so a dev page works from
    // any device on the tailnet. For local workers: `API_TARGET=http://localhost:51894`
    // (crashes API), `CELLS_TARGET=http://localhost:51895` (cells API).
    proxy: {
      '/api': {
        target: process.env.API_TARGET ?? 'https://crashes-api.hccs.dev',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
      '/cells': {
        target: process.env.CELLS_TARGET ?? 'https://crashes-cells.hccs.dev',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/cells/, ''),
      },
      // Map shards, when they aren't pulled into `public/` (`dvx pull public/njdot/map.dvc`)
      ...fs.existsSync(path.resolve(__dirname, 'public/njdot/map'))
        ? {}
        : { '/njdot/map': { target: 'https://crashes-data.hccs.dev', changeOrigin: true } },
      // Other data files this checkout hasn't pulled (DVC outputs under `public/`, e.g. the NJDOT cube): prod's copies.
      // Ones it has are served from `public/` as usual. Unanswered, Vite would serve `index.html` in their place.
      '^/(?:(?:data|njdot|njsp)/.+\\.(?:parquet|db|json|csv|geojson|pdf)|[^/]+\\.(?:geojson|pdf))(?:\\?.*)?$': {
        target: process.env.DATA_TARGET ?? 'https://crashes.hccs.dev',
        changeOrigin: true,
        bypass: (req) => {
          const file = path.join(__dirname, 'public', decodeURIComponent(req.url!.split('?')[0]))
          return fs.existsSync(file) ? req.url : undefined
        },
      },
    },
  }
})
