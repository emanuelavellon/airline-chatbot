import { Hono } from 'hono'
import { chatRoutes, type WorkerBindings } from './routes/chat'

export const app = new Hono<{ Bindings: WorkerBindings }>()

app.get('/api/health', (c) => {
  c.header('Cache-Control', 'no-store')
  return c.json({
    status: 'ok',
    service: 'maharaja-api',
    version: '0.1.0',
  })
})

app.route('/', chatRoutes)

app.all('/api', (c) => {
  c.header('Cache-Control', 'no-store')
  return c.json({ error: 'Not found' }, 404)
})

app.all('/api/*', (c) => {
  c.header('Cache-Control', 'no-store')
  return c.json({ error: 'Not found' }, 404)
})

app.notFound((c) => {
  c.header('Cache-Control', 'no-store')
  return c.json({ error: 'Not found' }, 404)
})

app.onError((error, c) => {
  console.error(
    JSON.stringify({
      event: 'unhandled_worker_error',
      errorName: error instanceof Error ? error.name : 'UnknownError',
    }),
  )
  c.header('Cache-Control', 'no-store')
  return c.json({ error: 'Internal server error' }, 500)
})

export default app
