/** Wraps a gate fragment in the site's own look so visitors see the client's site, not ours. */
export function stripScripts(html: string): string {
  return html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, '').replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
}

export function fromTemplate(template: string, fragment: string): string {
  return template.includes('<!--slot-->') ? stripScripts(template).replace('<!--slot-->', fragment) : fragment
}

/** Auto-capture: keep the page head (styles, fonts, title) and replace the body content with the fragment. */
export function fromCapturedPage(page: string, fragment: string): string {
  const clean = stripScripts(page)
  const head = clean.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? ''
  const bodyTag = clean.match(/<body\b[^>]*>/i)?.[0] ?? '<body>'
  const header = clean.match(/<header\b[\s\S]*?<\/header>/i)?.[0] ?? ''
  const footer = clean.match(/<footer\b[\s\S]*?<\/footer>/i)?.[0] ?? ''
  const safeHead = head.replace(/<meta[^>]+http-equiv[^>]*>/gi, '').replace(/<base\b[^>]*>/gi, '')
  return `<!DOCTYPE html><html><head>${safeHead}<meta name="robots" content="noindex, nofollow"></head>${bodyTag}${header}<main>${fragment}</main>${footer}</body></html>`
}

export function injectBeforeBodyEnd(html: string, snippet: string): string {
  const i = html.toLowerCase().lastIndexOf('</body>')
  return i === -1 ? html + snippet : html.slice(0, i) + snippet + html.slice(i)
}
