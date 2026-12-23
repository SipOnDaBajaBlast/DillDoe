export function parseByteRange(value, size) {
  if (value === null) return [0, size - 1];
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) throw new Error('Invalid range');
  let start, end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) throw new Error('Invalid suffix');
    start = Math.max(0, size - suffix); end = size - 1;
  } else {
    start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) throw new Error('Invalid range');
  return [start, end];
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createReleaseStore(release, packs, fetcher = fetch) {
  if (!/^https:\/\/github\.com\/(?:(?:MagiczLunchly|SipOnDaBajaBlast)\/[^/]+|4Sakens\/mkw-web)\/releases\/download\/[^/]+\/$/.test(release)) throw new Error('Unexpected release');
  const redirects = new Map();
  async function resolveLocation(pack) {
    let url=release + encodeURIComponent(pack.name);
    // GitHub redirects old repository names before it redirects to the asset.
    for (let hop=0;hop<3;hop++) {
      const response = await fetcher(url, {redirect:'manual',headers:{Range:'bytes=0-0'}});
      const target = response.headers.get('Location');
      await response.body?.cancel();
      if (![301,302,303,307,308].includes(response.status) || !target) break;
      const next=new URL(target,url);
      if(next.origin==='https://release-assets.githubusercontent.com')return next.href;
      if(next.origin!=='https://github.com'||!next.pathname.endsWith('/releases/download/'+release.split('/releases/download/')[1]+encodeURIComponent(pack.name)))break;
      url=next.href;
    }
    throw new Error('Game download unavailable');
  }
  async function location(pack) {
    const cached = redirects.get(pack.name);
    if (cached && cached.expires > Date.now()) return cached.promise;
    const promise = (async () => {
      // GitHub's file service sometimes fails a redirect or drops the connection: try again a few times.
      let lastError;
      for (let attempt=0;attempt<4;attempt++) {
        if (attempt) await sleep(150 * attempt);
        try { return await resolveLocation(pack); } catch (e) { lastError = e; }
      }
      throw lastError;
    })();
    redirects.set(pack.name, {promise,expires:Date.now()+240000});
    try { return await promise; } catch(e) { redirects.delete(pack.name);throw e; }
  }
  return async function read(record, start, end, signal) {
    const [number, offset, size] = record, pack = packs[number];
    if (!pack || start < 0 || end >= size || end < start) throw new Error('Invalid stored range');
    let lastError;
    for (let attempt=0;attempt<4;attempt++) {
      if (attempt) await sleep(150 * attempt);
      if (signal && signal.aborted) throw lastError || new Error('Game download aborted');
      try {
        const response=await fetcher(await location(pack),{headers:{Range:`bytes=${offset+start}-${offset+end}`,'Accept-Encoding':'identity'},signal});
        if(response.status===206 && response.headers.get('Content-Range')===`bytes ${offset+start}-${offset+end}/${pack.size}` && response.body) return response.body;
        await response.body?.cancel();redirects.delete(pack.name);
        lastError = new Error('Game download range unavailable');
      } catch (e) {
        if (signal && signal.aborted) throw e;
        lastError = e;
        redirects.delete(pack.name);
      }
    }
    throw lastError || new Error('Game download range unavailable');
  };
}
