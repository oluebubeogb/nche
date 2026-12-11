import express from 'express'
import { createMiddleware, mountAssets } from '@nche/sdk-node'

const app = express()
app.disable('x-powered-by')
app.use(createMiddleware({
  keyId: process.env.GUARD_KEY_ID,
  secret: process.env.GUARD_SECRET,
  layout: (fragment) => `<!DOCTYPE html><html><body><header><strong>Northwind Studio</strong></header><main>${fragment}</main></body></html>`,
}))
mountAssets(app, process.env.UI_PREFIX || '_s')
app.get('/', (_req, res) => {
  res.type('html').send('<!DOCTYPE html><html><body><header><strong>Northwind Studio</strong></header><main><p>The studio is open.</p></main></body></html>')
})
app.listen(process.env.PORT || 3210)
