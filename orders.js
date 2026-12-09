// 발주 내역 화면 — 날짜별 발주 목록 · 주문 내용 · 출력
// <body data-mode="partner">  orders.html : 로그인한 거래처가 자기 발주만 봐요 (읽기 전용)
// <body data-mode="admin">    admin.html  : 삼묘상점이 모든 발주를 보고 확인 완료 · 발송 완료(출고 반영)를 해요
(function () {
  "use strict";

  const D = window.OrderDoc;
  const API = window.OrderAPI;
  const ADMIN = document.body.dataset.mode === "admin";
  const KEY_STORE = "samyo-admin-key";
  const $ = (s) => document.querySelector(s);
  const on = (s, ev, fn) => { const el = $(s); if (el) el.addEventListener(ev, fn); };
  const { esc, won, num } = D;

  const state = { orders: [], sel: null, filter: "all", q: "", key: "" };
  if (ADMIN) try { state.key = sessionStorage.getItem(KEY_STORE) || ""; localStorage.removeItem(KEY_STORE); } catch {}
  const STATUS_TEXT = { new: "접수됨 · 확인 전", confirmed: "확인 완료", shipped: "발송 완료" };
  const ROW_TEXT = { new: "확인 전", confirmed: "확인 완료", shipped: "발송 완료" };
  const rowCls = (o) => (o.request ? "req" : ({ confirmed: "ok", shipped: "ship" })[o.status] || "new");
  const rowText = (o) => (o.request ? "수정 요청" : ROW_TEXT[o.status] || ROW_TEXT.new);
  const EDIT_KEY = "samyo-edit";

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2400);
  }
  window.toast = toast;

  // ---- 불러오기 ----
  async function load({ quiet } = {}) {
    if (ADMIN && !state.key) { openGate(); return; }
    const btn = $("#refresh");
    btn.disabled = true;
    try {
      const list = ADMIN ? await API.adminOrders(state.key) : await API.myOrders();
      state.orders = list.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      render();
      if (!quiet) toast(`발주 ${state.orders.length}건을 불러왔어요`);
      if (ADMIN) loadImages();
    } catch (err) {
      if (ADMIN && /관리자 키/.test(err.message)) { logout(true); openGate(err.message); }
      else toast(err.message);
    } finally { btn.disabled = false; }
  }

  // 관리자 화면: 삼묘오피스에서 동기화한 드라이브 사진 목록을 한 번 불러와 주문서에 써요
  // (GitHub images/ 폴더에 없는 새 상품도 사진이 보이도록). 거래처 화면은 로그인할 때 이미 받아요.
  let imagesLoaded = false;
  async function loadImages() {
    if (imagesLoaded || !state.key) return;
    imagesLoaded = true;
    try {
      const imgs = await API.catalogImages(state.key);
      const urls = {};
      for (const [sku, id] of Object.entries(imgs || {})) {
        if (/^[\w-]{10,}$/.test(String(id))) urls[sku] = `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w300`;
      }
      window.PRODUCT_IMAGE_URLS = Object.assign({}, window.PRODUCT_IMAGE_URLS || {}, urls);
      if (Object.keys(urls).length) render();
    } catch { imagesLoaded = false; }
  }

  // ---- 목록 ----
  function filtered() {
    const q = state.q.trim().toLowerCase();
    return state.orders.filter((o) =>
      // '확인 전'에는 수정 요청이 온 발주도 함께 보여요
      (state.filter === "all" || (o.status || "new") === state.filter || (state.filter === "new" && o.request)) &&
      (!q || [o.id, o.customer.company, o.customer.person, o.customer.phone].join(" ").toLowerCase().includes(q))
    );
  }

  function renderStats() {
    const st = (s) => state.orders.filter((o) => (o.status || "new") === s);
    if (ADMIN) {
      const today = D.dateKey(new Date().toISOString());
      const fresh = st("new");
      $("#statToday").textContent = `${state.orders.filter((o) => D.dateKey(o.createdAt) === today).length}건`;
      const reqs = state.orders.filter((o) => o.request).length;
      $("#statNew").textContent = `${fresh.length}건${reqs ? ` +요청 ${reqs}` : ""}`;
      $("#statAmount").textContent = won(fresh.reduce((a, o) => a + (o.totals.amount || 0), 0));
    } else {
      $("#statAll").textContent = `${state.orders.length}건`;
      $("#statWait").textContent = `${st("new").length + st("confirmed").length}건`;
      $("#statShip").textContent = `${st("shipped").length}건`;
    }
  }

  function render() {
    renderStats();
    const today = D.dateKey(new Date().toISOString());
    const list = filtered();
    const byDay = new Map();
    for (const o of list) {
      const k = D.dateKey(o.createdAt);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(o);
    }
    $("#orderList").innerHTML = list.length
      ? [...byDay.values()].map((items) => `
        <section class="day">
          <h3>${D.dateLabel(items[0].createdAt)}${D.dateKey(items[0].createdAt) === today ? ' <em>오늘</em>' : ""}
            <span>${items.length}건 · ${won(items.reduce((a, o) => a + (o.totals.amount || 0), 0))}</span></h3>
          ${items.map((o) => `
            <button type="button" class="row${state.pick ? (state.pick.has(o.id) ? " picked" : "") : state.sel === o.id ? " on" : ""}" data-id="${esc(o.id)}"${state.pick ? ` aria-pressed="${state.pick.has(o.id)}"` : ""}>
              ${state.pick ? `<span class="pick-box" aria-hidden="true"></span>` : `<span class="dot ${rowCls(o)}" aria-hidden="true"></span>`}
              <span class="who"><b>${esc(ADMIN ? o.customer.company : o.id)}</b><small>${D.timeLabel(o.createdAt)}${ADMIN ? ` · ${esc(o.id)}` : ""} · ${o.totals.kinds}종 ${num(o.totals.qty)}개</small></span>
              <span class="amt"><b>${won(o.totals.amount)}</b><small class="${rowCls(o)}">${rowText(o)}</small></span>
            </button>`).join("")}
        </section>`).join("")
      : `<p class="list-empty">${state.orders.length ? "조건에 맞는 발주가 없어요" : "아직 보낸 발주가 없어요"}</p>`;
    renderDetail();
    renderAdmin();
    if (window.Statement) window.Statement.onRender();
  }

  // ---- 상세 ----
  function renderDetail() {
    // 거래명세서 화면 (statement.js)
    const sv = $("#stmtView");
    if (sv) sv.hidden = !state.stmt;
    if (state.stmt) {
      $("#detail").hidden = true; $("#detailEmpty").hidden = true;
      document.body.classList.add("has-sel");
      return;
    }
    const o = state.orders.find((x) => x.id === state.sel);
    $("#detail").hidden = !o;
    $("#detailEmpty").hidden = !!o;
    document.body.classList.toggle("has-sel", !!o);
    if (!o) return;
    const st = o.status || "new";
    const shipped = st === "shipped";
    const pill = $("#statusPill");
    pill.textContent = STATUS_TEXT[st];
    pill.className = `pill ${st === "new" ? "new" : shipped ? "ship" : "ok"}`;
    $("#confirmedAt").textContent = st !== "new" && o.confirmedAt
      ? `${D.whenLabel(o.confirmedAt)} 삼묘상점 ${shipped ? "발송" : "확인"}` : "";
    if (ADMIN) {
      const t = $("#toggleStatus");
      t.hidden = shipped;
      t.textContent = st === "confirmed" ? "확인 취소" : "확인 완료로 표시";
      t.className = st === "confirmed" ? "" : "confirm";
      $("#shipBtn").hidden = shipped;
      $("#shipPreview").hidden = shipped;
      $("#shipDone").hidden = !shipped;
    } else {
      const e = $("#editBtn");
      e.hidden = shipped;
      e.textContent = st === "new" ? "수정하기" : o.request ? "수정 요청 다시 하기" : "수정 요청하기";
    }
    renderRequest(o);
    $("#doc").innerHTML = D.html(o);
  }

  // 수정 요청 상자: 요청 중이면 바뀐 내용, 처리됐으면 결과
  function renderRequest(o) {
    const box = $("#reqBox");
    if (!box) return;
    const r = o.request, res = o.requestResult;
    box.className = "req-box no-print";
    if (r) {
      box.innerHTML = `<h4>${ADMIN ? "거래처가 수정을 요청했어요" : "수정 요청을 보냈어요"}<small>${esc(D.whenLabel(r.at))}</small></h4>
        ${ADMIN ? "" : `<p>삼묘상점이 확인하고 반영하면 아래 주문서가 바뀌어요.</p>`}
        <div style="margin-top:10px">${D.diffHtml(o, r)}</div>
        ${ADMIN ? `<div class="req-acts"><button type="button" id="reqNo">거절하기</button><button type="button" id="reqOk" class="primary">요청대로 반영하기</button></div>` : ""}`;
    } else if (res) {
      const ok = res.result === "accepted";
      box.classList.add(ok ? "done" : "no");
      box.innerHTML = `<p><b>${ok ? "수정 요청이 반영됐어요" : "수정 요청이 반영되지 않았어요"}</b> · ${esc(D.whenLabel(res.at))}${ok || ADMIN ? "" : "<br>자세한 내용은 삼묘상점에 문의해 주세요."}</p>`;
    }
    box.hidden = !r && !res;
  }

  async function resolveRequest(accept, btn) {
    const o = state.orders.find((x) => x.id === state.sel); if (!o || !o.request) return;
    if (!confirm(accept ? "요청한 내용으로 발주를 바꿀까요?" : "수정 요청을 거절할까요?")) return;
    btn.disabled = true;
    try {
      const saved = await API.resolveRequest(o.id, accept, state.key);
      Object.keys(o).forEach((k) => delete o[k]);
      Object.assign(o, saved);
      render();
      toast(accept ? "요청한 내용으로 바꿨어요" : "수정 요청을 거절했어요");
    } catch (err) {
      if (/관리자 키/.test(err.message)) { logout(true); openGate(err.message); }
      else toast(err.message);
    } finally { btn.disabled = false; }
  }

  function renderAdmin() {
    const b = $("#adminBtn");
    if (b) b.hidden = !state.key;
  }

  // ---- 관리자 로그인 (admin.html) ----
  function openGate(msg) {
    if (!ADMIN) return;
    $("#gateError").hidden = !msg; $("#gateError").textContent = msg || "";
    $("#gateKey").value = "";
    if (!$("#gate").open) $("#gate").showModal();
    $("#gateKey").focus();
  }
  async function submitGate() {
    const key = $("#gateKey").value.trim();
    if (!key) return;
    const btn = $("#gateOk");
    btn.disabled = true;
    try {
      await API.verifyKey(key);
      state.key = key;
      try { sessionStorage.setItem(KEY_STORE, key); } catch {}
      $("#gate").close();
      document.dispatchEvent(new CustomEvent("admin-key", { detail: key }));
      load({ quiet: true });
      toast("관리자로 로그인했어요");
    } catch (err) {
      $("#gateError").hidden = false; $("#gateError").textContent = err.message;
    } finally { btn.disabled = false; }
  }
  function logout(silent) {
    state.key = "";
    try { sessionStorage.removeItem(KEY_STORE); } catch {}
    state.orders = []; render();
    document.dispatchEvent(new CustomEvent("admin-key", { detail: "" }));
    if (!silent) location.href = "./"; // 로그아웃하면 첫 로그인 화면으로
  }
  window.AdminKey = { get: () => state.key, expired: (msg) => { logout(true); openGate(msg); } };
  // 거래명세서(statement.js)가 목록 상태를 함께 써요
  window.AdminOrders = { state, render, filtered, toast };

  // ---- 이벤트 ----
  on("#gateOk", "click", submitGate);
  on("#gateKey", "keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submitGate(); } });
  on("#gate", "cancel", (e) => e.preventDefault()); // 관리자 화면은 로그인해야만 써요
  on("#adminBtn", "click", () => logout());
  on("#refresh", "click", () => load());
  on(".seg", "click", (e) => {
    const b = e.target.closest("button[data-f]"); if (!b) return;
    state.filter = b.dataset.f;
    for (const x of document.querySelectorAll(".seg button")) x.setAttribute("aria-pressed", x === b);
    render();
  });
  on("#q", "input", (e) => { state.q = e.target.value; render(); });
  on("#orderList", "click", (e) => {
    const b = e.target.closest(".row"); if (!b) return;
    if (state.pick) { // 거래명세서에 넣을 발주 고르기
      const id = b.dataset.id;
      if (state.pick.has(id)) state.pick.delete(id); else state.pick.add(id);
      render();
      return;
    }
    state.stmt = null;
    state.sel = b.dataset.id;
    history.replaceState(null, "", `#${encodeURIComponent(state.sel)}`);
    render();
    if (window.matchMedia("(max-width: 1000px)").matches) window.scrollTo({ top: 0 });
  });
  on("#back", "click", () => {
    state.sel = null; state.stmt = null;
    history.replaceState(null, "", location.pathname);
    render();
  });

  on("#toggleStatus", "click", async (e) => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    const next = o.status === "confirmed" ? "new" : "confirmed";
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const saved = await API.setStatus(o.id, next, state.key);
      Object.assign(o, { status: saved.status, confirmedAt: saved.confirmedAt });
      render();
      toast(next === "confirmed" ? "확인 완료로 표시했어요" : "확인 전으로 되돌렸어요");
    } catch (err) {
      if (/관리자 키/.test(err.message)) { logout(true); openGate(err.message); }
      else toast(err.message);
    } finally { btn.disabled = false; }
  });

  // ---- 발주 삭제 (관리자) : 취소 요청 · 테스트 발주 ----
  on("#delBtn", "click", () => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    $("#delSummary").textContent = `${o.customer.company} · ${o.id} · ${o.totals.kinds}종 ${num(o.totals.qty)}개 · ${won(o.totals.amount)}`;
    $("#delShipWarn").hidden = o.status !== "shipped";
    $("#delDialog").showModal();
  });
  on("#delCancel", "click", () => $("#delDialog").close());
  on("#delOk", "click", async (e) => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = "삭제하는 중…";
    try {
      await API.deleteOrder(o.id, state.key);
      state.orders = state.orders.filter((x) => x.id !== o.id);
      state.sel = null;
      history.replaceState(null, "", location.pathname);
      $("#delDialog").close();
      render();
      toast(`${o.id} 발주를 삭제했어요`);
    } catch (err) {
      $("#delDialog").close();
      if (/관리자 키/.test(err.message)) { logout(true); openGate(err.message); }
      else if (/알 수 없는 요청/.test(err.message)) toast("구글 시트(Apps Script)를 새 버전으로 배포해야 삭제할 수 있어요");
      else toast(err.message);
    } finally { btn.disabled = false; btn.textContent = "삭제하기"; }
  });

  on("#reqBox", "click", (e) => {
    const b = e.target.closest("#reqOk, #reqNo"); if (b) resolveRequest(b.id === "reqOk", b);
  });

  // ---- 수정하기 · 수정 요청하기 (거래처) → 주문 화면에서 상품을 다시 골라요 ----
  on("#editBtn", "click", () => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o || o.status === "shipped") return;
    // 이미 보낸 수정 요청이 있으면 그 내용에서 이어서 고쳐요
    const base = o.request ? Object.assign({}, o, o.request) : o;
    try { sessionStorage.setItem(EDIT_KEY, JSON.stringify({ id: o.id, status: o.status, groups: base.groups, customer: base.customer })); } catch {}
    location.href = `./?edit=${encodeURIComponent(o.id)}`;
  });

  // ---- 발송 완료 · 출고 반영 (관리자) ----
  // 삼묘오피스 주소 뒤에 #ship-발주번호-SKU-수량-SKU-수량…(-m적용내용) 을 붙여 엽니다.
  // (삼묘오피스는 '#이름' 형태만 받을 수 있어서 영문·숫자·하이픈으로만 만들어요. 'SKU-' 머리말은 뺍니다.)
  function shipLines(o) {
    const sum = new Map();
    for (const g of o.groups || []) for (const l of g.lines || []) {
      const code = String(l.sku || "").replace(/^SKU-/i, "").toUpperCase();
      if (/^[A-Z0-9]{8}$/.test(code) && l.qty > 0) sum.set(code, (sum.get(code) || 0) + Number(l.qty));
    }
    return [...sum];
  }
  // 입출고 기록 '적용 내용'에 들어갈 말: 업체명 · 배송지점 (· 오픈 물량 지점명)
  // 한글은 주소에 못 넣어서 UTF-8 바이트를 16진수로 바꿔 끝에 '-m…'로 붙여요
  function shipLabel(o) {
    const c = o.customer || {};
    return [c.company, c.address, c.kind === "오픈 물량" && c.openBranch ? `오픈 물량 ${c.openBranch}` : ""]
      .map((s) => String(s || "").trim()).filter(Boolean).join(" · ").slice(0, 60);
  }
  const hex = (s) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, "0")).join("");
  function shipCode(o, view) {
    const label = shipLabel(o);
    return `ship${view ? "v" : ""}-${String(o.id).replace(/[^0-9A-Za-z-]/g, "")}-${shipLines(o).map(([s, q]) => `${s}-${q}`).join("-")}${label ? `-m${hex(label)}` : ""}`;
  }
  // claude.ai 는 약 128자보다 긴 #주소를 삼묘오피스에 넘겨주지 않아요.
  // 길면 출고 정보를 클립보드에 복사하고 짧은 주소(#ship-발주번호-p)로 열어, 삼묘오피스에서 붙여 넣게 해요.
  const HASH_MAX = 120;
  // view = true: 출고 후 미리보기 (#shipv-…) — 삼묘오피스가 재고만 보여 주고 반영하지 않아요
  function openOffice(o, view) {
    const base = String(window.ORDER_CONFIG.officeUrl || "").split("#")[0];
    if (!base) { toast("config.js 에 삼묘오피스 주소(officeUrl)를 넣어 주세요"); return null; }
    const code = shipCode(o, view);
    if (code.length <= HASH_MAX) return window.open(`${base}#${code}`, "_blank", "noopener");
    // 새 탭을 열기 전에 복사해야 해요 (창이 바뀌면 복사가 막혀요)
    let copied;
    try { copied = navigator.clipboard.writeText(code); } catch (e) { copied = Promise.reject(e); }
    copied.then(
      () => toast("출고 정보를 복사했어요. 삼묘오피스 창에서 Ctrl+V 로 붙여 넣어 주세요", 6000),
      () => showShipCode(code)
    );
    return window.open(`${base}#ship${view ? "v" : ""}-${String(o.id).replace(/[^0-9A-Za-z-]/g, "")}-p`, "_blank", "noopener");
  }
  // 자동 복사가 막혔을 때: 출고 정보를 보여 주고 직접 복사하게 해요
  function showShipCode(code) {
    let d = document.getElementById("shipCodeDlg");
    if (!d) {
      d = document.createElement("dialog"); d.id = "shipCodeDlg"; d.className = "gate-dialog";
      d.innerHTML = `<form class="gate-card" method="dialog"><h2>출고 정보 복사</h2>
        <p class="muted">자동 복사가 안 됐어요. 아래 글자를 모두 복사(Ctrl+C)해서 삼묘오피스 창에 붙여 넣어 주세요.</p>
        <textarea readonly rows="4" style="width:100%;font:13px/1.4 monospace"></textarea>
        <div class="actions"><button type="submit" class="primary">닫기</button></div></form>`;
      document.body.appendChild(d);
    }
    const ta = d.querySelector("textarea"); ta.value = code;
    d.showModal(); ta.focus(); ta.select();
  }
  on("#shipBtn", "click", () => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    const lines = shipLines(o);
    $("#shipSummary").textContent = `${o.customer.company} · ${o.id} · ${lines.length}종 ${num(lines.reduce((a, [, q]) => a + q, 0))}개`;
    $("#shipDialog").showModal();
  });
  on("#shipCancel", "click", () => $("#shipDialog").close());
  on("#shipOk", "click", async (e) => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    const btn = e.currentTarget;
    openOffice(o); // 팝업 차단을 피하려고 클릭하는 순간 먼저 엽니다
    btn.disabled = true;
    try {
      const saved = await API.setStatus(o.id, "shipped", state.key);
      Object.assign(o, { status: saved.status, confirmedAt: saved.confirmedAt });
      $("#shipDialog").close();
      render();
      toast("발송 완료로 표시했어요. 삼묘오피스에서 출고 반영을 눌러 주세요");
    } catch (err) {
      $("#shipDialog").close();
      if (/관리자 키/.test(err.message)) { logout(true); openGate(err.message); }
      else toast(err.message);
    } finally { btn.disabled = false; }
  });
  on("#shipPreview", "click", () => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    if (!shipLines(o).length) { toast("재고현황판 SKU가 있는 상품이 없어요"); return; }
    openOffice(o, true);
  });
  on("#shipAgain", "click", () => {
    const o = state.orders.find((x) => x.id === state.sel); if (o) openOffice(o);
  });

  on("#saveXlsx", "click", async (e) => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try { await window.saveOrderXlsx(o); } catch { toast("엑셀 파일을 만들지 못했어요"); }
    finally { btn.disabled = false; }
  });
  on("#print", "click", () => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    const old = document.title;
    document.title = D.fileBase(o); // PDF로 저장할 때 파일 이름
    window.print();
    document.title = old;
  });

  // ---- 시작 ----
  // 주문 화면에서 '발주 내역 보기'로 오면 그 발주를 바로 열어요 (orders.html#발주번호)
  if (location.hash.length > 1) state.sel = decodeURIComponent(location.hash.slice(1));
  window.reloadOrders = load;
  load({ quiet: true });
})();
