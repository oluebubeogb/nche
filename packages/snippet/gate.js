(function () {
  var script = document.currentScript
  if (!script) return
  var raw = script.getAttribute('data-bots') || 'GPTBot,ClaudeBot,CCBot,PerplexityBot,Bytespider,HeadlessChrome,Puppeteer,Playwright'
  var title = script.getAttribute('data-title') || 'Request blocked'
  var body = script.getAttribute('data-body') || 'This request was not accepted.'
  var ua = navigator.userAgent || ''
  var matched = raw.split(',').some(function (name) {
    var needle = name.trim()
    return needle && ua.toLowerCase().indexOf(needle.toLowerCase()) !== -1
  })
  if (!matched) return
  var root = document.createElement('section')
  root.setAttribute('role', 'status')
  root.className = 'x-card'
  root.innerHTML = '<style>.x-card{font:inherit;color:inherit;background:transparent;border:1px solid color-mix(in srgb, currentColor 25%, transparent);border-radius:.4em;padding:1.1em 1.25em}.x-title{font:inherit;font-size:1.35em;margin:0 0 .45em}.x-body{font:inherit;margin:0}</style>'
  var heading = document.createElement('h1')
  heading.className = 'x-title'
  heading.textContent = title
  var copy = document.createElement('p')
  copy.className = 'x-body'
  copy.textContent = body
  root.appendChild(heading)
  root.appendChild(copy)
  document.body.replaceChildren(root)
})()
