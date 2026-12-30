window.Rooms = (function () {
  var SERVER = window.MATCH_SERVER || "wss://0.peerjs.com/peerjs?key=peerjs";
  var ICE = window.ICE_SERVERS || [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }
  ];
  var PREFIX = "s1web-";
  var JOINED = 1, FAILED = 2, DISCONNECTED = 3, MEMBERS = 4, STATE = 5, LEFT = 6, DATA = 7, TAKEN = 8;
  var NO_ROUTE = "Couldn't connect to the host. Their network or yours may be blocking direct connections.";

  var inbox = [], text = new TextEncoder();
  var room = null;

  function tell(kind, from, data) {
    inbox.push({ kind: kind, from: from || 0, data: typeof data === "string" ? text.encode(data) : data || new Uint8Array(0) });
  }

  function randomId() {
    var bytes = crypto.getRandomValues(new Uint8Array(12));
    return Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  function clean(value, length) {
    return String(value === undefined ? "" : value).replace(/[\u0000-\u001f<>]/g, "").slice(0, length);
  }


  function openServer(r) {
    var socket = new WebSocket(SERVER + "&id=" + r.peerId + "&token=" + r.token + "&version=1.5.5");
    r.socket = socket;
    socket.onmessage = function (event) {
      if (room !== r || r.socket !== socket) return;
      var m;
      try { m = JSON.parse(event.data); } catch (e) { return; }
      if (m.type === "OPEN") {
        clearInterval(r.beat);
        r.beat = setInterval(function () { signal(r, { type: "HEARTBEAT" }); }, 5000);
        if (r.host && !r.open) { r.open = true; r.number = 1; shareMembers(r); tell(JOINED, 1); }
        if (!r.host && !r.link) callHost(r);
      } else if (m.type === "ID-TAKEN") {
        if (r.host && !r.open) { drop(r); tell(TAKEN); }
      } else if (m.type === "ERROR" || m.type === "INVALID-KEY") {
        if (!r.open) fail(r, "The matchmaking server refused the connection.");
      } else if (m.type === "EXPIRE") {
        if (!r.host && !r.open) fail(r, "There is no room with that code.");
      } else if (r.host && m.type === "OFFER" && m.payload) {
        answer(r, m.src, m.payload);
      } else {
        var link = r.host ? r.links.get(m.src) : r.link;
        if (!link || !m.payload) return;
        if (m.type === "ANSWER" && !r.host) link.pc.setRemoteDescription(m.payload.sdp).then(function () { flushRoutes(link); }).catch(function () {});
        if (m.type === "CANDIDATE") { link.routes.push(m.payload.candidate); if (link.pc.remoteDescription) flushRoutes(link); }
      }
    };
    socket.onclose = function () {
      if (room !== r || r.socket !== socket) return;
      clearInterval(r.beat);
      if (!r.open) return fail(r, "Couldn't reach the matchmaking server.");
      if (r.host) setTimeout(function () { if (room === r && r.socket === socket) openServer(r); }, 4000);
    };
  }

  function signal(r, message) {
    if (r.socket && r.socket.readyState === 1) r.socket.send(JSON.stringify(message));
  }

  function flushRoutes(link) {
    link.routes.splice(0).forEach(function (c) { link.pc.addIceCandidate(c).catch(function () {}); });
  }


  function connect(r, other, id) {
    var pc = new RTCPeerConnection({ iceServers: ICE });
    var link = { pc: pc, other: other, id: id, routes: [], queue: [], pieces: [], size: 0, channel: null, member: null, timer: 0 };
    pc.onicecandidate = function (e) {
      if (e.candidate) signal(r, { type: "CANDIDATE", dst: other, payload: { candidate: e.candidate, type: "data", connectionId: id } });
    };
    pc.onconnectionstatechange = function () {
      clearTimeout(link.timer);
      if (pc.connectionState === "failed" || pc.connectionState === "closed") lost(r, link);
      if (pc.connectionState === "disconnected") link.timer = setTimeout(function () { lost(r, link); }, 15000);
    };
    return link;
  }

  function attach(r, link, channel) {
    link.channel = channel;
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = 250000;
    channel.onbufferedamountlow = function () { drain(link); };
    channel.onclose = function () { lost(r, link); };
    channel.onmessage = function (e) {
      if (room !== r) return;
      if (typeof e.data !== "string") {
        var data = join(link, new Uint8Array(e.data));
        if (data && link.member) tell(DATA, link.member.number, data);
        return;
      }
      var m;
      try { m = JSON.parse(e.data); } catch (x) { return; }
      if (r.host) hostReads(r, link, m); else guestReads(r, link, m);
    };
  }

  function say(link, message) { post(link, JSON.stringify(message)); }

  function post(link, data) {
    if (!link.channel || link.channel.readyState !== "open") return;
    if (typeof data === "string" || data.length <= PIECE) link.queue.push(data);
    else for (var at = 0; at < data.length; at += PIECE) {
      var end = Math.min(data.length, at + PIECE), piece = new Uint8Array(end - at + 1);
      piece[0] = end < data.length ? MORE : LAST;
      piece.set(data.subarray(at, end), 1);
      link.queue.push(piece);
    }
    drain(link);
  }

  var PIECE = 60000, MORE = 250, LAST = 251, BIGGEST = 16000000;
  function join(link, data) {
    if (data[0] !== MORE && data[0] !== LAST) return data;
    link.pieces.push(data.subarray(1));
    link.size += data.length - 1;
    if (link.size > BIGGEST) { link.pieces = []; link.size = 0; return null; }
    if (data[0] === MORE) return null;
    var whole = new Uint8Array(link.size), at = 0;
    link.pieces.forEach(function (p) { whole.set(p, at); at += p.length; });
    link.pieces = [];
    link.size = 0;
    return whole;
  }

  function drain(link) {
    try {
      while (link.queue.length && link.channel.readyState === "open" && link.channel.bufferedAmount < 1000000) {
        link.channel.send(link.queue[0]);
        link.queue.shift();
      }
    } catch (e) { setTimeout(function () { if (!link.lost) drain(link); }, 50); }
  }

  function lost(r, link) {
    if (link.lost) return;
    link.lost = true;
    clearTimeout(link.timer);
    link.pc.close();
    if (room !== r) return;
    if (!r.host) {
      if (r.open) { drop(r); tell(DISCONNECTED, 0, "The connection to the host was lost."); } else fail(r, NO_ROUTE);
      return;
    }
    if (r.links.get(link.other) === link) r.links.delete(link.other);
    if (link.member) {
      r.members = r.members.filter(function (m) { return m !== link.member; });
      tell(LEFT, link.member.number);
      shareMembers(r);
    }
  }


  function answer(r, other, offer) {
    var old = r.links.get(other);
    if (old) lost(r, old);
    if (r.links.size >= 16) return;
    var link = connect(r, other, clean(offer.connectionId, 40));
    r.links.set(other, link);
    link.pc.ondatachannel = function (e) { attach(r, link, e.channel); };
    link.pc.setRemoteDescription(offer.sdp)
      .then(function () { flushRoutes(link); return link.pc.createAnswer(); })
      .then(function (sdp) { return link.pc.setLocalDescription(sdp); })
      .then(function () { signal(r, { type: "ANSWER", dst: other, payload: { sdp: link.pc.localDescription, type: "data", connectionId: link.id } }); })
      .catch(function () { lost(r, link); });
    setTimeout(function () { if (!link.member) lost(r, link); }, 40000);
  }

  function hostReads(r, link, m) {
    if (m.t !== "hello" || link.member) return;
    var id = clean(m.id, 24), no = "";
    r.links.forEach(function (old) { if (old !== link && old.member && old.member.id === id) lost(r, old); });
    if (m.version !== r.version) no = "You and the host have different versions of the game. Refresh the page and try again.";
    else if (r.members.length >= r.max) no = "That room is full.";
    else if (!/^\d+$/.test(id) || id === r.me.id) no = "You are already in that room in another tab.";
    if (no) {
      say(link, { t: "no", why: no });
      setTimeout(function () { lost(r, link); }, 1000);
      return;
    }
    link.member = { number: r.next++, id: id, name: clean(m.name, 16) };
    r.members.push(link.member);
    say(link, { t: "welcome", you: link.member.number, members: r.members, state: r.state });
    shareMembers(r);
  }

  function shareMembers(r) {
    r.links.forEach(function (link) { if (link.member) say(link, { t: "members", members: r.members }); });
    tellMembers(r);
  }

  function tellMembers(r) {
    tell(MEMBERS, 0, r.members.map(function (m) { return m.number + "\t" + clean(m.id, 24) + "\t" + clean(m.name, 16); }).join("\n"));
  }


  function callHost(r) {
    var link = r.link = connect(r, PREFIX + r.code, "dc_" + randomId());
    attach(r, link, link.pc.createDataChannel("game", { ordered: true }));
    link.channel.onopen = function () { say(link, { t: "hello", version: r.version, id: r.me.id, name: r.me.name }); };
    link.pc.createOffer()
      .then(function (sdp) { return link.pc.setLocalDescription(sdp); })
      .then(function () { signal(r, { type: "OFFER", dst: link.other, payload: { sdp: link.pc.localDescription, type: "data", connectionId: link.id, label: "game", reliable: true, serialization: "raw" } }); })
      .catch(function () { lost(r, link); });
  }

  function guestReads(r, link, m) {
    if (m.t === "no") return fail(r, clean(m.why, 200));
    if (m.t === "welcome" && !r.open) {
      r.open = true;
      r.number = m.you;
      link.member = { number: 1 };
      r.members = m.members;
      tell(STATE, 0, String(m.state | 0));
      tellMembers(r);
      tell(JOINED, r.number);
      setTimeout(function () { if (room === r) closeServer(r); }, 15000);
    } else if (m.t === "members" && r.open) {
      r.members = m.members;
      tellMembers(r);
    } else if (m.t === "state" && r.open) {
      tell(STATE, 0, String(m.state | 0));
    }
  }


  function closeServer(r) {
    clearInterval(r.beat);
    var socket = r.socket;
    r.socket = null;
    if (socket) socket.close();
  }

  function drop(r) {
    if (room === r) room = null;
    clearTimeout(r.wait);
    closeServer(r);
    if (r.link) { r.link.lost = true; r.link.pc.close(); }
    r.links.forEach(function (link) { link.lost = true; link.pc.close(); });
  }

  function fail(r, why) {
    if (room !== r) return;
    drop(r);
    tell(FAILED, 0, why);
  }

  function start(host, code, max, me, version) {
    leave();
    var r = room = {
      host: host, code: code, max: max, version: version, me: me, token: randomId().slice(0, 12),
      peerId: host ? PREFIX + code : PREFIX + "guest-" + randomId(),
      open: false, number: 0, next: 2, state: 0, links: new Map(), link: null, socket: null,
      members: host ? [{ number: 1, id: me.id, name: me.name }] : []
    };
    if (!window.RTCPeerConnection) return fail(r, "This browser can't connect to other players.");
    r.wait = setTimeout(function () { if (!r.open) fail(r, r.link ? NO_ROUTE : "Couldn't reach the matchmaking server."); }, 35000);
    try { openServer(r); } catch (e) { fail(r, "Couldn't reach the matchmaking server."); }
  }

  function leave() {
    if (room) drop(room);
    inbox.length = 0;
  }

  function send(to, data) {
    if (!room) return;
    var link = room.link;
    if (room.host) {
      link = null;
      room.links.forEach(function (l) { if (l.member && l.member.number === to) link = l; });
    }
    if (link && link.member) post(link, data);
  }

  function setState(state) {
    if (!room || !room.host) return;
    room.state = state;
    room.links.forEach(function (link) { if (link.member) say(link, { t: "state", state: state }); });
  }

  window.addEventListener("pagehide", leave);

  return { inbox: inbox, create: function (code, max, me, version) { start(true, code, max, me, version); }, join: function (code, me, version) { start(false, code, 0, me, version); }, leave: leave, send: send, setState: setState };
})();
