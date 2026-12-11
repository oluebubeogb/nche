# Plain snippet

Serve `packages/snippet/gate.js` from your own site, for example at `/_s/gate.js`.

```html
<script src="/_s/gate.js" data-bots="GPTBot,ClaudeBot,CCBot,PerplexityBot,Bytespider,HeadlessChrome" data-title="Request blocked" data-body="This request was not accepted."></script>
```

This only runs after the page is already in the browser. It is not a substitute for the server SDKs.
