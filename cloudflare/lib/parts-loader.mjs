// Shared loader fix for Unity ports that publish big files as numbered parts
// (TABS, FNAF: Into the Pit). The original loader fetched every part at once,
// copied them into one more Uint8Array in memory, and let a Cache Storage quota
// error stop the launch. This version streams each part straight into Blob
// storage, fetches a few parts at a time, and treats the cache as optional.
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
  'async function fetchPartBlob(url) {',
  '  const response = await fetch(url);',
  '  if (!response.ok) throw new Error("Download failed (HTTP " + response.status + ") for " + url);',
  '  if (!response.body) {',
  '    const blob = await response.blob();',
  '    loadedBytes += blob.size;',
  '    showProgress();',
  '    return blob;',
  '  }',
  '  const reader = response.body.getReader();',
  '  const stream = new ReadableStream({',
  '    async pull(controller) {',
  '      try {',
  '        const { done, value } = await reader.read();',
  '        if (done) { controller.close(); return; }',
  '        loadedBytes += value.length;',
  '        showProgress();',
  '        controller.enqueue(value);',
  '      } catch (error) {',
  '        controller.error(error);',
  '      }',
  '    },',
  '    cancel(reason) { return reader.cancel(reason); }',
  '  });',
  '  return new Response(stream).blob();',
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
