// 발주 내역 화면 — 날짜별 발주 목록 · 주문 내용 · 출력
// 거래처도 볼 수 있고, '확인 완료' 표시는 관리자 키를 입력한 삼묘상점만 할 수 있어요.
(function () {
  "use strict";

  const D = window.OrderDoc;
  const API = window.OrderAPI;
  const KEY_STORE = "samyo-admin-key";
  const $ = (s) => document.querySelector(s);
  const { esc, won, num } = D;

  const state = { orders: [], sel: null, filter: "all", q: "", key: "" };
  try { state.key = localStorage.getItem(KEY_STORE) || ""; } catch {}
  // 데모 모드에서는 키 없이 모두 가능
  const isAdmin = () => !API.remote || !!state.key;

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2000);
  }

  // ---- 불러오기 ----
  async function load({ quiet } = {}) {
    const btn = $("#refresh");
    btn.disabled = true;
    try {
      const list = await API.listOrders();
      state.orders = list.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      render();
      if (!quiet) toast(`발주 ${state.orders.length}건을 불러왔어요`);
    } catch (err) {
      toast(err.message);
    } finally { btn.disabled = false; }
  }

  // ---- 목록 ----
  function filtered() {
    const q = state.q.trim().toLowerCase();
    return state.orders.filter((o) =>
      (state.filter === "all" || (o.status || "new") === state.filter) &&
      (!q || [o.id, o.customer.company, o.customer.person, o.customer.phone].join(" ").toLowerCase().includes(q))
    );
  }

  function render() {
    const today = D.dateKey(new Date().toISOString());
    const fresh = state.orders.filter((o) => (o.status || "new") === "new");
    $("#statToday").textContent = `${state.orders.filter((o) => D.dateKey(o.createdAt) === today).length}건`;
    $("#statNew").textContent = `${fresh.length}건`;
    $("#statAmount").textContent = won(fresh.reduce((a, o) => a + (o.totals.amount || 0), 0));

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
            <button type="button" class="row${state.sel === o.id ? " on" : ""}" data-id="${esc(o.id)}">
              <span class="dot ${o.status === "confirmed" ? "ok" : "new"}" aria-hidden="true"></span>
              <span class="who"><b>${esc(o.customer.company)}</b><small>${D.timeLabel(o.createdAt)} · ${esc(o.id)} · ${o.totals.kinds}종 ${num(o.totals.qty)}개</small></span>
              <span class="amt"><b>${won(o.totals.amount)}</b><small class="${o.status === "confirmed" ? "ok" : "new"}">${o.status === "confirmed" ? "확인 완료" : "확인 전"}</small></span>
            </button>`).join("")}
        </section>`).join("")
      : `<p class="list-empty">${state.orders.length ? "조건에 맞는 발주가 없어요" : "아직 보낸 발주가 없어요"}</p>`;
    renderDetail();
    renderAdmin();
  }

  // ---- 상세 ----
  function renderDetail() {
    const o = state.orders.find((x) => x.id === state.sel);
    $("#detail").hidden = !o;
    $("#detailEmpty").hidden = !!o;
    document.body.classList.toggle("has-sel", !!o);
    if (!o) return;
    const ok = o.status === "confirmed";
    const pill = $("#statusPill");
    pill.textContent = ok ? "확인 완료" : "접수됨 · 확인 전";
    pill.className = `pill ${ok ? "ok" : "new"}`;
    $("#confirmedAt").textContent = ok && o.confirmedAt ? `${D.whenLabel(o.confirmedAt)} 삼묘상점 확인` : "";
    const t = $("#toggleStatus");
    t.hidden = !isAdmin();
    t.textContent = ok ? "확인 취소" : "확인 완료로 표시";
    t.className = ok ? "" : "confirm";
    $("#doc").innerHTML = D.html(o);
  }

  function renderAdmin() {
    const b = $("#adminBtn");
    b.hidden = !API.remote;
    b.textContent = state.key ? "관리자 로그아웃" : "관리자";
  }

  // ---- 관리자 로그인 ----
  function openGate(msg) {
    $("#gateError").hidden = !msg; $("#gateError").textContent = msg || "";
    $("#gateKey").value = "";
    $("#gate").showModal();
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
      try { localStorage.setItem(KEY_STORE, key); } catch {}
      $("#gate").close();
      render();
      toast("관리자로 로그인했어요");
    } catch (err) {
      $("#gateError").hidden = false; $("#gateError").textContent = err.message;
    } finally { btn.disabled = false; }
  }
  function logout() {
    state.key = "";
    try { localStorage.removeItem(KEY_STORE); } catch {}
    render();
    toast("관리자에서 로그아웃했어요");
  }

  // ---- 이벤트 ----
  $("#gateOk").addEventListener("click", submitGate);
  $("#gateKey").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submitGate(); } });
  $("#gateCancel").addEventListener("click", () => $("#gate").close());
  $("#adminBtn").addEventListener("click", () => (state.key ? logout() : openGate()));
  $("#refresh").addEventListener("click", () => load());
  $(".seg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-f]"); if (!b) return;
    state.filter = b.dataset.f;
    for (const x of document.querySelectorAll(".seg button")) x.setAttribute("aria-pressed", x === b);
    render();
  });
  $("#q").addEventListener("input", (e) => { state.q = e.target.value; render(); });
  $("#orderList").addEventListener("click", (e) => {
    const b = e.target.closest(".row"); if (!b) return;
    state.sel = b.dataset.id;
    history.replaceState(null, "", `#${encodeURIComponent(state.sel)}`);
    render();
    if (window.matchMedia("(max-width: 1000px)").matches) window.scrollTo({ top: 0 });
  });
  $("#back").addEventListener("click", () => {
    state.sel = null;
    history.replaceState(null, "", location.pathname);
    render();
  });

  $("#toggleStatus").addEventListener("click", async (e) => {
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
      if (/관리자 키/.test(err.message)) { logout(); openGate(err.message); }
      else toast(err.message);
    } finally { btn.disabled = false; }
  });
  $("#saveXlsx").addEventListener("click", async (e) => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try { await window.saveOrderXlsx(o); } catch { toast("엑셀 파일을 만들지 못했어요"); }
    finally { btn.disabled = false; }
  });
  $("#print").addEventListener("click", () => {
    const o = state.orders.find((x) => x.id === state.sel); if (!o) return;
    const old = document.title;
    document.title = D.fileBase(o); // PDF로 저장할 때 파일 이름
    window.print();
    document.title = old;
  });

  // ---- 시작 ----
  // 주문 화면에서 '발주 내역 보기'로 오면 그 발주를 바로 열어요 (orders.html#발주번호)
  if (location.hash.length > 1) state.sel = decodeURIComponent(location.hash.slice(1));
  $("#demoBanner").hidden = API.remote;
  load({ quiet: true });
})();
