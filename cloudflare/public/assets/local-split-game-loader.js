(() => {
  const { body } = document;
  const frame = document.getElementById('game');
  const status = document.getElementById('status');
  const progress = document.getElementById('progress');
  const prefix = body.dataset.partPrefix;
  const parts = Number(body.dataset.parts);
  const platformStub = body.dataset.platformStub;

  async function load() {
    const buffers = [];
    let total = 0;
    for (let part = 1; part <= parts; part++) {
      status.textContent = `Loading game file ${part} of ${parts}…`;
      const name = `${prefix}.part${String(part).padStart(4, '0')}`;
      const response = await fetch(name);
      if (!response.ok) throw new Error(`Could not load part ${part} (${response.status}).`);
      const buffer = await response.arrayBuffer();
      buffers.push(buffer);
      total += buffer.byteLength;
      progress.value = Math.round((part / parts) * 100);
    }

    const game = new Uint8Array(total);
    let offset = 0;
    for (const buffer of buffers) {
      game.set(new Uint8Array(buffer), offset);
      offset += buffer.byteLength;
    }

    status.textContent = 'Starting game…';
    let html = new TextDecoder().decode(game);
    if (platformStub === 'ytgame') {
      // The bundled Yandex SDK script reads its own data: URL and requests undefined/pages/home.html, which
      // stops the game at the loading screen. Supply the small platform API the game calls instead.
      html = html.replace(/<script src="data:text\/javascript;base64,[^"]+"[^>]*><\/script>/i, '');
      const stub = '<script>window.ytgame={game:{loadData:function(){return Promise.resolve("")},saveData:function(){return Promise.resolve()},firstFrameReady:function(){},gameReady:function(){}},health:{logError:function(){}},system:{isAudioEnabled:function(){return true},onAudioEnabledChange:function(){},onPause:function(){},onResume:function(){},getLanguage:function(){return Promise.resolve("en")}},engagement:{sendScore:function(){}}};</script>';
      html = /<head\b[^>]*>/i.test(html) ? html.replace(/<head\b[^>]*>/i, match => match + stub) : stub + html;
    }
    // Packed single-file games (Rocket Soccer Derby) write their real document
    // with document.write("…") inside a script. Inserting a <base> tag there puts
    // unescaped quotes inside that script string and breaks the whole game.
    // Those games load every file from blob URLs, so they do not need a base.
    const packed = /document\.open\(\)\s*;\s*document\.write\(/.test(html);
    const base = `<base href="${new URL('.', location.href).href}">`;
    const withBase = packed ? html : /<head\b[^>]*>/i.test(html)
      ? html.replace(/<head\b[^>]*>/i, match => `${match}${base}`)
      : /<html\b[^>]*>/i.test(html)
        ? html.replace(/<html\b[^>]*>/i, match => `${match}<head>${base}</head>`)
        : `${base}${html}`;
    frame.src = URL.createObjectURL(new Blob([withBase], { type: 'text/html;charset=utf-8' }));
    frame.hidden = false;
    frame.addEventListener('load', () => { status.hidden = true; progress.hidden = true; }, { once: true });
  }

  load().catch(error => {
    status.textContent = `Game could not start: ${error.message}`;
  });
})();
