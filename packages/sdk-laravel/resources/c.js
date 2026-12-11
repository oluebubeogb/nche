/* Visitor-side helper. Same-origin, no third parties, no product names. */
(function () {
  'use strict'
  var root = document.querySelector('[data-x-gate]')
  if (!root) return
  var P = '/' + (root.getAttribute('data-p') || '_s').replace(/[^a-z0-9_-]/gi, '')
  var back = root.getAttribute('data-r') || '/'
  if (back.charAt(0) !== '/' || back.charAt(1) === '/') back = '/'
  var kind = root.getAttribute('data-kind')
  var started = Date.now()
  var pointer = 0, keys = 0
  addEventListener('pointermove', function () { pointer++ }, { passive: true })
  addEventListener('keydown', function () { keys++ }, { passive: true })
  var status = root.querySelector('[data-x-status]')
  function say(key) { if (status) status.textContent = root.getAttribute('data-t-' + key) || key }
  function post(path, body) {
    return fetch(P + path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {} }) })
  }
  function signals() {
    var n = navigator
    return {
      webdriver: !!n.webdriver, languages: (n.languages || []).length, plugins: (n.plugins || []).length,
      mobile: /Mobi|Android/i.test(n.userAgent), screen_w: screen.width | 0, screen_h: screen.height | 0, outer_w: outerWidth | 0,
      fill_ms: Date.now() - started, pointer_events: pointer, key_events: keys, touch: 'ontouchstart' in window,
      tz_offset: new Date().getTimezoneOffset(), headless_hint: /Headless/i.test(n.userAgent),
    }
  }

  /* ---- proof of work: tiny SHA-256, run in a worker when the page allows it ---- */
  var SOLVER = 'var K=[1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298];' +
    'function sha(s){var b=[],i,l=s.length;for(i=0;i<l;i++)b.push(s.charCodeAt(i)&255);b.push(128);while(b.length%64!==56)b.push(0);var bl=l*8;b.push(0,0,0,0,(bl>>>24)&255,(bl>>>16)&255,(bl>>>8)&255,bl&255);' +
    'var h0=1779033703,h1=3144134277,h2=1013904242,h3=2773480762,h4=1359893119,h5=2600822924,h6=528734635,h7=1541459225,w=new Array(64);' +
    'for(var o=0;o<b.length;o+=64){for(i=0;i<16;i++)w[i]=(b[o+i*4]<<24)|(b[o+i*4+1]<<16)|(b[o+i*4+2]<<8)|b[o+i*4+3];for(i=16;i<64;i++){var x=w[i-15],y=w[i-2];var s0=((x>>>7)|(x<<25))^((x>>>18)|(x<<14))^(x>>>3);var s1=((y>>>17)|(y<<15))^((y>>>19)|(y<<13))^(y>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)|0}' +
    'var a=h0,c=h1,d=h2,e=h3,f=h4,g=h5,hh=h6,k=h7;for(i=0;i<64;i++){var S1=((f>>>6)|(f<<26))^((f>>>11)|(f<<21))^((f>>>25)|(f<<7));var ch=(f&g)^(~f&hh);var t1=(k+S1+ch+K[i]+w[i])|0;var S0=((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10));var mj=(a&c)^(a&d)^(c&d);var t2=(S0+mj)|0;k=hh;hh=g;g=f;f=(e+t1)|0;e=d;d=c;c=a;a=(t1+t2)|0}' +
    'h0=(h0+a)|0;h1=(h1+c)|0;h2=(h2+d)|0;h3=(h3+e)|0;h4=(h4+f)|0;h5=(h5+g)|0;h6=(h6+hh)|0;h7=(h7+k)|0}return h0>>>0}' +
    'function lz(v){return v===0?32:Math.clz32(v)}' +
    'function solve(salt,bits,from,to){for(var n=from;n<to;n++){var s=n.toString(36);var h=sha(salt+s);if(bits<=32?lz(h)>=bits:false)return s}return null}'
  /* sha() above returns only the first 32-bit word, enough for up to 32 leading zero bits. */
  function solve(salt, bits) {
    return new Promise(function (resolve) {
      try {
        var blob = new Blob([SOLVER + ';onmessage=function(e){postMessage(solve(e.data[0],e.data[1],0,1e9))}'], { type: 'text/javascript' })
        var worker = new Worker(URL.createObjectURL(blob))
        worker.onmessage = function (e) { resolve(e.data); worker.terminate() }
        worker.onerror = function () { worker.terminate(); inline() }
        worker.postMessage([salt, bits])
      } catch (err) { inline() }
      function inline() {
        var fn = new Function(SOLVER + ';return solve')()
        var n = 0
        ;(function step() {
          var r = fn(salt, bits, n, n + 20000)
          if (r !== null) return resolve(r)
          n += 20000
          setTimeout(step, 0)
        })()
      }
    })
  }
  function drawPuzzle(canvas, text) {
    var c = canvas.getContext('2d')
    var w = canvas.width = 220, h = canvas.height = 70
    c.fillStyle = getComputedStyle(root).color
    c.globalAlpha = 0.15
    for (var i = 0; i < 40; i++) { c.beginPath(); c.moveTo(Math.random() * w, Math.random() * h); c.lineTo(Math.random() * w, Math.random() * h); c.stroke() }
    c.globalAlpha = 1
    c.font = 'bold 34px ' + (getComputedStyle(root).fontFamily || 'sans-serif')
    for (var j = 0; j < text.length; j++) {
      c.save(); c.translate(18 + j * 38, 46 + (Math.random() * 10 - 5)); c.rotate((Math.random() - 0.5) * 0.5); c.fillText(text[j], 0, 0); c.restore()
    }
  }
  function captcha(scope) {
    say('checking')
    return post('/captcha/challenge', { signals: signals() }).then(function (ch) {
      if (!ch || !ch.token) { say('error'); return null }
      var answer = Promise.resolve(undefined)
      if (ch.puzzle) {
        var box = root.querySelector('[data-x-puzzle]')
        if (box) {
          box.hidden = false
          drawPuzzle(box.querySelector('canvas'), ch.puzzle)
          say('puzzle')
          answer = new Promise(function (resolve) {
            box.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); resolve(box.querySelector('input').value) })
          })
        }
      }
      return Promise.all([solve(ch.salt, ch.bits), answer]).then(function (r) {
        return post('/captcha/verify', { token: ch.token, nonce: r[0], answer: r[1], scope: scope })
      })
    })
  }

  /* ---- face: a short burst of tiny grey frames for the liveness check plus one still ---- */
  function capture(video, count) {
    var small = document.createElement('canvas'); small.width = small.height = 48
    var sc = small.getContext('2d', { willReadFrequently: true })
    var frames = []
    return new Promise(function (resolve) {
      var i = 0
      ;(function grab() {
        sc.drawImage(video, 0, 0, 48, 48)
        var px = sc.getImageData(0, 0, 48, 48).data, grey = new Uint8Array(48 * 48)
        for (var p = 0; p < grey.length; p++) grey[p] = (px[p * 4] * 0.299 + px[p * 4 + 1] * 0.587 + px[p * 4 + 2] * 0.114) | 0
        var bin = ''; for (var q = 0; q < grey.length; q++) bin += String.fromCharCode(grey[q])
        frames.push(btoa(bin))
        if (++i < count) return setTimeout(grab, 300)
        var still = document.createElement('canvas'); still.width = 480; still.height = Math.round(480 * (video.videoHeight / video.videoWidth || 0.75))
        still.getContext('2d').drawImage(video, 0, 0, still.width, still.height)
        resolve({ frames: frames, image: still.toDataURL('image/jpeg', 0.85).split(',')[1] })
      })()
    })
  }
  function camera() {
    var video = root.querySelector('video')
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640 }, audio: false }).then(function (stream) {
      video.srcObject = stream; video.hidden = false
      return video.play().then(function () { return { video: video, stop: function () { stream.getTracks().forEach(function (t) { t.stop() }) } } })
    })
  }

  if (kind === 'captcha') {
    captcha(root.getAttribute('data-scope') || undefined).then(function (res) {
      if (res && res.ok) { say('done'); location.replace(back) } else if (res) { say('error'); setTimeout(function () { location.reload() }, 1500) }
    })
  }
  if (kind === 'face') {
    var btn = root.querySelector('[data-x-start]')
    btn.addEventListener('click', function () {
      btn.disabled = true
      captcha(undefined).then(function (res) {
        if (!res || !res.ok) { say('error'); btn.disabled = false; return }
        return post('/face/challenge', { pass: res.pass }).then(function (ch) {
          if (!ch.ok) { say(ch.reason === 'limited' ? 'limited' : 'error'); return }
          say('look')
          return camera().then(function (cam) {
            return new Promise(function (r) { setTimeout(r, 900) }).then(function () { return capture(cam.video, 5) }).then(function (shot) {
              cam.stop(); say('checking')
              return post('/face/verify', { challenge: ch.challenge, image: shot.image, frames: shot.frames, rule_id: root.getAttribute('data-rule') })
            })
          }).then(function (out) {
            if (out && out.next === 'open') { say('done'); location.replace(back) } else if (out && out.next === 'decoy') { location.replace(back) } else { say('error'); btn.disabled = false }
          })
        })
      }).catch(function () { say('camera'); btn.disabled = false })
    })
  }
  if (kind === 'enrol') {
    var form = root.querySelector('form')
    form.addEventListener('submit', function (e) {
      e.preventDefault()
      if (!form.querySelector('input[type=checkbox]').checked) { say('consent'); return }
      say('look')
      camera().then(function (cam) {
        var shots = []
        function one() { return capture(cam.video, 3).then(function (s) { shots.push(s.image) }) }
        return one().then(function () { return new Promise(function (r) { setTimeout(r, 700) }) }).then(one).then(function () { return new Promise(function (r) { setTimeout(r, 700) }) }).then(one).then(function () {
          cam.stop(); say('checking')
          return post('/face/enrol', { invite: root.getAttribute('data-invite'), consent: { accepted: true, version: root.getAttribute('data-consent-version') || 'v1', text_sha256: root.getAttribute('data-consent-hash') || '' }, images: shots })
        })
      }).then(function (out) { say(out && out.ok ? 'enrolled' : 'error') }).catch(function () { say('camera') })
    })
  }
})()
