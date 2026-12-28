// Shared loader fixes for Unity ports that publish big files as numbered parts:
// FNAF: Into the Pit (split .part files) and TABS (Reeyuki port, 20 MiB chunks).
// The original loaders fetched every part at once, kept all parts in memory and
// copied them into one more buffer, and let a Cache Storage quota error stop the
// launch. These versions stream each part into Blob storage, fetch a few parts
// at a time, and treat the cache (where used) as optional.
export function partsLoaderScript({cacheName,totalLabel,prefix='LOADING...'}) {
 const lines=[
  'var loadingText = document.querySelector("#loading-text");',
  'let loadedBytes = 0;',
  'let loadFailed = false;',
  `const totalLabel = ${JSON.stringify(totalLabel)};`,
  `const loadingPrefix = ${JSON.stringify(prefix)};`,
  '',
  'function showProgress() {',
  '  if (loadFailed) return;',
  '  loadingText.textContent = loadingPrefix + " " + (loadedBytes / (1024 * 1024)).toFixed(2) + " MB / " + totalLabel + " MB";',
  '}',
  '',
  '// Stream each part straight into a Blob. Keeping every part as an ArrayBuffer',
  '// and copying them into one more buffer doubled the memory for large files.',
  '// A failed part is retried, unless the server says it will not exist.',
  'async function fetchPartBlob(url) {',
  '  for (let attempt = 0; ; attempt++) {',
  '    let counted = 0;',
  '    try {',
  '      const response = await fetch(url);',
  '      if (!response.ok) {',
  '        const failure = new Error("Download failed (HTTP " + response.status + ") for " + url);',
  '        failure.httpStatus = response.status;',
  '        throw failure;',
  '      }',
  '      if (!response.body) {',
  '        const blob = await response.blob();',
  '        loadedBytes += blob.size;',
  '        showProgress();',
  '        return blob;',
  '      }',
  '      const reader = response.body.getReader();',
  '      const stream = new ReadableStream({',
  '        async pull(controller) {',
  '          try {',
  '            const { done, value } = await reader.read();',
  '            if (done) { controller.close(); return; }',
  '            counted += value.length;',
  '            loadedBytes += value.length;',
  '            showProgress();',
  '            controller.enqueue(value);',
  '          } catch (error) {',
  '            controller.error(error);',
  '          }',
  '        },',
  '        cancel(reason) { return reader.cancel(reason); }',
  '      });',
  '      return await new Response(stream).blob();',
  '    } catch (error) {',
  '      loadedBytes -= counted;',
  '      showProgress();',
  '      const status = error && error.httpStatus;',
  '      if (attempt >= 3 || (status >= 400 && status < 500 && status !== 429)) throw error;',
  '      await new Promise(function (resolve) { setTimeout(resolve, 800 * (attempt + 1)); });',
  '    }',
  '  }',
  '}',
  '',
  'async function mergeFiles(fileParts, cacheKey) {',
  '  let cache = null;',
  '  try {',
  '    if (typeof caches !== "undefined") {',
  `      cache = await caches.open(${JSON.stringify(cacheName)});`,
  '      const cachedResponse = await cache.match(cacheKey);',
  '      if (cachedResponse) {',
  '        const blob = await cachedResponse.blob();',
  '        loadedBytes += blob.size;',
  '        showProgress();',
  '        return URL.createObjectURL(blob);',
  '      }',
  '    }',
  '  } catch (error) {',
  '    console.warn("Saved game files are unavailable: " + error);',
  '    cache = null;',
  '  }',
  '  const blobs = new Array(fileParts.length);',
  '  let next = 0;',
  '  let stopped = false;',
  '  async function worker() {',
  '    while (!stopped) {',
  '      const index = next++;',
  '      if (index >= fileParts.length) return;',
  '      try {',
  '        blobs[index] = await fetchPartBlob(fileParts[index]);',
  '      } catch (error) {',
  '        stopped = true;',
  '        throw error;',
  '      }',
  '    }',
  '  }',
  '  await Promise.all(Array.from({ length: Math.min(4, fileParts.length) }, worker));',
  '  const mergedBlob = new Blob(blobs);',
  '  if (cache) {',
  '    // Cache Storage is only a speed-up for later visits. Quota or private-mode',
  '    // errors must not stop the game from starting with the blob we have.',
  '    cache.put(cacheKey, new Response(mergedBlob)).catch(function (error) {',
  '      console.warn("Game files were not saved for later visits: " + error);',
  '    });',
  '  }',
  '  return URL.createObjectURL(mergedBlob);',
  '}',
  '',
  ''
 ];
 return lines.join('\n    ');
}

