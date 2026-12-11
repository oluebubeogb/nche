# Next.js example

```ts
// middleware.ts
import { NextResponse } from 'next/server'
import { decideNext } from '@nche/sdk-next'

export async function middleware(request) {
  const result = await decideNext(request, {
    keyId: process.env.GUARD_KEY_ID,
    secret: process.env.GUARD_SECRET,
  })
  if (result.action === 'next') return NextResponse.next()
  if (result.action === 'html') {
    return new NextResponse(result.html, { status: result.status, headers: result.headers })
  }
  const url = request.nextUrl.clone()
  url.pathname = result.pathname
  const response = NextResponse.rewrite(url)
  for (const [key, value] of Object.entries(result.headers)) response.headers.set(key, value)
  return response
}
```

Put a page at `app/_s/hold/page.tsx` inside your real layout and render the fragment from the `x-gate-title` and `x-gate-body` headers. Set `NCHE_API_BASE_URL` in the environment. The browser stays on your domain.
