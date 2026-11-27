/* ==========================================================================
   Kingland Office · 피클 합동 비서실
   정적 프로토타입 — 데모(localStorage) / Firebase Realtime Database 실시간 모드
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 상수
   * ------------------------------------------------------------------ */

  const LS_STATE = 'pickleOffice.state.v1';
  const LS_PREFS = 'pickleOffice.prefs.v1';
  const BC_NAME = 'pickle-office';
  const STATUSES = ['대기', '진행중', '검토', '완료'];
  const STATUS_CLASS = { '대기': 'wait', '진행중': 'doing', '검토': 'review', '완료': 'done' };
  const POLL_MS = 2500;

  const PARTS = [
    { id: 'content',  name: '콘텐츠',   emoji: '🎨', zone: 'content',  room: 'all' },
    { id: 'research', name: '리서치',   emoji: '🔍', zone: 'research', room: 'all' },
    { id: 'brief',    name: '브리핑',   emoji: '🗞️', zone: 'brief',    room: 'all' },
    { id: 'life',     name: '생활관리', emoji: '🏠', zone: null,       room: 'all' }
  ];

  const ZONES = [
    { id: 'meeting', label: '대회의실', kind: 'room',    roomId: 'all', x: 21.5, y: 42.5 },
    { id: 'command', label: '지휘실',   kind: 'command',               x: 54,   y: 27   },
    { id: 'research', label: '리서치',  kind: 'part',    part: 'research', x: 43.5, y: 55 },
    { id: 'content', label: '콘텐츠',   kind: 'part',    part: 'content',  x: 69,   y: 47 },
    { id: 'brief',   label: '브리핑',   kind: 'part',    part: 'brief',    x: 44.5, y: 76 },
    { id: 'lounge',  label: '라운지',   kind: 'lounge',  left: true,       x: 82,   y: 63.5 }
  ];

  /* ------------------------------------------------------------------ *
   * 상태
   * ------------------------------------------------------------------ */

  let prefs = loadPrefs();
  let state = null;
  let mode = 'demo';            // 'demo' | 'firebase'
  let sync = 'demo';            // 'demo' | 'live' | 'offline'
  let dbBase = null;
  let view = 'office';
  let activeRoomId = null;
  let unread = {};              // roomId -> number
  let seenAt = {};              // roomId -> ISO
  let editingNote = null;
  let pollTimer = null;
  let refreshTimer = null;
  let polling = false;
  let lastSyncAt = null;
  let chatSig = '';
  let bc = null;

  /* ------------------------------------------------------------------ *
   * 유틸
   * ------------------------------------------------------------------ */

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));
  const nowISO = () => new Date().toISOString();
  const pad2 = (n) => String(n).padStart(2, '0');
  const uid = (p) => (p || 'id') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const clamp = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function minutesAgo(m) { return new Date(Date.now() - m * 60000).toISOString(); }

  function fmtClock(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fmtRel(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 45) return '방금';
    if (diff < 3600) return Math.floor(diff / 60) + '분 전';
    if (diff < 86400) return Math.floor(diff / 3600) + '시간 전';
    if (diff < 172800) return '어제';
    return Math.floor(diff / 86400) + '일 전';
  }

  function fmtDateTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + fmtClock(iso);
  }

  function isToday(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return false;
    const n = new Date();
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  }

  function todayLabel() {
    const d = new Date();
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + days[d.getDay()] + '요일';
  }

  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('is-on'); }, 2400);
  }

  /* ------------------------------------------------------------------ *
   * 기본 데이터
   * ------------------------------------------------------------------ */

  function seedState() {
    const rooms = [
      { id: 'all', name: '대회의실', subtitle: '전체 파트 · 합동 회의', emoji: '🪑', kind: 'group', order: 1, demo: false },
      { id: 'joint', name: '합동 작업방', subtitle: '콘텐츠 교차 검수', emoji: '✂️', kind: 'group', order: 2, demo: true },
      { id: 'peer-haneul', name: '김하늘님 비서실', subtitle: '지인 피클 · 여름 여행 준비', emoji: '🌿', kind: 'peer', order: 3, demo: true },
      { id: 'peer-doyun', name: '이도윤님 비서실', subtitle: '지인 피클 · 주말 등산 모임', emoji: '☕', kind: 'peer', order: 4, demo: true }
    ];

    const messages = {
      'all': [
        { id: 'm-sys-1', kind: 'sys', author: '시스템', text: '회의실이 열렸습니다', at: minutesAgo(240) },
        { id: 'm-a1', author: '콘텐츠', text: '야마나시현 맛집 편 초안 올려 두었어요. 사진 캡션과 4E 레이블만 한 번 봐 주세요.', at: minutesAgo(96) },
        { id: 'm-a2', author: '리서치', text: '영상 AI 연간 요금 비교표 업데이트했습니다. 환율은 오늘 기준으로 다시 계산했어요.', at: minutesAgo(74) },
        { id: 'm-a3', author: '브리핑', text: '오늘 브리핑에 미세먼지 "나쁨" 안내와 마스크 권고를 넣었습니다.', at: minutesAgo(55) },
        { id: 'm-a4', author: 'Kingland', text: '확인했습니다. 오후에 발행 순서 정리해서 올릴게요.', at: minutesAgo(48) },
        { id: 'm-a5', author: '생활관리', text: '태윤이 외투 120 사이즈 재고 확인했어요. 오늘 밤까지 주문하면 화요일 도착입니다.', at: minutesAgo(21) },
        { id: 'm-a6', author: '콘텐츠', text: '네, 그럼 저는 맛집 편 마무리하고 프롬프트 편으로 넘어갈게요.', at: minutesAgo(9) }
      ],
      'joint': [
        { id: 'm-sys-2', kind: 'sys', author: '시스템', text: '합동 작업방이 열렸습니다', at: minutesAgo(810) },
        { id: 'm-j1', author: '콘텐츠', text: '이번 주 콘텐츠 교차 검수는 제가 먼저 올릴게요. 초안은 오후 3시쯤 공유합니다.', at: minutesAgo(780) }
      ],
      'peer-haneul': [
        { id: 'm-sys-3', kind: 'sys', author: '시스템', text: '김하늘님의 피클이 초대를 수락했습니다', at: minutesAgo(3300) },
        { id: 'm-h1', author: '김하늘님 피클', text: '여름 여행 숙소 후보 3곳 정리해서 올렸어요. 예산은 1박 18만원 이하로 맞췄습니다.', at: minutesAgo(3100) },
        { id: 'm-h2', author: 'Kingland', text: '좋아요. 조식 포함 여부와 역에서의 거리도 같이 비교해 주세요.', at: minutesAgo(3000) },
        { id: 'm-h3', author: '김하늘님 피클', text: '네, 내일 오전까지 표로 정리해 둘게요.', at: minutesAgo(2950) }
      ],
      'peer-doyun': [
        { id: 'm-sys-4', kind: 'sys', author: '시스템', text: '이도윤님의 피클이 초대를 수락했습니다', at: minutesAgo(1600) },
        { id: 'm-d1', author: '이도윤님 피클', text: '토요일 등산 인원이 4명으로 늘었어요. 차편은 어떻게 할까요?', at: minutesAgo(500) },
        { id: 'm-d2', author: 'Kingland', text: '제 차로 갈게요. 7시에 옥수동 출발하면 됩니다.', at: minutesAgo(480) }
      ]
    };

    const agents = [
      { id: 'content', status: '진행중', focus: '야마나시현 맛집 편 임시저장 검수' },
      { id: 'research', status: '진행중', focus: '영상 AI 연간 요금 비교표 정리' },
      { id: 'brief', status: '대기', focus: '토요일 아침 브리핑 발송 완료' },
      { id: 'life', status: '검토', focus: '태윤이 겨울 외투 사이즈 확인' }
    ];

    const tasks = [
      { id: 't-c1', part: 'content', title: '야마나시현 맛집 편 초안 다듬기', status: '진행중', at: minutesAgo(40) },
      { id: 't-c2', part: 'content', title: '토요 AI 프롬프트 편 임시저장', status: '대기', at: minutesAgo(95) },
      { id: 't-c3', part: 'content', title: '블로그 소개글 로고 시안 정리', status: '완료', at: minutesAgo(320), doneAt: minutesAgo(300) },
      { id: 't-r1', part: 'research', title: '영상 AI 연간 결제 비교표 정리', status: '진행중', at: minutesAgo(25) },
      { id: 't-r2', part: 'research', title: '고야드 일본 구매 실차액 계산', status: '완료', at: minutesAgo(1200), doneAt: minutesAgo(1180) },
      { id: 't-r3', part: 'research', title: '체험단 후보 3곳 추리기', status: '대기', at: minutesAgo(200) },
      { id: 't-b1', part: 'brief', title: '토요일 아침 브리핑 발송', status: '완료', at: minutesAgo(70), doneAt: minutesAgo(55) },
      { id: 't-b2', part: 'brief', title: '애드센스 심사 결과 확인', status: '대기', at: minutesAgo(180) },
      { id: 't-l1', part: 'life', title: '태윤이 겨울 외투 120 사이즈 주문', status: '검토', at: minutesAgo(70) },
      { id: 't-l2', part: 'life', title: '주말 가족 일정 정리', status: '진행중', at: minutesAgo(30) }
    ];

    const notes = [
      { id: 'n-1', text: '다음 주 연재 순서: 야마나시 맛집 → AI 프롬프트 → 후쿠이 사케', at: minutesAgo(300), updatedAt: minutesAgo(300) },
      { id: 'n-2', text: '파트 회의는 매일 오전 9시, 10분.\n안건은 전날 저녁까지 올리기.', at: minutesAgo(1500), updatedAt: minutesAgo(1500) }
    ];

    const activity = [
      { id: 'a-1', kind: 'system', actor: '시스템', text: '워크스페이스가 열렸습니다', at: minutesAgo(900) },
      { id: 'a-2', kind: 'note', actor: 'Kingland', text: '메모 추가 — "다음 주 연재 순서"', at: minutesAgo(300) },
      { id: 'a-3', kind: 'task', actor: '브리핑', text: '"토요일 아침 브리핑 발송" 완료', at: minutesAgo(55) },
      { id: 'a-4', kind: 'task', actor: '콘텐츠', text: '"야마나시현 맛집 편 초안 다듬기" 진행 중', at: minutesAgo(40) },
      { id: 'a-5', kind: 'chat', actor: '생활관리', text: '대회의실에 메시지 1건', at: minutesAgo(21) }
    ];

    return normalize({
      version: 1,
      meta: { updatedAt: nowISO(), officeName: 'Kingland Office' },
      rooms: rooms,
      messages: messages,
      agents: agents,
      tasks: tasks,
      notes: notes,
      activity: activity
    });
  }

  /* ------------------------------------------------------------------ *
   * 정규화 (RTDB 객체 <-> 배열)
   * ------------------------------------------------------------------ */

  function listOf(obj) {
    if (!obj) return [];
    if (Array.isArray(obj)) return obj.filter(Boolean).map(function (v, i) {
      if (!v.id) v.id = 'x' + i;
      return v;
    });
    return Object.keys(obj).map(function (k) {
      const v = obj[k] || {};
      if (!v.id) v.id = k;
      return v;
    });
  }

  function normalize(raw) {
    const s = raw || {};
    const rooms = listOf(s.rooms).sort(function (a, b) { return (a.order || 99) - (b.order || 99); });
    const messages = {};
    rooms.forEach(function (r) { messages[r.id] = []; });
    const rawMsgs = s.messages || {};
    Object.keys(rawMsgs).forEach(function (rid) {
      messages[rid] = listOf(rawMsgs[rid]).sort(function (a, b) {
        return new Date(a.at || 0) - new Date(b.at || 0);
      });
    });
    return {
      version: 1,
      meta: s.meta || {},
      rooms: rooms,
      messages: messages,
      agents: listOf(s.agents),
      tasks: listOf(s.tasks),
      notes: listOf(s.notes).sort(function (a, b) { return new Date(b.updatedAt || b.at || 0) - new Date(a.updatedAt || a.at || 0); }),
      activity: listOf(s.activity).sort(function (a, b) { return new Date(b.at || 0) - new Date(a.at || 0); })
    };
  }

  function toObj(arr) {
    const out = {};
    arr.forEach(function (item) { out[item.id] = item; });
    return out;
  }

  function denormalize(s) {
    const msgs = {};
    Object.keys(s.messages || {}).forEach(function (rid) { msgs[rid] = toObj(s.messages[rid] || []); });
    return {
      meta: s.meta || {},
      rooms: toObj(s.rooms || []),
      messages: msgs,
      agents: toObj(s.agents || []),
      tasks: toObj(s.tasks || []),
      notes: toObj(s.notes || []),
      activity: toObj(s.activity || [])
    };
  }

  /* ------------------------------------------------------------------ *
   * 환경 설정(브라우저) 저장
   * ------------------------------------------------------------------ */

  function loadPrefs() {
    const def = { name: 'Kingland', motion: true, mode: 'demo', dbUrl: '' };
    try {
      const raw = localStorage.getItem(LS_PREFS);
      if (!raw) return def;
      return Object.assign(def, JSON.parse(raw));
    } catch (e) { return def; }
  }

  function savePrefs() {
    try { localStorage.setItem(LS_PREFS, JSON.stringify(prefs)); } catch (e) { /* 무시 */ }
  }

  /* ------------------------------------------------------------------ *
   * 데모 저장소 (localStorage + 다른 탭과 실시간 공유)
   * ------------------------------------------------------------------ */

  function loadDemoState() {
    try {
      const raw = localStorage.getItem(LS_STATE);
      if (raw) {
        const s = normalize(JSON.parse(raw));
        if (s.rooms.length) return s;
      }
    } catch (e) { /* 무시 */ }
    const fresh = seedState();
    try { localStorage.setItem(LS_STATE, JSON.stringify(fresh)); } catch (e) { /* 무시 */ }
    return fresh;
  }

  function saveDemoState() {
    try { localStorage.setItem(LS_STATE, JSON.stringify(state)); } catch (e) { /* 무시 */ }
    if (bc) { try { bc.postMessage({ t: 'state' }); } catch (e) { /* 무시 */ } }
  }

  function setupBroadcast() {
    if (typeof BroadcastChannel === 'function') {
      bc = new BroadcastChannel(BC_NAME);
      bc.onmessage = function (ev) {
        if (mode !== 'demo') return;
        if (!ev.data || ev.data.t !== 'state') return;
        state = loadDemoState();
        render();
      };
    }
    window.addEventListener('storage', function (ev) {
      if (mode !== 'demo') return;
      if (ev.key !== LS_STATE) return;
      state = loadDemoState();
      render();
    });
  }

  /* ------------------------------------------------------------------ *
   * Firebase REST
   * ------------------------------------------------------------------ */

  function normalizeDbUrl(input) {
    let text = String(input || '').trim();
    if (!text) return null;
    if (text.charAt(0) === '{') {
      try {
        const cfg = JSON.parse(text);
        text = cfg.databaseURL || cfg.databaseUrl || '';
      } catch (e) { return null; }
    }
    if (!text) return null;
    if (!/^https?:\/\//i.test(text)) return null;
    if (/console\.firebase\.google\.com/i.test(text)) {
      const err = new Error('CONSOLE_URL'); throw err;
    }
    let url;
    try { url = new URL(text); } catch (e) { return null; }
    const host = url.hostname.toLowerCase();
    if (!/firebaseio\.com$/.test(host) && !/firebasedatabase\.app$/.test(host)) {
      const err = new Error('NOT_FIREBASE'); throw err;
    }
    let path = url.pathname.replace(/\/+$/, '').replace(/\.json$/, '').replace(/\/office$/, '');
    return 'https://' + url.host + path;
  }

  async function fbFetch(path, opts) {
    opts = opts || {};
    const url = dbBase + '/office' + path + '.json';
    const controller = new AbortController();
    const timeout = setTimeout(function () { controller.abort(); }, opts.timeout || 9000);
    const init = { method: opts.method || 'GET', cache: 'no-store', signal: controller.signal };
    if (opts.body !== undefined) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(opts.body);
    }
    try {
      const res = await fetch(url, init);
      if (!res.ok) {
        const err = new Error('HTTP ' + res.status);
        err.status = res.status;
        throw err;
      }
      if (init.method === 'GET') return await res.json();
      const txt = await res.text();
      return txt ? JSON.parse(txt) : null;
    } finally {
      clearTimeout(timeout);
    }
  }

  function explainError(err) {
    if (!err) return '알 수 없는 오류가 발생했습니다.';
    if (err.message === 'CONSOLE_URL') return 'Firebase 콘솔 주소가 아니라, 데이터 탭에 표시되는 Realtime Database URL(…firebaseio.com 또는 …firebasedatabase.app)을 넣어 주세요.';
    if (err.message === 'NOT_FIREBASE') return 'Firebase Realtime Database 주소가 아닙니다. 예) https://my-office-default-rtdb.firebaseio.com';
    if (err.message === 'INVALID_URL') return 'URL 형식이 올바르지 않습니다. https:// 로 시작하는 주소를 넣어 주세요.';
    if (err.name === 'AbortError') return '응답이 없습니다. 네트워크와 URL을 확인해 주세요.';
    if (err.status === 401 || err.status === 403) return '권한이 없습니다. Realtime Database 규칙에서 .read/.write 를 허용했는지 확인해 주세요.';
    if (err.status === 404) return '데이터베이스를 찾을 수 없습니다. URL을 다시 확인해 주세요.';
    if (err.status === 429) return '요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.';
    if (err.name === 'TypeError') return '서버에 연결할 수 없습니다. 인터넷 연결과 URL을 확인해 주세요.';
    return '연결하지 못했습니다: ' + (err.message || '알 수 없는 오류');
  }

  function setSync(ok, err) {
    if (mode === 'demo') { sync = 'demo'; renderChrome(); return; }
    if (ok) { sync = 'live'; lastSyncAt = nowISO(); }
    else { sync = 'offline'; }
    renderChrome();
    if (err) toast(explainError(err));
  }

  async function refreshFromServer(force) {
    if (mode !== 'firebase' || !dbBase) return;
    if (polling) return;
    if (document.hidden && !force) return;
    polling = true;
    try {
      const raw = await fbFetch('', { timeout: 9000 });
      const next = normalize(raw);
      setSync(true);
      const sig = JSON.stringify(next);
      if (sig !== JSON.stringify(state)) {
        state = next;
        render();
      }
    } catch (err) {
      setSync(false, force ? err : null);
    } finally {
      polling = false;
    }
  }

  function scheduleRefresh(delay) {
    if (mode !== 'firebase') return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () { refreshFromServer(true); }, delay || 350);
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(function () { refreshFromServer(false); }, POLL_MS);
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  async function activateFirebase(input, silent) {
    const prev = { mode: mode, dbBase: dbBase, url: prefs.dbUrl };
    const setStatusText = function (kind, msg) {
      const el = $('#settingsStatus');
      if (!el) return;
      el.className = 'settings__status' + (kind ? ' is-' + kind : '');
      el.textContent = msg || '';
    };

    let base;
    try {
      base = normalizeDbUrl(input);
      if (!base) throw new Error('INVALID_URL');
    } catch (err) {
      setStatusText('error', explainError(err));
      return false;
    }

    dbBase = base;
    setStatusText('info', '연결 확인 중…');
    try {
      const existing = await fbFetch('', { timeout: 9000 });
      if (existing == null) {
        await fbFetch('', { method: 'PUT', body: denormalize(seedState()), timeout: 12000 });
      }
      const raw = await fbFetch('', { timeout: 9000 });
      mode = 'firebase';
      sync = 'live';
      lastSyncAt = nowISO();
      state = normalize(raw);
      prefs.mode = 'firebase';
      prefs.dbUrl = base;
      savePrefs();
      startPolling();
      setStatusText('ok', '연결되었습니다. 같은 URL을 넣은 사람과 실시간으로 함께 씁니다.');
      render();
      if (!silent) { toast('실시간 연결됨 · 이제 함께 편집됩니다'); closeModal('settings'); }
      return true;
    } catch (err) {
      // 새 연결에 실패해도 쓰고 있던 연결은 유지한다
      if (prev.mode === 'firebase' && prev.dbBase) {
        mode = 'firebase';
        dbBase = prev.dbBase;
        prefs.mode = 'firebase';
        prefs.dbUrl = prev.url;
        savePrefs();
        startPolling();
        refreshFromServer(true);
        setStatusText('error', explainError(err) + ' 기존 연결은 그대로 유지합니다.');
        return false;
      }
      mode = 'demo';
      sync = 'demo';
      dbBase = null;
      stopPolling();
      setStatusText('error', explainError(err));
      renderChrome();
      return false;
    }
  }

  function disconnectFirebase() {
    mode = 'demo';
    sync = 'demo';
    dbBase = null;
    stopPolling();
    prefs.mode = 'demo';
    prefs.dbUrl = '';
    savePrefs();
    state = loadDemoState();
    render();
    toast('데모 모드로 돌아왔습니다');
    closeModal('settings');
  }

  /* ------------------------------------------------------------------ *
   * 저장 동작 (데모/원격 공통)
   * ------------------------------------------------------------------ */

  function commit(mutator) {
    mutator(state);
    state.meta = state.meta || {};
    state.meta.updatedAt = nowISO();
    if (mode === 'demo') saveDemoState();
    render();
  }

  function logActivity(kind, actor, text) {
    const item = { id: uid('a'), kind: kind, actor: actor, text: text, at: nowISO() };
    state.activity = [item].concat(state.activity || []);
    if (mode === 'firebase' && dbBase) {
      fbFetch('/activity/' + item.id, { method: 'PUT', body: item }).catch(function () { /* 폴링이 복구 */ });
    }
  }

  function recomputeAgent(partId) {
    const agent = (state.agents || []).find(function (a) { return a.id === partId; });
    if (!agent) return;
    const list = (state.tasks || []).filter(function (t) { return t.part === partId; });
    if (!list.length) { agent.status = '대기'; return; }
    if (list.some(function (t) { return t.status === '검토'; })) agent.status = '검토';
    else if (list.some(function (t) { return t.status === '진행중'; })) agent.status = '진행중';
    else if (list.every(function (t) { return t.status === '완료'; })) agent.status = '완료';
    else agent.status = '대기';
    const top = list.find(function (t) { return t.status === '진행중' || t.status === '검토'; });
    if (top) agent.focus = top.title;
    if (mode === 'firebase' && dbBase) {
      fbFetch('/agents/' + partId, { method: 'PATCH', body: { status: agent.status, focus: agent.focus } }).catch(function () { /* 무시 */ });
    }
  }

  /* ------------------------------------------------------------------ *
   * 액션
   * ------------------------------------------------------------------ */

  function sendMessage(roomId, text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    const msg = { id: uid('m'), author: prefs.name || '나', text: clean.slice(0, 1000), at: nowISO() };
    commit(function (s) {
      if (!s.messages[roomId]) s.messages[roomId] = [];
      s.messages[roomId].push(msg);
      logActivity('chat', msg.author, roomLabel(roomId) + '에 메시지 1건');
    });
    seenAt[roomId] = nowISO();
    if (mode === 'firebase' && dbBase) {
      fbFetch('/messages/' + roomId + '/' + msg.id, { method: 'PUT', body: msg })
        .then(function () { scheduleRefresh(250); })
        .catch(function (err) {
          state.messages[roomId] = (state.messages[roomId] || []).filter(function (m) { return m.id !== msg.id; });
          render();
          toast(explainError(err));
        });
    }
    const box = $('#msgInput');
    if (box) { box.value = ''; box.focus(); }
  }

  function createRoom(name, subtitle) {
    const room = {
      id: uid('r'),
      name: name.slice(0, 40),
      subtitle: (subtitle || '합동 회의').slice(0, 60),
      emoji: '💬',
      kind: 'peer',
      order: (state.rooms || []).length + 1,
      demo: false,
      createdAt: nowISO()
    };
    commit(function (s) {
      s.rooms.push(room);
      if (!s.messages[room.id]) s.messages[room.id] = [];
      logActivity('room', prefs.name || '나', room.name + ' 회의실을 열었습니다');
    });
    if (mode === 'firebase' && dbBase) {
      fbFetch('/rooms/' + room.id, { method: 'PUT', body: room }).catch(function () { /* 무시 */ });
    }
    openRoom(room.id);
    toast('새 회의실을 열었습니다');
  }

  function setTaskStatus(taskId, status) {
    const task = (state.tasks || []).find(function (t) { return t.id === taskId; });
    if (!task) return;
    task.status = status;
    task.updatedAt = nowISO();
    if (status === '완료') task.doneAt = nowISO();
    else delete task.doneAt;
    const part = PARTS.find(function (p) { return p.id === task.part; });
    commit(function () {
      recomputeAgent(task.part);
      logActivity('task', part ? part.name : '작업실', '"' + task.title + '" ' + status);
    });
    if (mode === 'firebase' && dbBase) {
      fbFetch('/tasks/' + task.id, { method: 'PUT', body: task }).catch(function () { /* 무시 */ });
    }
  }

  function addTask(partId, title) {
    const clean = String(title || '').trim();
    if (!clean) return;
    const task = { id: uid('t'), part: partId, title: clean.slice(0, 120), status: '대기', at: nowISO() };
    commit(function (s) {
      s.tasks.push(task);
      recomputeAgent(partId);
      const part = PARTS.find(function (p) { return p.id === partId; });
      logActivity('task', part ? part.name : '작업실', '"' + task.title + '" 추가');
    });
    if (mode === 'firebase' && dbBase) {
      fbFetch('/tasks/' + task.id, { method: 'PUT', body: task }).catch(function () { /* 무시 */ });
    }
  }

  function deleteTask(taskId) {
    const task = (state.tasks || []).find(function (t) { return t.id === taskId; });
    if (!task) return;
    commit(function (s) {
      s.tasks = s.tasks.filter(function (t) { return t.id !== taskId; });
      recomputeAgent(task.part);
      logActivity('task', '작업실', '"' + task.title + '" 삭제');
    });
    if (mode === 'firebase' && dbBase) {
      fbFetch('/tasks/' + taskId, { method: 'DELETE' }).catch(function () { /* 무시 */ });
    }
  }

  function addNote(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    const note = { id: uid('n'), text: clean.slice(0, 2000), at: nowISO(), updatedAt: nowISO() };
    commit(function (s) {
      s.notes.unshift(note);
      logActivity('note', prefs.name || '나', '메모 추가 — "' + clamp(clean, 24) + '"');
    });
    if (mode === 'firebase' && dbBase) {
      fbFetch('/notes/' + note.id, { method: 'PUT', body: note }).catch(function (err) { toast(explainError(err)); });
    }
  }

  function updateNote(id, text) {
    const note = (state.notes || []).find(function (n) { return n.id === id; });
    if (!note) return;
    const clean = String(text || '').trim();
    if (!clean) { toast('내용을 입력해 주세요'); return; }
    note.text = clean.slice(0, 2000);
    note.updatedAt = nowISO();
    commit(function () {
      logActivity('note', prefs.name || '나', '메모 수정 — "' + clamp(clean, 24) + '"');
    });
    if (mode === 'firebase' && dbBase) {
      fbFetch('/notes/' + id, { method: 'PATCH', body: { text: note.text, updatedAt: note.updatedAt } }).catch(function () { /* 무시 */ });
    }
    toast('메모를 저장했습니다');
  }

  function deleteNote(id) {
    const note = (state.notes || []).find(function (n) { return n.id === id; });
    if (!note) return;
    commit(function (s) {
      s.notes = s.notes.filter(function (n) { return n.id !== id; });
      logActivity('note', prefs.name || '나', '메모 삭제 — "' + clamp(note.text, 24) + '"');
    });
    if (mode === 'firebase' && dbBase) {
      fbFetch('/notes/' + id, { method: 'DELETE' }).catch(function () { /* 무시 */ });
    }
    toast('메모를 삭제했습니다');
  }

  function setMotion(on) {
    prefs.motion = !!on;
    savePrefs();
    document.documentElement.classList.toggle('no-motion', !prefs.motion);
    renderChrome();
  }

  /* ------------------------------------------------------------------ *
   * 조회 헬퍼
   * ------------------------------------------------------------------ */

  function roomById(id) { return (state.rooms || []).find(function (r) { return r.id === id; }); }
  function roomLabel(id) { const r = roomById(id); return r ? r.name : '회의실'; }
  function agentByPart(partId) { return (state.agents || []).find(function (a) { return a.id === partId; }); }
  function partMeta(id) { return PARTS.find(function (p) { return p.id === id; }) || { id: id, name: id, emoji: '🤖' }; }
  function tasksOf(partId) {
    return (state.tasks || []).filter(function (t) { return t.part === partId; })
      .sort(function (a, b) { return new Date(b.at) - new Date(a.at); });
  }
  function lastMessage(roomId) {
    const arr = (state.messages && state.messages[roomId]) || [];
    return arr.length ? arr[arr.length - 1] : null;
  }
  function messagesToday(roomId) {
    const arr = (state.messages && state.messages[roomId]) || [];
    return arr.filter(function (m) { return isToday(m.at); });
  }
  function pill(status) {
    return '<span class="pill pill--' + (STATUS_CLASS[status] || 'wait') + '"><span class="pill__dot"></span>' + esc(status) + '</span>';
  }
  function statusClass(status) {
    if (status === '진행중') return '';
    if (status === '검토') return 'is-amber';
    return 'is-gray';
  }

  /* ------------------------------------------------------------------ *
   * 렌더 — 공통
   * ------------------------------------------------------------------ */

  function render() {
    renderChrome();
    renderOffice();
    renderStaff();
    renderRooms();
    renderChat();
    renderBoard();
    renderStatus();
    renderNotes();
  }

  function renderChrome() {
    const agents = state.agents || [];
    const active = agents.filter(function (a) { return a.status !== '대기'; });
    const working = agents.filter(function (a) { return a.status === '진행중' || a.status === '검토'; });
    const title = working.length
      ? '대표님, ' + working.length + '개 파트가 작업 중이에요'
      : '대표님, ' + agents.length + '개 파트가 대기 중이에요';
    $('#heroTitle').textContent = title;
    $('#chipParts').textContent = '가동 ' + active.length + '파트';

    const syncChip = $('#chipSync');
    const syncLabel = $('#chipSyncLabel');
    const dot = syncChip.querySelector('.chip__dot');
    dot.className = 'chip__dot';
    if (sync === 'live') {
      syncLabel.textContent = lastSyncAt ? '실시간 동기화 · ' + fmtRel(lastSyncAt) : '실시간 동기화';
      dot.classList.add('is-green');
    } else if (sync === 'offline') {
      syncLabel.textContent = '연결 끊김 · 재시도 중';
      dot.classList.add('is-red');
    } else {
      syncLabel.textContent = '데모 모드 · 로컬 저장';
      dot.classList.add('is-amber');
    }

    const badge = $('#liveBadge');
    const label = $('#liveLabel');
    badge.classList.remove('is-demo', 'is-off');
    if (sync === 'live') { label.textContent = 'LIVE'; badge.title = '실시간 연결됨'; }
    else if (sync === 'offline') { label.textContent = 'OFF'; badge.classList.add('is-off'); badge.title = '연결이 끊겼습니다'; }
    else { label.textContent = 'DEMO'; badge.classList.add('is-demo'); badge.title = '데모 모드 · 이 브라우저에만 저장됩니다'; }

    const toggle = $('#motionToggle');
    toggle.classList.toggle('is-on', !!prefs.motion);
    toggle.classList.toggle('is-off', !prefs.motion);
    toggle.setAttribute('aria-pressed', String(!!prefs.motion));
    $('#motionLabel').textContent = prefs.motion ? '모션 ON' : '모션 OFF';

    const hint = $('#modeHint');
    hint.textContent = mode === 'demo'
      ? '데모 모드 · 이 브라우저에만 저장됩니다 (다른 탭과는 실시간 공유)'
      : sync === 'live'
        ? '실시간 동기화 중 · ' + (prefs.name || '나') + '(으)로 참여 중'
        : '연결이 끊겼습니다 · 자동으로 다시 시도합니다';

    $('#statusDate').textContent = todayLabel();
  }

  function renderOffice() {
    const pins = $('#pins');
    pins.innerHTML = ZONES.map(function (z) {
      let status = '대기';
      if (z.kind === 'part') {
        const a = agentByPart(z.part);
        status = a ? a.status : '대기';
      } else if (z.kind === 'room') {
        const last = lastMessage(z.roomId);
        status = last && isToday(last.at) ? '진행중' : '대기';
      } else if (z.kind === 'command') {
        status = (state.agents || []).some(function (a) { return a.status === '진행중' || a.status === '검토'; }) ? '진행중' : '대기';
      } else {
        status = '대기';
      }
      return '<button class="pin ' + statusClass(status) + (z.left ? ' is-left' : '') + '" type="button" ' +
        'data-zone="' + z.id + '" style="left:' + z.x + '%;top:' + z.y + '%" ' +
        'aria-label="' + esc(z.label) + ' 최근 현황 보기">' +
        '<span class="pin__dot"></span>' + esc(z.label) + '</button>';
    }).join('');
  }

  function renderStaff() {
    $('#staffList').innerHTML = PARTS.map(function (p) {
      const a = agentByPart(p.id) || { status: '대기', focus: '' };
      return '<button class="staffcard" type="button" data-part="' + p.id + '">' +
        '<span class="staffcard__avatar" aria-hidden="true">' + p.emoji + '</span>' +
        '<span class="staffcard__name">' + esc(p.name) + '</span>' +
        pill(a.status) +
        '<span class="staffcard__state">' + esc(clamp(a.focus || '대기 중', 18)) + '</span>' +
        '</button>';
    }).join('');
  }

  /* ------------------------------------------------------------------ *
   * 렌더 — 회의실
   * ------------------------------------------------------------------ */

  function renderRooms() {
    // 읽지 않은 메시지 계산 (마지막으로 본 시각 이후)
    Object.keys(state.messages || {}).forEach(function (rid) {
      if (rid === activeRoomId) { unread[rid] = 0; return; }
      const base = seenAt[rid];
      if (!base) { unread[rid] = 0; return; }
      const count = (state.messages[rid] || []).filter(function (m) {
        return m.kind !== 'sys' && new Date(m.at).getTime() > new Date(base).getTime();
      }).length;
      unread[rid] = count > 0 ? count : 0;
    });

    const rooms = (state.rooms || []).slice().sort(function (a, b) {
      const la = lastMessage(a.id), lb = lastMessage(b.id);
      const ta = la ? new Date(la.at).getTime() : 0;
      const tb = lb ? new Date(lb.at).getTime() : 0;
      if (ta !== tb) return tb - ta;
      return (a.order || 99) - (b.order || 99);
    });

    $('#roomList').innerHTML = rooms.map(function (r) {
      const last = lastMessage(r.id);
      const isActive = r.id === activeRoomId;
      const count = (mode === 'demo' && r.demo) ? '<span class="tag">예시</span>' : '';
      return '<button class="roomitem' + (isActive ? ' is-active' : '') + '" type="button" data-room="' + esc(r.id) + '">' +
        '<span class="roomitem__avatar" aria-hidden="true">' + esc(r.emoji || '💬') + '</span>' +
        '<span class="roomitem__main">' +
          '<span class="roomitem__name">' + esc(r.name) + count + '</span>' +
          '<span class="roomitem__sub">' + esc(last && !last.kind ? last.author + ': ' + last.text : (r.subtitle || '')) + '</span>' +
        '</span>' +
        '<span class="roomitem__meta">' +
          '<span>' + (last ? fmtRel(last.at) : '새 방') + '</span>' +
          (unread[r.id] ? '<span class="unread">' + unread[r.id] + '</span>' : '') +
        '</span>' +
        '</button>';
    }).join('');
  }

  function renderChat() {
    const room = roomById(activeRoomId) || (state.rooms || [])[0];
    if (!room) return;
    if (room.id !== activeRoomId) activeRoomId = room.id;

    $('#chatName').textContent = room.name;
    $('#chatSub').textContent = room.subtitle || '합동 회의';

    const list = $('#msgList');
    const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    const arr = (state.messages && state.messages[room.id]) || [];
    const sig = room.id + '|' + arr.length + '|' + (arr.length ? arr[arr.length - 1].id : '');

    if (sig !== chatSig || list.dataset.room !== room.id) {
      list.dataset.room = room.id;
      list.innerHTML = arr.map(function (m) {
        if (m.kind === 'sys') return '<div class="msg--sys">' + esc(m.text) + '</div>';
        const mine = m.author === (prefs.name || '나');
        return '<div class="msg' + (mine ? ' is-mine' : '') + '">' +
          (mine ? '' : '<span class="msg__who">' + esc(m.author) + '</span>') +
          '<div class="msg__bubble">' + esc(m.text) + '</div>' +
          '<span class="msg__time">' + fmtClock(m.at) + '</span>' +
          '</div>';
      }).join('') || '<p class="empty">아직 대화가 없습니다. 먼저 인사해 보세요.</p>';
      chatSig = sig;
    }

    if (stick || !list.dataset.scrolled) {
      list.scrollTop = list.scrollHeight;
      if (!list.dataset.scrolled) list.dataset.scrolled = '1';
    }
    seenAt[room.id] = nowISO();
    unread[room.id] = 0;
  }

  function openRoom(roomId) {
    activeRoomId = roomId;
    seenAt[roomId] = nowISO();
    unread[roomId] = 0;
    document.body.classList.add('chat-open');
    chatSig = '';
    const list = $('#msgList');
    if (list) delete list.dataset.scrolled;
    renderRooms();
    renderChat();
    setTab('meeting');
    scrollChatToBottom();
  }

  function scrollChatToBottom() {
    const list = $('#msgList');
    if (!list) return;
    requestAnimationFrame(function () { list.scrollTop = list.scrollHeight; });
  }

  /* ------------------------------------------------------------------ *
   * 렌더 — 작업실
   * ------------------------------------------------------------------ */

  function renderBoard() {
    const board = $('#taskBoard');
    // 입력 중인 '작업 추가' 내용 보존
    const typed = {};
    $$('.addtask input', board).forEach(function (inp) {
      const form = inp.closest('.addtask');
      if (form && inp.value) typed[form.dataset.add] = inp.value;
    });

    board.innerHTML = PARTS.map(function (p) {
      const a = agentByPart(p.id) || { status: '대기', focus: '' };
      const list = tasksOf(p.id);
      const doneCount = list.filter(function (t) { return t.status === '완료'; }).length;
      const rows = list.map(function (t) {
        return '<li class="taskrow" data-task="' + esc(t.id) + '">' +
          '<span class="taskrow__title' + (t.status === '완료' ? ' is-done' : '') + '">' + esc(t.title) + '</span>' +
          '<button class="pillbtn" type="button" data-cycle="' + esc(t.id) + '" title="다음 상태로">' + pill(t.status) + '</button>' +
          '<button class="chipbtn chipbtn--danger" type="button" data-del-task="' + esc(t.id) + '" title="삭제" aria-label="' + esc(t.title) + ' 삭제">✕</button>' +
          '</li>';
      }).join('');

      return '<article class="taskcard">' +
        '<header class="taskcard__head">' +
          '<span class="taskcard__avatar" aria-hidden="true">' + p.emoji + '</span>' +
          '<span class="taskcard__title"><strong>' + esc(p.name) + '</strong><span class="taskcard__count">작업 ' + list.length + '건 · 완료 ' + doneCount + '건</span></span>' +
          pill(a.status) +
        '</header>' +
        '<p class="taskcard__focus"><b>지금 하는 일</b><br>' + esc(a.focus || '—') + '</p>' +
        '<ul class="tasklist">' + (rows || '<li class="taskrow"><span class="taskrow__title">아직 작업이 없습니다</span></li>') + '</ul>' +
        '<form class="addtask" data-add="' + p.id + '">' +
          '<input type="text" placeholder="작업 추가" maxlength="120" aria-label="' + esc(p.name) + ' 작업 추가">' +
          '<button type="submit">추가</button>' +
        '</form>' +
        '</article>';
    }).join('');

    Object.keys(typed).forEach(function (part) {
      const inp = $('.addtask[data-add="' + part + '"] input', board);
      if (inp) inp.value = typed[part];
    });
  }

  /* ------------------------------------------------------------------ *
   * 렌더 — 현황
   * ------------------------------------------------------------------ */

  function renderStatus() {
    const tasks = state.tasks || [];
    const doing = tasks.filter(function (t) { return t.status === '진행중' || t.status === '검토'; }).length;
    const doneToday = tasks.filter(function (t) { return t.status === '완료' && t.doneAt && isToday(t.doneAt); }).length;
    const msgToday = Object.keys(state.messages || {}).reduce(function (sum, rid) {
      return sum + messagesToday(rid).filter(function (m) { return m.kind !== 'sys'; }).length;
    }, 0);
    const notes = (state.notes || []).length;

    const cards = [
      { label: '진행 중 작업', value: doing, unit: '건', sub: '검토 포함' },
      { label: '오늘 완료', value: doneToday, unit: '건', sub: '작업실 기준' },
      { label: '오늘 회의 메시지', value: msgToday, unit: '건', sub: Object.keys(state.messages || {}).length + '개 방' },
      { label: '메모', value: notes, unit: '개', sub: '내 공간에 저장' }
    ];
    $('#metrics').innerHTML = cards.map(function (c) {
      return '<div class="metric">' +
        '<div class="metric__label">' + esc(c.label) + '</div>' +
        '<div class="metric__value">' + c.value + '<small>' + c.unit + '</small></div>' +
        '<div class="metric__sub">' + esc(c.sub) + '</div>' +
        '</div>';
    }).join('');

    const color = { task: 'is-blue', note: 'is-violet', chat: 'is-green', system: '', room: 'is-amber' };
    const items = (state.activity || []).slice(0, 12);
    $('#timeline').innerHTML = items.length ? items.map(function (a) {
      return '<li class="tl">' +
        '<span class="tl__dot ' + (color[a.kind] || '') + '"></span>' +
        '<span class="tl__body">' +
          '<span class="tl__text">' + esc(a.text) + '</span>' +
          '<span class="tl__meta">' + esc(a.actor || '') + '</span>' +
        '</span>' +
        '<span class="tl__time">' + fmtRel(a.at) + '</span>' +
        '</li>';
    }).join('') : '<li class="empty">아직 활동 기록이 없습니다.</li>';
  }

  /* ------------------------------------------------------------------ *
   * 렌더 — 메모
   * ------------------------------------------------------------------ */

  function renderNotes() {
    const notes = state.notes || [];
    // 편집 중인 메모는 다시 그리지 않는다(입력 보존)
    if (editingNote && $('[data-edit-input="' + editingNote + '"]')) {
      $('#memoHint').textContent = notes.length ? notes.length + '개의 메모' : '자유롭게 적어 두세요';
      return;
    }
    $('#memoHint').textContent = notes.length ? notes.length + '개의 메모' : '자유롭게 적어 두세요';
    $('#noteList').innerHTML = notes.length ? notes.map(function (n) {
      const editing = editingNote === n.id;
      const body = editing
        ? '<textarea data-edit-input="' + esc(n.id) + '" maxlength="2000">' + esc(n.text) + '</textarea>'
        : '<p class="note__text">' + esc(n.text) + '</p>';
      const actions = editing
        ? '<span class="note__actions">' +
            '<button class="chipbtn" type="button" data-cancel-note="' + esc(n.id) + '">취소</button>' +
            '<button class="chipbtn" type="button" data-save-note="' + esc(n.id) + '">저장</button>' +
          '</span>'
        : '<span class="note__actions">' +
            '<button class="chipbtn" type="button" data-edit-note="' + esc(n.id) + '">수정</button>' +
            '<button class="chipbtn chipbtn--danger" type="button" data-del-note="' + esc(n.id) + '">삭제</button>' +
          '</span>';
      return '<article class="note" data-note="' + esc(n.id) + '">' + body +
        '<footer class="note__foot"><span>' + esc(fmtDateTime(n.updatedAt || n.at)) + '</span>' + actions + '</footer>' +
        '</article>';
    }).join('') : '<p class="empty">첫 메모를 남겨 보세요.</p>';
  }

  /* ------------------------------------------------------------------ *
   * 시트(공간·담당자 상세)
   * ------------------------------------------------------------------ */

  function sheetHead(emoji, title, sub, status) {
    return '<div class="sheet-head">' +
      '<span class="sheet-head__avatar" aria-hidden="true">' + emoji + '</span>' +
      '<span class="sheet-head__text"><strong>' + esc(title) + '</strong><span>' + esc(sub) + '</span></span>' +
      (status ? pill(status) : '') +
      '<button class="iconbtn iconbtn--ghost sheet-close" type="button" data-close="sheet" aria-label="닫기">✕</button>' +
      '</div>';
  }

  function openPartSheet(partId) {
    const p = partMeta(partId);
    const a = agentByPart(partId) || { status: '대기', focus: '' };
    const list = tasksOf(partId).slice(0, 4);
    const rows = list.map(function (t) {
      return '<div class="sheet-row"><span class="sheet-row__time">' + fmtRel(t.updatedAt || t.at) + '</span>' +
        '<span style="flex:1">' + esc(t.title) + '</span>' + pill(t.status) + '</div>';
    }).join('');
    const html = sheetHead(p.emoji, p.name, '담당 파트 · ' + (a.status === '대기' ? '대기 중' : a.status), a.status) +
      '<section class="sheet-section"><h4>지금 하는 일</h4><div class="sheet-quote">' + esc(a.focus || '—') + '</div></section>' +
      '<section class="sheet-section"><h4>최근 진행 현황</h4>' + (rows || '<p class="empty">등록된 작업이 없습니다.</p>') + '</section>' +
      '<div class="sheet-actions">' +
        '<button class="btn" type="button" data-go="work">작업실에서 보기</button>' +
        '<button class="btn btn--ghost" type="button" data-open-room="all">회의실에서 이야기</button>' +
      '</div>';
    openSheet(html);
  }

  function openRoomSheet(roomId) {
    const room = roomById(roomId);
    if (!room) return;
    const arr = ((state.messages && state.messages[roomId]) || []).filter(function (m) { return m.kind !== 'sys'; }).slice(-3);
    const rows = arr.map(function (m) {
      return '<div class="sheet-quote"><b>' + esc(m.author) + ' · ' + fmtRel(m.at) + '</b>' + esc(m.text) + '</div>';
    }).join('');
    const html = sheetHead(room.emoji || '🪑', room.name, room.subtitle || '합동 회의', null) +
      '<section class="sheet-section"><h4>최근 대화</h4>' + (rows || '<p class="empty">아직 대화가 없습니다.</p>') + '</section>' +
      '<div class="sheet-actions"><button class="btn" type="button" data-open-room="' + esc(roomId) + '">회의실 열기</button></div>';
    openSheet(html);
  }

  function openCommandSheet() {
    const tasks = state.tasks || [];
    const doing = tasks.filter(function (t) { return t.status === '진행중' || t.status === '검토'; }).length;
    const doneToday = tasks.filter(function (t) { return t.status === '완료' && t.doneAt && isToday(t.doneAt); }).length;
    const rows = (state.activity || []).slice(0, 4).map(function (a) {
      return '<div class="sheet-row"><span class="sheet-row__time">' + fmtRel(a.at) + '</span><span style="flex:1">' + esc(a.text) + '</span></div>';
    }).join('');
    const html = sheetHead('🧭', '지휘실', '대표 데스크 · 전체 지휘', null) +
      '<section class="sheet-section"><h4>오늘</h4>' +
        '<div class="sheet-quote">진행 중 <b style="display:inline">' + doing + '건</b> · 오늘 완료 <b style="display:inline">' + doneToday + '건</b><br>' +
        (state.agents || []).filter(function (a) { return a.status !== '대기'; }).map(function (a) { return partMeta(a.id).name + ' ' + a.status; }).join(' · ') +
        '</div></section>' +
      '<section class="sheet-section"><h4>최근 활동</h4>' + (rows || '<p class="empty">기록이 없습니다.</p>') + '</section>' +
      '<div class="sheet-actions"><button class="btn" type="button" data-go="status">현황판 열기</button></div>';
    openSheet(html);
  }

  function openLoungeSheet() {
    const notes = (state.notes || []).slice(0, 2).map(function (n) {
      return '<div class="sheet-quote"><b>메모 · ' + fmtRel(n.updatedAt || n.at) + '</b>' + esc(clamp(n.text, 90)) + '</div>';
    }).join('');
    const html = sheetHead('🛋️', '라운지', '쉬어 가는 자리 · 잡담과 메모', null) +
      '<section class="sheet-section"><h4>최근 메모</h4>' + (notes || '<p class="empty">메모가 없습니다.</p>') + '</section>' +
      '<div class="sheet-actions">' +
        '<button class="btn" type="button" data-go="memo">메모 쓰기</button>' +
        '<button class="btn btn--ghost" type="button" data-open-room="joint">합동 작업방</button>' +
      '</div>';
    openSheet(html);
  }

  function openSheet(html) {
    $('#sheetContent').innerHTML = html;
    $('#sheet').hidden = false;
    document.body.style.overflow = 'hidden';
    const body = $('#sheet .sheet__body');
    if (body) body.focus();
  }

  function closeSheet() {
    if ($('#sheet').hidden) return;
    $('#sheet').hidden = true;
    document.body.style.overflow = '';
  }

  function openZone(zoneId) {
    const z = ZONES.find(function (x) { return x.id === zoneId; });
    if (!z) return;
    if (z.kind === 'part') openPartSheet(z.part);
    else if (z.kind === 'room') openRoomSheet(z.roomId);
    else if (z.kind === 'command') openCommandSheet();
    else openLoungeSheet();
  }

  /* ------------------------------------------------------------------ *
   * 모달
   * ------------------------------------------------------------------ */

  function openModal(id) {
    const el = $('#' + id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    if (id === 'settings') fillSettings();
    const body = el.querySelector('.modal__body');
    if (body) body.focus();
  }

  function closeModal(id) {
    const el = $('#' + id);
    if (!el || el.hidden) return;
    el.hidden = true;
    document.body.style.overflow = '';
  }

  function fillSettings() {
    $('#myName').value = prefs.name || '';
    $('#dbUrl').value = prefs.dbUrl || '';
    setSettingsMode(mode === 'firebase' ? 'firebase' : (prefs.mode === 'firebase' ? 'firebase' : 'demo'));
    const el = $('#settingsStatus');
    el.className = 'settings__status';
    el.textContent = '';
    const dis = $('#disconnectBtn');
    if (dis) dis.hidden = mode !== 'firebase';
    const reset = $('#resetBtn');
    if (reset) reset.hidden = mode !== 'demo';
    if (mode === 'firebase') {
      el.className = 'settings__status is-ok';
      el.textContent = '연결됨 · ' + dbBase;
    }
  }

  function setSettingsMode(m) {
    $$('.segmented__opt').forEach(function (b) {
      const on = b.dataset.mode === m;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', String(on));
    });
    $('#dbField').classList.toggle('is-hidden', m !== 'firebase');
  }

  /* ------------------------------------------------------------------ *
   * 탭
   * ------------------------------------------------------------------ */

  function setTab(name, push) {
    view = name;
    $$('.tab').forEach(function (b) {
      const on = b.dataset.tab === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    $$('.panel').forEach(function (p) {
      const on = p.id === 'panel-' + name;
      p.classList.toggle('is-active', on);
      p.hidden = !on;
    });
    if (name !== 'meeting') document.body.classList.remove('chat-open');
    if (push !== false && history.replaceState) {
      try { history.replaceState(null, '', '#' + name); } catch (e) { /* 무시 */ }
    }
    if (name === 'meeting') { renderRooms(); renderChat(); scrollChatToBottom(); }
    if (name === 'status') renderStatus();
    if (name === 'memo') renderNotes();
  }

  /* ------------------------------------------------------------------ *
   * 이벤트
   * ------------------------------------------------------------------ */

  function wireEvents() {
    document.addEventListener('click', function (ev) {
      const tab = ev.target.closest('.tab');
      if (tab) { setTab(tab.dataset.tab); return; }

      const pin = ev.target.closest('.pin');
      if (pin) { openZone(pin.dataset.zone); return; }

      const staff = ev.target.closest('.staffcard');
      if (staff) { openPartSheet(staff.dataset.part); return; }

      const roomItem = ev.target.closest('.roomitem');
      if (roomItem) { openRoom(roomItem.dataset.room); return; }

      if (ev.target.closest('#chatBack')) {
        document.body.classList.remove('chat-open');
        return;
      }

      const cycle = ev.target.closest('[data-cycle]');
      if (cycle) {
        const id = cycle.dataset.cycle;
        const task = (state.tasks || []).find(function (t) { return t.id === id; });
        if (task) {
          const next = STATUSES[(STATUSES.indexOf(task.status) + 1) % STATUSES.length];
          setTaskStatus(id, next);
        }
        return;
      }

      const delTask = ev.target.closest('[data-del-task]');
      if (delTask) { deleteTask(delTask.dataset.delTask); return; }

      const editNote = ev.target.closest('[data-edit-note]');
      if (editNote) {
        editingNote = editNote.dataset.editNote;
        renderNotes();
        const ta = $('[data-edit-input="' + editingNote + '"]');
        if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
        return;
      }

      const cancelNote = ev.target.closest('[data-cancel-note]');
      if (cancelNote) { editingNote = null; renderNotes(); return; }

      const saveNote = ev.target.closest('[data-save-note]');
      if (saveNote) {
        const id = saveNote.dataset.saveNote;
        const ta = $('[data-edit-input="' + id + '"]');
        editingNote = null;
        if (ta) updateNote(id, ta.value);
        renderNotes();
        return;
      }

      const delNote = ev.target.closest('[data-del-note]');
      if (delNote) {
        const id = delNote.dataset.delNote;
        if (window.confirm('이 메모를 삭제할까요?')) deleteNote(id);
        return;
      }

      const go = ev.target.closest('[data-go]');
      if (go) { closeSheet(); setTab(go.dataset.go); return; }

      const openRoomBtn = ev.target.closest('[data-open-room]');
      if (openRoomBtn) { closeSheet(); openRoom(openRoomBtn.dataset.openRoom); return; }

      const closer = ev.target.closest('[data-close]');
      if (closer) {
        const target = closer.dataset.close;
        if (target === 'sheet') closeSheet();
        else closeModal(target);
        return;
      }
    });

    // 탭 내부 폼(작업 추가) 제출
    document.addEventListener('submit', function (ev) {
      const form = ev.target;

      if (form.id === 'composer') {
        ev.preventDefault();
        sendMessage(activeRoomId, $('#msgInput').value);
        return;
      }

      if (form.id === 'noteForm') {
        ev.preventDefault();
        const box = $('#noteInput');
        if (!box.value.trim()) { box.focus(); toast('메모 내용을 입력해 주세요'); return; }
        addNote(box.value);
        box.value = '';
        $('#noteCount').textContent = '0 / 2000';
        return;
      }

      if (form.id === 'newRoomForm') {
        ev.preventDefault();
        const name = $('#roomName').value.trim();
        if (!name) { $('#roomName').focus(); return; }
        createRoom(name, $('#roomSub').value.trim());
        form.reset();
        closeModal('newRoom');
        return;
      }

      if (form.classList.contains('addtask')) {
        ev.preventDefault();
        const input = form.querySelector('input');
        addTask(form.dataset.add, input.value);
        input.value = '';
        return;
      }
    });

    $('#settingsBtn').addEventListener('click', function () { openModal('settings'); });
    $('#footSettings').addEventListener('click', function () { openModal('settings'); });
    $('#liveBadge').addEventListener('click', function () { openModal('settings'); });

    $('#motionToggle').addEventListener('click', function () { setMotion(!prefs.motion); });

    $('#noteInput').addEventListener('input', function (ev) {
      $('#noteCount').textContent = ev.target.value.length + ' / 2000';
    });

    $('#newRoomBtn').addEventListener('click', function () {
      openModal('newRoom');
      setTimeout(function () { $('#roomName').focus(); }, 60);
    });

    $('#msgInput').addEventListener('input', function (ev) {
      const btn = $('.sendbtn');
      if (btn) btn.disabled = !ev.target.value.trim();
    });

    $$('.segmented__opt').forEach(function (b) {
      b.addEventListener('click', function () {
        setSettingsMode(b.dataset.mode);
        if (b.dataset.mode === 'demo') {
          const el = $('#settingsStatus');
          el.className = 'settings__status is-info';
          el.textContent = '데모 모드에서는 이 브라우저에만 저장됩니다. 연결을 누르면 Firebase로 전환됩니다.';
        }
      });
    });

    $('#connectBtn').addEventListener('click', function () {
      const m = ($('.segmented__opt.is-active') || {}).dataset ? $('.segmented__opt.is-active').dataset.mode : 'demo';
      prefs.name = ($('#myName').value.trim() || 'Kingland').slice(0, 24);
      savePrefs();
      if (m === 'demo') {
        if (mode === 'firebase') disconnectFirebase();
        else { closeModal('settings'); toast('데모 모드로 저장했습니다'); render(); }
        return;
      }
      activateFirebase($('#dbUrl').value.trim());
    });

    $('#disconnectBtn').addEventListener('click', function () {
      disconnectFirebase();
    });

    $('#resetBtn').addEventListener('click', function () {
      if (!window.confirm('이 브라우저에 저장된 데모 데이터를 처음 상태로 돌릴까요? 원격 DB는 그대로 둘니다.')) return;
      try { localStorage.removeItem(LS_STATE); } catch (e) { /* 무시 */ }
      state = loadDemoState();
      closeModal('settings');
      render();
      toast('데모 데이터를 처음 상태로 돌렸습니다');
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (!$('#sheet').hidden) { closeSheet(); return; }
        if (!$('#settings').hidden) { closeModal('settings'); return; }
        if (!$('#newRoom').hidden) { closeModal('newRoom'); return; }
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshFromServer(true);
    });

    window.addEventListener('hashchange', function () {
      const name = (location.hash || '#office').slice(1);
      if (['office', 'meeting', 'work', 'status', 'memo'].indexOf(name) >= 0) setTab(name, false);
    });
  }

  /* ------------------------------------------------------------------ *
   * 시작
   * ------------------------------------------------------------------ */

  function init() {
    document.documentElement.classList.toggle('no-motion', !prefs.motion);
    state = loadDemoState();
    setupBroadcast();
    wireEvents();

    const sendBtn = $('.sendbtn');
    if (sendBtn) sendBtn.disabled = true;
    const stamp = nowISO();
    (state.rooms || []).forEach(function (r) { seenAt[r.id] = stamp; });

    const hash = (location.hash || '').slice(1);
    if (['office', 'meeting', 'work', 'status', 'memo'].indexOf(hash) >= 0) view = hash;
    if (!activeRoomId && state.rooms.length) activeRoomId = state.rooms[0].id;

    render();
    setTab(view, false);

    if (prefs.mode === 'firebase' && prefs.dbUrl) {
      activateFirebase(prefs.dbUrl, true);
    } else {
      sync = 'demo';
      renderChrome();
    }

    // 상대 시간 갱신
    setInterval(function () {
      if (document.hidden) return;
      renderChrome();
      if (view === 'meeting') renderRooms();
      if (view === 'status') renderStatus();
    }, 60000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