export function patchPartsLoader(html, {cacheName,totalLabel,prefix}) {
 const start=html.indexOf('var loadingText = document.querySelector("#loading-text");');
 const partsAt=html.indexOf('function getParts(file, start, end) {',start);
 if(start<0||partsAt<start)throw new Error('Split-file game loader changed; recheck its part download code');
 const old=html.slice(start,partsAt);
 for(const anchor of ['async function fetchWithProgress(url)','async function mergeFiles(fileParts, cacheKey)','await cache.put(cacheKey, response)']){
  if(!old.includes(anchor))throw new Error('Split-file game loader changed; recheck ' + anchor);
 }
 let out=html.slice(0,start)+partsLoaderScript({cacheName,totalLabel,prefix})+html.slice(partsAt);
 const iife=out.indexOf('(async () => {',partsAt);
 const end=iife<0?-1:out.indexOf('</script>',iife);
 if(iife<0||end<0)throw new Error('Split-file game loader has no startup script to wrap');
 const segment=out.slice(iife,end);
 const close=segment.lastIndexOf('})();');
 if(close<0||segment.slice(close+5).trim())throw new Error('Split-file game loader startup changed; recheck its error handling');
 const tail='})().catch(function (error) {\n      loadFailed = true;\n      console.error(error);\n      if (loadingText.isConnected) loadingText.textContent = "Unable to load the game files: " + (error && error.message ? error.message : error) + ". Reload the page to try again.";\n    });';
 out=out.slice(0,iife)+segment.slice(0,close)+tail+out.slice(end);
 return out;
}

// Reeyuki's TABS port fetches 78 data chunks and 3 wasm chunks with Promise.all
// and joins them into ArrayBuffers. Fetch four at a time instead and stream each
// response into a Blob before joining, so the parts do not all sit in memory
// twice while the final ArrayBuffer is built. The 20 MiB chunks work in headless
// browsers, where the older part-based port hung at its splash screen.
export function patchTabsLoader(html) {
 const ldStart='const ld = async (s, c) => {';
 const start=html.indexOf(ldStart);
 if(start<0||!html.includes('const dC = 78, wC = 3;'))throw new Error('TABS loader changed; recheck its chunk download code');
 const closeAt=html.indexOf('\n        };',start);
 if(closeAt<0)throw new Error('TABS loader changed; recheck its chunk download code');
 const old=html.slice(start,closeAt);
 for(const anchor of ['const x = await fetchWithRetry(url);','const a = await x.arrayBuffer();','return new Blob(r).arrayBuffer();']){
  if(!old.includes(anchor))throw new Error('TABS loader changed; recheck ' + anchor);
 }
 const replacement=`const ld = async (s, c) => {
            const parts = new Array(c);
            let next = 0;
            const worker = async () => {
                while (true) {
                    const i = next++;
                    if (i >= c) return;
                    const url = base + "Build/tabs." + s + (i < 10 ? "0" + i : i);
                    const x = await fetchWithRetry(url);
                    parts[i] = await x.blob();
                    n++;
                    up(n / t, "Loading assets");
                }
            };
            await Promise.all(Array.from({ length: Math.min(4, c) }, worker));
            return new Blob(parts).arrayBuffer();
        };`;
 let out=html.slice(0,start)+replacement+html.slice(closeAt+'\n        };'.length);
 const configAnchor='UnityLoader.instantiate("u", base + "Build/tabs.json", {';
 if(!out.includes(configAnchor))throw new Error('TABS loader changed; recheck its Unity config path');
 out=out.replace(configAnchor,'UnityLoader.instantiate("u", base + "Build/tabs.txt", {');
 const iife=out.indexOf('(async () => {',start);
 const end=iife<0?-1:out.indexOf('</script>',iife);
 if(iife<0||end<0)throw new Error('TABS loader has no startup script to wrap');
 const segment=out.slice(iife,end);
 const close=segment.lastIndexOf('})();');
 if(close<0||segment.slice(close+5).trim())throw new Error('TABS loader startup changed; recheck its error handling');
 const tail=`})().catch(function (error) {
            console.error(error);
            const label = document.getElementById('l');
            if (label) label.textContent = "Unable to load the game files: " + (error && error.message ? error.message : error) + ". Reload the page to try again.";
        });`;
 out=out.slice(0,iife)+segment.slice(0,close)+tail+out.slice(end);
 return out;
}

// Tracked ports under ports/ are copied straight into the website, so patch
// their loader at build time with the same shared code.
export function patchSiteHtml(file,text) {
 if(file==='ports/sally-face/index.html')return patchPartsLoader(text,{cacheName:'sallyface-cache',totalLabel:'246.03',prefix:'LOADING…'});
 return text;
}
