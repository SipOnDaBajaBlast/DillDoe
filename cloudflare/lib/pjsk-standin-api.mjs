import {cat, te, td, hex, b64, importCbc, aesCbcEncrypt, aesCbcDecrypt} from './pjsk-crypto.mjs';
import {mpEncode, mpDecode} from './pjsk-msgpack.mjs';

const STATUS_TEXT = {200: 'OK', 204: 'No Content', 400: 'Bad Request', 404: 'Not Found', 405: 'Method Not Allowed', 416: 'Range Not Satisfiable', 500: 'Internal Server Error', 503: 'Service Unavailable'};
const PAGE = t => `<!doctype html><meta charset=utf-8><title>${t}</title><body style='font:16px sans-serif;padding:16px'><h3>${t}</h3><p>Offline local test build. This stand-in does not serve the real document.</p></body>`;
const JSON_OFFLINE = te.encode('{"offline":true}');


export function createApi(deps, log) {
  // deps: { loadIndex(name), readBytes(key, start, end), readStream(key, start, end), stateGet(), stateSave(st), log }
  const indexCache = new Map();
  async function index(name) {
    const hit = indexCache.get(name);
    if (hit) return hit;
    const p = deps.loadIndex(name);
    indexCache.set(name, p);
    try { return await p; } catch (e) { indexCache.delete(name); throw e; }
  }
  let apiData = null;
  async function api() {
    if (apiData) return apiData;
    const idx = await index('pjsk-index-api.json');
    const rec = idx['api-data.json'];
    const raw = await deps.readBytes('pjsk-api.pack', rec[0], rec[0] + rec[1] - 1);
    const data = JSON.parse(td.decode(raw));
    data.aesKey = await importCbc(hex(data.key.slice(0, 32)));
    data.aesIv = hex(data.key.slice(32));
    apiData = data;
    return apiData;
  }

  // ---- API encryption helpers (AES-128-CBC / MessagePack like routes.py)
  async function enc(obj) {
    const S = await api();
    const raw = mpEncode(obj);
    return aesCbcEncrypt(S.aesKey, S.aesIv, raw);
  }
  async function dec(data) {
    if (!data || !data.length) return {};
    const S = await api();
    const raw = await aesCbcDecrypt(S.aesKey, S.aesIv, data);
    return mpDecode(raw);
  }
  async function apiReply(obj, status = 200) { return {status, type: 'application/octet-stream', body: await enc(obj)}; }
  const jsonReply = (obj, status = 200) => ({status, type: 'application/json', body: te.encode(JSON.stringify(obj))});
  const bytesReply = (body, type = 'application/octet-stream', status = 200) => ({status, type, body});
  const offline = () => ({status: 503, type: 'application/json', body: JSON_OFFLINE});

  function defaultReply(S, typeName, over) {
    const t = S.types[typeName] || {};
    const out = {};
    for (const [k, kind] of Object.entries(t)) {
      if (k === 'updatedResources') out[k] = {};
      else if (kind === 'list' || kind === 'array') out[k] = [];
      else if (kind === 'bool') out[k] = false;
      else if (['int', 'uint', 'long', 'ulong', 'short', 'ushort', 'byte', 'sbyte'].includes(kind)) out[k] = 0;
      else if (kind === 'float' || kind === 'double') out[k] = 0.0;
      else out[k] = null;
    }
    if (over) Object.assign(out, over);
    return out;
  }

  // ---- account state (in the isolate, also best-effort in the colo cache)
  async function getState() { try { return (await deps.stateGet()) || {}; } catch (e) { return {}; } }
  async function saveState(st) { try { await deps.stateSave(st); } catch (e) { log('state save failed', e && e.message); } }

  function savedDecks(st, uid) {
    const d = (st && st.decks) || {};
    return Object.keys(d).sort((a, b) => Number(a) - Number(b)).map(k => ({...d[k], userId: uid}));
  }

  function suiteUser(S, st, uid, now) {
    const out = {};
    for (const [k, kind] of Object.entries(S.userShape)) {
      out[k] = (kind === 'list' || kind === 'array') ? [] : null;
    }
    Object.assign(out, {
      userRegistration: {userId: uid, signature: 'standin', platform: 'Android', deviceModel: 'AndroidRecomp WebAssembly',
        operatingSystem: 'Android OS 11 / API-30 (/)', registeredAt: now, yearOfBirth: 2001, monthOfBirth: 1,
        dayOfBirth: 1, age: 25, billableLimitAgeType: ''},
      userGamedata: {userId: uid, name: 'Player', deck: 1, rank: 1, exp: 0, totalExp: 0, coin: 0, virtualCoin: 0,
        lastLoginAt: now, customProfileId: null},
      userChargedCurrency: {paid: 0, free: 999999, paidUnitPrices: []},
      userBoost: {current: 25, recoveryAt: now},
      userTutorial: {tutorialStatus: st.tutorialStatus || 'start', tutorialEndAt: st.tutorialEndAt || 0},
      userConfig: {defaultMusicType: 'original', isDisplayLoginStatus: true, friendRequestScope: 'all',
        naOptoutAdvertisingType: 'none', naOptoutSupportAndAnalyticsType: 'none'},
      userInherit: {inheritId: ''}, userAutoLive: {count: 0, adRewardCount: 0},
      userMaterials: [{materialId: 15, quantity: 99999}], now,
    });
    if (st.tutorialStatus === 'end') {
      const decks = savedDecks(st, uid);
      Object.assign(out, {
        userCharacters: S.starter.userCharacters, userUnits: S.starter.userUnits, userCards: S.starter.userCards,
        userDecks: decks.length ? decks : S.starter.userDecks, userMusics: S.starter.userMusics,
        userMusicVocals: S.starter.userMusicVocals, userCharacterCostume3ds: S.starter.userCharacterCostume3ds,
        userCostume3dStatuses: S.starter.userCostume3dStatuses,
      });
    }
    // keep user-shape keys that were filled with null but are required objects
    return out;
  }

  async function liveClear(S, st, uid, req) {
    const live = st.live || {};
    const key = `${live.musicId}:${live.musicDifficultyId}`;
    const best = st.best || (st.best = {});
    const score = Number(req.score || 0);
    const high = score > (key in best ? best[key] : -1);
    if (high) best[key] = score;
    const hist = st.results || (st.results = []);
    hist.push({at: Math.floor(Date.now() / 1000), musicId: live.musicId || null, musicDifficultyId: live.musicDifficultyId || null,
      score: req.score ?? null, perfectCount: req.perfectCount ?? null, greatCount: req.greatCount ?? null,
      goodCount: req.goodCount ?? null, badCount: req.badCount ?? null, missCount: req.missCount ?? null,
      maxCombo: req.maxCombo ?? null, life: req.life ?? null});
    const counts = {};
    for (const k of ['score', 'perfectCount', 'greatCount', 'goodCount', 'badCount', 'missCount', 'maxCombo', 'fastCount', 'lateCount', 'flickCount'])
      counts[k] = Number(req[k] || 0);
    const fc = counts.goodCount === 0 && counts.badCount === 0 && counts.missCount === 0;
    const ap = fc && counts.greatCount === 0;
    const deckId = live.deckId || 1;
    const decks = savedDecks(st, uid);
    const allDecks = decks.length ? decks : S.starter.userDecks;
    const deck = allDecks.find(d => d.deckId === deckId) || allDecks[0];
    const zero = {beforeTotalExp: 0, afterTotalExp: 0, beforeExp: 0, afterExp: 0, beforeLevel: 1, afterLevel: 1};
    const chars = [], units = [];
    const members = [1, 2, 3, 4, 5].map(k => deck['member' + k]);
    for (const cid of members) {
      const cd = S.cards[String(cid)] || [];
      const ch = cd[0];
      if (ch !== null && ch !== undefined && !chars.includes(ch)) chars.push(ch);
      const u = (cd[1] !== null && cd[1] !== undefined && cd[1] !== 'none') ? cd[1] : S.mainUnit[String(ch)];
      if (u && !units.includes(u)) units.push(u);
    }
    const bondGroups = new Set();
    for (const b of S.bonds) if (chars.includes(b[0]) && chars.includes(b[1])) bondGroups.add(b[2]);
    const deckExp = members.map((_, k) => ({index: k, expResult: {...zero}}));
    const unitExp = units.map(u => ({unit: u, expResult: {...zero}}));
    const bondsExp = [...bondGroups].sort((a, b) => a - b).map(g => ({bondsGroupId: g, expResult: {...zero}, grantedBondsRewards: []}));
    return {counts, high, fc, ap, deckExp, unitExp, bondsExp, deck};
  }

  async function gameApi(S, st, method, path, q, body) {
    const req = body && body.length ? await dec(body) : {};
    const uid = S.userId;
    if (method === 'POST' && path === '/api/user') {
      return apiReply({userRegistration: {userId: uid, signature: 'standin', platform: req.platform || 'Android',
        deviceModel: req.deviceModel || '', operatingSystem: req.operatingSystem || '', registeredAt: Date.now(),
        yearOfBirth: 0, monthOfBirth: 0, dayOfBirth: 0, age: 0, billableLimitAgeType: ''}, credential: S.credential, updatedResources: {}});
    }
    let m = /^\/api\/user\/(\d+)\/auth$/.exec(path);
    if (method === 'PUT' && m) {
      return apiReply({sessionToken: 'standin-session', appVersion: '6.1.6', multiPlayVersion: '6.1.6', dataVersion: '6.1.50.50',
        assetVersion: '6.1.50.50', assetHash: 'standin', appVersionStatus: 'available', updatedResources: {},
        isStreamingVirtualLiveForceOpenUser: false, segaAccountUuid: S.accountUuid,
        suiteMasterSplitPath: S.splitParts.map(f => `suitemasterfile/${S.masterVer}/${f}`)});
    }
    m = /^\/api\/user\/(\d+)\/deck$/.exec(path);
    if (method === 'PUT' && m) {
      const u = Number(m[1]);
      if (!st.decks || !Object.keys(st.decks).length) {
        st.decks = {};
        for (const d0 of S.starter.userDecks) st.decks[String(d0.deckId)] = d0;
      }
      for (const upd of req.userDeckUpdates || []) {
        const d = upd.userDeck || {};
        if (d.deckId === undefined) continue;
        if (upd.isDeleted) delete st.decks[String(d.deckId)];
        else st.decks[String(d.deckId)] = {...d, userId: u};
      }
      await saveState(st);
      return apiReply({updatedResources: {userDecks: savedDecks(st, u)}});
    }
    m = /^\/api\/user\/na\/(\d+)\/legal\/ageinfo$/.exec(path);
    if (method === 'GET' && m) return apiReply({userId: Number(m[1]), age: 20, yearOfBirth: 2006, monthOfBirth: 1, dayOfBirth: 1});
    if (method === 'PATCH' && /^\/api\/user\/\d+\/tutorial$/.test(path)) {
      st.tutorialStatus = req.tutorialStatus || st.tutorialStatus || 'start';
      if (st.tutorialStatus === 'end') st.tutorialEndAt = Date.now();
      await saveState(st);
      return apiReply({updatedResources: {userTutorial: {tutorialStatus: st.tutorialStatus, tutorialEndAt: st.tutorialEndAt || 0}}});
    }
    if (method === 'POST' && /^\/api\/user\/\d+\/a0030f53-41e9-4b52-a8a4-993b807d5869$/.test(path)) return apiReply({updatedResources: {}});
    if (method === 'PATCH' && /^\/api\/user\/\d+$/.test(path)) return apiReply({updatedResources: {}});
    m = /^\/api\/suite\/user\/(\d+)$/.exec(path);
    if (method === 'GET' && m) return apiReply(suiteUser(S, st, Number(m[1]), Date.now()));
    if (method === 'GET' && path === '/api/information') return apiReply(defaultReply(S, 'Sekai.InformationResponse'));
    if (method === 'PUT' && /^\/api\/user\/\d+\/home\/refresh$/.test(path)) return apiReply(defaultReply(S, 'Sekai.UserHomeRefreshResponse'));
    m = /^\/api\/user\/(\d+)\/live$/.exec(path);
    if (method === 'POST' && m) {
      const liveId = crypto.randomUUID();
      st.live = {id: liveId, musicId: req.musicId, musicDifficultyId: req.musicDifficultyId, musicVocalId: req.musicVocalId, deckId: req.deckId};
      await saveState(st);
      return apiReply(defaultReply(S, 'Sekai.UserLive', {userLiveId: liveId}));
    }
    m = /^\/api\/user\/(\d+)\/live\/([^/]+)$/.exec(path);
    if (method === 'PUT' && m) {
      const r = await liveClear(S, st, Number(m[1]), await dec(body));
      await saveState(st);
      return apiReply(defaultReply(S, 'Sekai.UserLiveClearResponse', {
        ...r.counts, highScoreFlg: r.high, fullComboFlg: r.fc, fullPerfectFlg: r.ap, deckCardExpResults: r.deckExp,
        unitExpResults: r.unitExp, bondsUpdateExpResults: r.bondsExp,
        userExpResult: {beforeTotalExp: 0, afterTotalExp: 0, beforeExp: 0, afterExp: 0, beforeLevel: 1, afterLevel: 1},
        userDeck: r.deck, boost: S.boost, userLivePoint: defaultReply(S, 'Sekai.UserLivePoint'),
        userEventDeviceTransferRestrict: defaultReply(S, 'Sekai.UserRestrictInfo', {restrictRank: null, gameCharacterId: null}),
        worldBloomChapterNo: null,
      }));
    }
    m = /^\/api\/user\/(\d+)\/ad-reward-gl\/(\d+)$/.exec(path);
    if ((method === 'POST' || method === 'PUT') && m) {
      const aid = Number(m[2]);
      const ad = st.adReward || (st.adReward = {});
      const rec = ad[String(aid)] || (ad[String(aid)] = {id: aid, dailyCount: 0, lastRewardedAt: 0});
      const now = Date.now();
      if (method === 'POST') {
        rec.lastPlayStartAt = now;
        await saveState(st);
        return apiReply(defaultReply(S, 'Sekai.UserAdRewardGLReceiveResponse',
          {userAdRewardGL: defaultReply(S, 'Sekai.UserAdRewardGL', {id: aid, lastPlayStartAt: now, lastRewardedAt: rec.lastRewardedAt || 0, dailyCount: rec.dailyCount || 0})}));
      }
      rec.dailyCount = (rec.dailyCount || 0) + 1;
      rec.lastRewardedAt = now;
      await saveState(st);
      return apiReply(defaultReply(S, 'Sekai.PutUserAdRewardResponse', {obtainedRewards: []}));
    }
    if (method === 'POST' && /^\/api\/user\/\d+\/live-character-archive-voice\/live-result$/.test(path))
      return apiReply(defaultReply(S, 'Sekai.ApiData.UserLiveCharacterArchiveVoiceLiveResultResponse'));
    if (method === 'GET' && path === '/api/system')
      return apiReply({serverDate: Date.now(), timezone: 'UTC', profile: 'production', fixedFlg: false});
    return null;
  }

  return {api, index, enc, dec, apiReply, jsonReply, bytesReply, offline, defaultReply, getState, saveState, savedDecks, suiteUser, liveClear, gameApi};
}

export {PAGE, STATUS_TEXT};
