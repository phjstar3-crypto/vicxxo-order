// 거래명세서 (관리자) — 발주 여러 건을 골라 한 장으로 합산해요.
// 발주 금액은 모두 부가세 포함이에요. 공급가액 = 합계 ÷ 1.1 (원 단위 반올림), 부가세 = 합계 − 공급가액.
// 공급자 · 공급받는자 · 기타 사항은 이 컴퓨터(브라우저)에 저장돼요. 공급받는자는 업체별로 따로 기억해요.
(function () {
  "use strict";

  const A = window.AdminOrders, D = window.OrderDoc;
  if (!A || !D || !document.getElementById("stmtView")) return;
  const { state, render, toast } = A;
  const { esc, num, won, kst } = D;
  const $ = (s) => document.querySelector(s);
  const on = (s, ev, fn) => { const el = $(s); if (el) el.addEventListener(ev, fn); };
  const pad = (n) => String(n).padStart(2, "0");

  const KEY = { s: "samyo-stmt-supplier", r: "samyo-stmt-receivers", note: "samyo-stmt-note" };
  const DEFAULT_NOTE = "본 거래명세서는 세금계산서 대용으로 사용할 수 없습니다.";
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  // ---- 날짜 ----
  const ymd = (iso) => { const k = kst(iso); return `${k.y}-${pad(k.m)}-${pad(k.d)}`; };
  const dotDate = (s) => String(s || "").replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$1. $2. $3");
  const shortDate = (iso) => { const k = kst(iso); return `${String(k.y).slice(2)}.${pad(k.m)}.${pad(k.d)}`; };
  const todayKey = () => ymd(new Date().toISOString());
  // 한국 시간 기준 기간 [시작, 끝) — 주는 월요일부터
  function range(kind) {
    const k = kst(new Date().toISOString());
    const day = (y, m, d) => new Date(Date.UTC(y, m - 1, d) - 9 * 3600e3); // KST 자정
    const today = day(k.y, k.m, k.d);
    const dow = (new Date(today.getTime() + 9 * 3600e3).getUTCDay() + 6) % 7; // 월=0
    const mon = new Date(today.getTime() - dow * 864e5);
    if (kind === "thisWeek") return [mon, new Date(mon.getTime() + 7 * 864e5)];
    if (kind === "lastWeek") return [new Date(mon.getTime() - 7 * 864e5), mon];
    if (kind === "thisMonth") return [day(k.y, k.m, 1), day(k.y, k.m + 1, 1)];
    if (kind === "lastMonth") return [day(k.y, k.m - 1, 1), day(k.y, k.m, 1)];
    return null;
  }

  // ---- 금액 ----
  const lineRetail = (l) => (Number(l.retail) || 0) * (Number(l.qty) || 0);
  const vatSplit = (total) => { const supply = Math.round(total / 1.1); return { supply, vat: total - supply }; };
  // 일금 사백일십구만팔천 원정
  function hangulWon(n) {
    n = Math.floor(Math.abs(Number(n) || 0));
    if (!n) return "영";
    const d = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"], s = ["", "십", "백", "천"], b = ["", "만", "억", "조"];
    let out = "", unit = 0;
    while (n > 0) {
      const chunk = n % 10000;
      if (chunk) {
        let t = "", c = chunk, p = 0;
        while (c > 0) { const x = c % 10; if (x) t = d[x] + s[p] + t; c = Math.floor(c / 10); p++; }
        out = t + b[unit] + out;
      }
      n = Math.floor(n / 10000); unit++;
    }
    return out;
  }
  const kindText = (c) => !c || !c.kind || c.kind === "일반 발주" ? "" : `${c.kind}${c.openBranch ? ` (${c.openBranch})` : ""}`;

  // 고른 발주 → 명세서 데이터
  function build(ids) {
    const orders = ids.map((id) => state.orders.find((o) => o.id === id)).filter(Boolean)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const blocks = orders.map((o) => {
      const cats = (o.groups || []).map((g) => ({
        category: g.category,
        qty: (g.lines || []).reduce((a, l) => a + (Number(l.qty) || 0), 0),
        retail: (g.lines || []).reduce((a, l) => a + lineRetail(l), 0),
        amount: Number(g.amount) || 0,
      }));
      return {
        o, cats, date: shortDate(o.createdAt), branch: (o.customer || {}).address || "",
        note: kindText(o.customer),
        qty: cats.reduce((a, c) => a + c.qty, 0), retail: cats.reduce((a, c) => a + c.retail, 0), amount: cats.reduce((a, c) => a + c.amount, 0),
      };
    });
    const tot = blocks.reduce((t, b) => ({ qty: t.qty + b.qty, retail: t.retail + b.retail, amount: t.amount + b.amount }), { qty: 0, retail: 0, amount: 0 });
    // 품목마다 비율이 다르면(ratePct 0) 머리글에 % 를 빼요
    const rates = [...new Set(orders.map((o) => (D.ratePct ? D.ratePct(o) : Math.round((o.rate || 1) * 100))))];
    const companies = [...new Set(orders.map((o) => (o.customer || {}).company).filter(Boolean))];
    const branches = [...new Set(blocks.map((b) => b.branch).filter(Boolean))];
    return { orders, blocks, tot, vat: vatSplit(tot.amount), rateLabel: rates.length === 1 && rates[0] > 0 && rates[0] < 100 ? ` (${rates[0]}%)` : "", companies, branches,
      from: orders[0] && ymd(orders[0].createdAt), to: orders.length && ymd(orders[orders.length - 1].createdAt) };
  }

  // ---- 입력값 ----
  let doc = { date: "", branch: "", note: "" };
  let recvKey = "";
  const supplier = () => load(KEY.s, {});
  const receiver = () => (load(KEY.r, {})[recvKey] || {});
  function info() {
    const r = receiver();
    return { s: supplier(), r: Object.assign({ name: recvKey }, r), d: doc };
  }
  function fillForm() {
    const v = info();
    for (const el of document.querySelectorAll("#stmtForm [data-k]")) {
      const [g, k] = el.dataset.k.split(".");
      el.value = (v[g] || {})[k] || "";
    }
    $("#stmtRecvFor").textContent = recvKey ? `${recvKey} 업체용으로 기억해요` : "";
    renderBook();
  }

  // ---- 공급받는자 주소록: 상호별로 저장해 두고, 상호를 넣으면 다시 불러와요 ----
  const BOOK = "samyo-stmt-recvbook";
  const R_FIELDS = ["biz", "name", "ceo", "addr", "tel", "person"];
  const pickR = (v) => Object.fromEntries(R_FIELDS.map((k) => [k, String((v || {})[k] || "")]));
  function book() {
    const b = load(BOOK, null);
    if (b) return b;
    // 처음: 예전에 업체별로 써 둔 공급받는자 정보를 주소록으로 옮겨요
    const seed = {};
    for (const v of Object.values(load(KEY.r, {}))) {
      const n = String((v || {}).name || "").trim();
      if (n) seed[n] = pickR(Object.assign({}, v, { name: n }));
    }
    save(BOOK, seed);
    return seed;
  }
  function remember() {
    const r = info().r, n = String(r.name || "").trim();
    if (!n || !recvKey) return;
    const b = book();
    b[n] = pickR(Object.assign({}, r, { name: n }));
    save(BOOK, b);
    renderBook();
  }
  function recall(name) {
    const e = book()[name];
    if (!e) return false;
    const all = load(KEY.r, {});
    all[recvKey] = Object.assign({}, e);
    save(KEY.r, all);
    fillForm(); draw();
    toast(`저장해 둔 '${name}' 정보를 불러왔어요`);
    return true;
  }
  // 가입한 거래처 정보를 주소록에 채워요 (테스트 · 마중은 빼요). 이미 있는 업체는 고친 내용을 그대로 둬요.
  const HIDE = "samyo-stmt-recvbook-hide";
  const SKIP = ["테스트", "마중"];
  const telFmt = (t) => { const d = String(t || "").replace(/\D/g, ""); return /^01\d{8,9}$/.test(d) ? d.replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3") : String(t || ""); };
  let acctLoaded = false;
  async function loadAccounts() {
    if (acctLoaded) return;
    const API = window.OrderAPI, K = window.AdminKey;
    if (!API || !API.accounts || !K || !K.get()) return;
    try {
      const { accounts } = await API.accounts(K.get());
      acctLoaded = true;
      const b = book(), hide = load(HIDE, []);
      let added = 0;
      for (const a of accounts || []) {
        const n = String(a.company || "").trim();
        if (!n || SKIP.includes(n) || hide.includes(n) || b[n]) continue;
        b[n] = pickR({ biz: a.bizNo, name: n, ceo: a.ceo, addr: [a.addr, a.addr2].filter(Boolean).join("\n"), tel: telFmt(a.phone), person: a.person });
        added++;
      }
      if (added) { save(BOOK, b); renderBook(); }
    } catch {}
  }

  // 저장한 업체: 누르면 목록이 열리고, 검색해서 골라요
  let bookOpen = false, bookQ = "";
  function renderBook() {
    const names = Object.keys(book()).sort((a, b) => a.localeCompare(b, "ko"));
    const dl = $("#stmtRecvList");
    if (dl) dl.innerHTML = names.map((n) => `<option value="${esc(n)}"></option>`).join("");
    const box = $("#stmtRecvBook");
    if (!box) return;
    box.hidden = !names.length;
    if (!names.length) { box.innerHTML = ""; return; }
    const cur = String(info().r.name || "").trim();
    if (!box.querySelector(".rb-btn")) {
      box.innerHTML = `<span class="lbl">저장한 업체</span><div class="rb"><button type="button" class="rb-btn" aria-haspopup="listbox"></button>
        <div class="rb-pop" hidden><input class="rb-q" type="search" placeholder="업체 이름 검색" autocomplete="off" /><ul class="rb-list" role="listbox"></ul></div></div>`;
    }
    const btn = box.querySelector(".rb-btn"), has = names.includes(cur);
    btn.innerHTML = `<span>${has ? esc(cur) : "업체 고르기"}</span><small>${names.length}곳</small><i aria-hidden="true">▾</i>`;
    btn.classList.toggle("on", has);
    btn.setAttribute("aria-expanded", String(bookOpen));
    box.querySelector(".rb-pop").hidden = !bookOpen;
    const q = bookQ.trim().toLowerCase();
    const list = names.filter((n) => !q || n.toLowerCase().includes(q));
    box.querySelector(".rb-list").innerHTML = list.length
      ? list.map((n) => `<li class="${n === cur ? "on" : ""}"><button type="button" data-recall="${esc(n)}">${esc(n)}</button><button type="button" class="x" data-forget="${esc(n)}" aria-label="${esc(n)} 목록에서 지우기" title="목록에서 지우기">×</button></li>`).join("")
      : `<li class="none">찾는 업체가 없어요</li>`;
  }
  function setBookOpen(v) {
    bookOpen = v; if (!v) bookQ = "";
    const q = document.querySelector("#stmtRecvBook .rb-q");
    if (q && !v) q.value = "";
    renderBook();
    if (v && q) q.focus();
  }

  function onInput(e) {
    const el = e.target.closest("[data-k]"); if (!el) return;
    const [g, k] = el.dataset.k.split(".");
    if (g === "s") { const s = supplier(); s[k] = el.value; save(KEY.s, s); }
    else if (g === "r") {
      // 상호 칸에서 저장한 업체를 골랐으면(목록 선택) 나머지 칸을 채워요
      if (k === "name" && !(e instanceof InputEvent && e.inputType !== "insertReplacementText") && book()[el.value.trim()]) { recall(el.value.trim()); return; }
      const all = load(KEY.r, {}); all[recvKey] = Object.assign({}, all[recvKey], { [k]: el.value }); save(KEY.r, all);
    }
    else { doc[k] = el.value; if (k === "note") save(KEY.note, el.value); }
    draw();
  }
  // 칸을 다 쓰고 나가면(change) 주소록에 저장. 상호를 다 쳤는데 저장한 업체면 불러오기
  function onChange(e) {
    const el = e.target.closest("[data-k]"); if (!el || !el.dataset.k.startsWith("r.")) return;
    const n = el.value.trim();
    if (el.dataset.k === "r.name" && book()[n]) {
      const cur = pickR(info().r), saved = book()[n];
      if (R_FIELDS.some((k) => k !== "name" && cur[k] !== saved[k])) { recall(n); return; }
    }
    remember();
  }

  // ---- 화면 ----
  function partyHtml(title, rows) {
    return `<section class="stmt-party"><h4>${title}</h4><dl>${rows.map(([k, v]) =>
      `<div><dt>${k}</dt><dd>${v ? esc(v) : '<span class="blank">—</span>'}</dd></div>`).join("")}</dl></section>`;
  }
  function html(m) {
    const { s, r, d } = info();
    const period = m.from === m.to ? dotDate(m.from) : `${dotDate(m.from)} – ${dotDate(m.to)}`;
    const body = m.blocks.map((b) => b.cats.map((c, i) => `<tr${i === b.cats.length - 1 ? ' class="end"' : ""}>
        ${i ? "" : `<td class="dt" rowspan="${b.cats.length}">${esc(b.date)}<small>${esc(b.o.id)}</small></td><td class="br" rowspan="${b.cats.length}">${esc(b.branch || "-")}</td>`}
        <td class="cat">${esc(c.category)}</td><td class="q">${num(c.qty)}</td>
        <td class="r">${num(c.retail)}</td><td class="a">${num(c.amount)}</td>
        ${i ? "" : `<td class="nt" rowspan="${b.cats.length}">${esc(b.note)}</td>`}</tr>`).join("") +
      // 발주(날짜)별 소계
      `<tr class="osub"><td colspan="3">${esc(b.date)} 소계</td><td class="q">${num(b.qty)}</td><td class="r">${num(b.retail)}</td><td class="a">${num(b.amount)}</td><td></td></tr>` +
      `<tr class="ogap" aria-hidden="true"><td colspan="7"></td></tr>`).join("");
    return `<div class="doc stmt">
      <div class="doc-head stmt-head">
        <div><p class="doc-eyebrow">삼묘상점</p><h1>거래 명세서</h1>
          <p class="doc-meta">발행일자 ${esc(dotDate(d.date))}  ·  발주 ${m.orders.length}건  ·  ${esc(period)}</p></div>
        <img class="stmt-logo" src="images/logo.png" alt="" />
      </div>
      <div class="stmt-parties">
        ${partyHtml("공급자", [["사업자번호", s.biz], ["상호", s.name], ["대표", s.ceo], ["주소", s.addr], ["TEL", s.tel], ["담당자", s.person]])}
        ${partyHtml("공급받는자", [["사업자번호", r.biz], ["상호", r.name], ["대표", r.ceo], ["주소", r.addr], ["TEL", r.tel], ["담당자", r.person], ["납품 지점", d.branch]])}
      </div>
      <div class="stmt-total">
        <div><span>합계 금액 (부가세 포함)</span><strong>${won(m.tot.amount)}</strong><small>일금 ${hangulWon(m.tot.amount)} 원정</small></div>
        <dl>
          <div><dt>공급가액</dt><dd>${won(m.vat.supply)}</dd></div>
          <div><dt>부가세</dt><dd>${won(m.vat.vat)}</dd></div>
          <div><dt>소비자가 합계</dt><dd>${won(m.tot.retail)}</dd></div>
          <div><dt>총 수량</dt><dd>${num(m.tot.qty)}개</dd></div>
        </dl>
      </div>
      <div class="stmt-scroll"><table class="doc-table stmt-table">
        <colgroup><col class="c-dt" /><col class="c-br" /><col /><col class="c-q" /><col class="c-n" /><col class="c-n" /><col class="c-nt" /></colgroup>
        <thead><tr class="pg-gap" aria-hidden="true"><td colspan="7"></td></tr><tr><th>발주일</th><th>지점</th><th>카테고리</th><th>수량</th><th>소비자가</th><th>사입가${esc(m.rateLabel)}</th><th>비고</th></tr></thead>
        <tbody>${body}</tbody>
        <tbody class="sum-body"><tr class="sum-gap" aria-hidden="true"><td colspan="7"></td></tr><tr class="sum"><td colspan="3">합계 (부가세 포함)</td><td class="q">${num(m.tot.qty)}</td><td class="r">${num(m.tot.retail)}</td><td class="a">${won(m.tot.amount)}</td><td></td></tr></tbody>
        <tfoot class="pg-foot" aria-hidden="true"><tr class="pg-gap"><td colspan="7"></td></tr></tfoot>
      </table></div>
      ${d.note ? `<section class="stmt-note"><h4>기타 사항</h4><p>${esc(d.note)}</p></section>` : ""}
    </div>`;
  }

  let model = null;
  function draw() {
    if (!state.stmt) return;
    model = build(state.stmt);
    if (!model.orders.length) { state.stmt = null; render(); return; }
    $("#stmtDoc").innerHTML = html(model);
    $("#stmtMeta").textContent = `${model.companies.join(", ")} · 발주 ${model.orders.length}건`;
  }

  // ---- 고르기 ----
  function onRender() {
    const picking = !!state.pick;
    $("#pickStart").hidden = picking;
    $("#pickTools").hidden = !picking;
    $("#pickSum").hidden = !picking;
    document.body.classList.toggle("picking", picking);
    if (picking) {
      const m = build([...state.pick]);
      $("#pickCount").textContent = `${m.orders.length}건 선택`;
      $("#pickInfo").textContent = m.orders.length
        ? ` · ${won(m.tot.amount)}${m.companies.length > 1 ? ` · 업체 ${m.companies.length}곳` : ""}` : "";
      $("#pickGo").disabled = !m.orders.length;
    }
    if (state.stmt) draw();
  }

  on("#pickStart", "click", () => { state.pick = new Set(); state.stmt = null; state.sel = null; render(); });
  on("#pickCancel", "click", () => { state.pick = null; render(); });
  on(".pick-quick", "click", (e) => {
    const b = e.target.closest("button[data-range]"); if (!b || !state.pick) return;
    if (b.dataset.range === "none") { state.pick.clear(); render(); return; }
    const [a, z] = range(b.dataset.range);
    const hit = A.filtered().filter((o) => { const t = new Date(o.createdAt).getTime(); return t >= a.getTime() && t < z.getTime(); });
    state.pick = new Set(hit.map((o) => o.id));
    render();
    toast(hit.length ? `${b.textContent} 발주 ${hit.length}건을 골랐어요` : `${b.textContent} 발주가 없어요`);
  });
  on("#pickGo", "click", () => {
    const m = build([...(state.pick || [])]);
    if (!m.orders.length) return;
    if (m.companies.length > 1 && !confirm(`업체가 ${m.companies.length}곳이에요 (${m.companies.join(", ")}). 그래도 한 장으로 만들까요?`)) return;
    state.stmt = m.orders.map((o) => o.id);
    recvKey = m.companies[0] || "";
    doc = { date: todayKey(), branch: m.branches.join(", "), note: load(KEY.note, DEFAULT_NOTE) };
    state.pick = null; state.sel = null;
    fillForm();
    loadAccounts();
    const s = supplier();
    $("#stmtForm").open = !s.name || !s.biz; // 처음엔 정보 칸을 펼쳐 둬요
    render();
    if (window.matchMedia("(max-width: 1000px)").matches) window.scrollTo({ top: 0 });
  });
  on("#stmtBack", "click", () => { state.pick = new Set(state.stmt || []); state.stmt = null; render(); });
  on("#stmtForm", "input", onInput);
  on("#stmtForm", "change", onChange);
  on("#stmtRecvBook", "click", (e) => {
    if (e.target.closest(".rb-btn")) { setBookOpen(!bookOpen); return; }
    const r = e.target.closest("[data-recall]");
    if (r) { setBookOpen(false); recall(r.dataset.recall); return; }
    const f = e.target.closest("[data-forget]");
    if (f && confirm(`저장한 '${f.dataset.forget}' 정보를 목록에서 지울까요? (지금 명세서 내용은 그대로예요)`)) {
      const n = f.dataset.forget, b = book(); delete b[n]; save(BOOK, b);
      const h = load(HIDE, []); if (!h.includes(n)) { h.push(n); save(HIDE, h); } // 거래처 목록에서 다시 채워지지 않게
      renderBook();
    }
  });
  on("#stmtRecvBook", "input", (e) => { if (e.target.classList.contains("rb-q")) { bookQ = e.target.value; renderBook(); } });
  on("#stmtRecvBook", "keydown", (e) => {
    if (e.key === "Escape" && bookOpen) { e.preventDefault(); setBookOpen(false); const b = $("#stmtRecvBook .rb-btn"); if (b) b.focus(); }
    if (e.key === "Enter" && e.target.classList.contains("rb-q")) { e.preventDefault(); const b = $("#stmtRecvBook [data-recall]"); if (b) b.click(); }
  });
  document.addEventListener("click", (e) => { if (bookOpen && !e.target.closest("#stmtRecvBook")) setBookOpen(false); });

  const fileBase = () => `거래명세서_${(recvKey || "업체").replace(/[\\/:*?"<>|]/g, "")}_${(doc.date || todayKey()).replace(/-/g, "")}`;
  on("#stmtPrint", "click", () => {
    if (!model) return;
    const old = document.title;
    document.title = fileBase(); // PDF로 저장할 때 파일 이름
    document.body.classList.add("print-stmt");
    // 페이지 여백을 0으로 하면 브라우저가 위아래에 붙이는 제목 · 주소 · 날짜 · 쪽 번호가 빠져요.
    // 대신 여백은 명세서 안쪽 여백과 표 머리의 빈 줄로 만들어요 (orders.css 의 print-stmt).
    const pg = document.createElement("style");
    pg.textContent = "@page { size: A4; margin: 0; }";
    document.head.appendChild(pg);
    window.print();
    pg.remove();
    document.body.classList.remove("print-stmt");
    document.title = old;
  });
  on("#stmtXlsx", "click", async (e) => {
    if (!model || !window.buildOrderXlsx) return;
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const blob = await window.buildOrderXlsx(sheetSpec(model));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = `${fileBase()}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch { toast("엑셀 파일을 만들지 못했어요"); }
    finally { btn.disabled = false; }
  });

  // ---- 엑셀 설계도 (excel.js 의 buildOrderXlsx 가 그려요) ----
  // 열: A 여백 | B 발주일 | C 발주번호 | D 지점 | E 카테고리 | F 수량 | G 소비자가 | H 사입가 | I 비고 | J 여백
  const T = { ink: "#1B2533", sub: "#4A5565", muted: "#8A919B", faint: "#B5BAC1", line: "#E7E5E2", fill: "#F2F1EF", fill2: "#FAF9F8", red: "#B92F38", redSoft: "#FBECED", navy: "#1E4D76", navySoft: "#E9F0F6", white: "#FFFFFF" };
  const NUM = "#,##0", WON = '#,##0"원"';
  const ST = {
    eyebrow: { bold: true, size: 10, color: T.red },
    title: { bold: true, size: 22, color: T.navy },
    meta: { size: 10, color: T.muted },
    party: { bold: true, size: 11, color: T.white, bg: T.navy },
    label: { size: 9, color: T.muted, bg: T.fill2, border: T.line },
    value: { size: 10, color: T.ink, border: T.line, wrap: true },
    grandLabel: { bold: true, size: 11, color: T.red, bg: T.redSoft },
    grandValue: { bold: true, size: 16, color: T.red, bg: T.redSoft, align: "right", numFmt: WON },
    sumLabel: { size: 9, color: T.muted, border: T.line },
    sumValue: { size: 10, bold: true, color: T.ink, align: "right", numFmt: WON, border: T.line },
    th: { bold: true, size: 9, color: T.navy, bg: T.navySoft, align: "center" },
    dt: { size: 10, bold: true, color: T.ink, align: "center", border: T.fill },
    id: { size: 9, color: T.muted, align: "center", border: T.fill },
    br: { size: 10, color: T.ink, align: "center", border: T.fill },
    cat: { size: 10, color: T.ink, border: T.fill },
    q: { size: 10, color: T.ink, align: "right", numFmt: NUM, border: T.fill },
    r: { size: 10, color: T.muted, align: "right", numFmt: NUM, border: T.fill },
    a: { size: 10, bold: true, color: T.ink, align: "right", numFmt: NUM, border: T.fill },
    nt: { size: 9, color: T.sub, wrap: true, border: T.fill },
    subLabel: { bold: true, size: 10, color: T.navy, bg: T.navySoft, align: "right" },
    subNum: { bold: true, size: 10, color: T.navy, bg: T.navySoft, align: "right", numFmt: NUM },
    subR: { size: 10, color: T.muted, bg: T.navySoft, align: "right", numFmt: NUM },
    subAmt: { bold: true, size: 10, color: T.navy, bg: T.navySoft, align: "right", numFmt: NUM },
    subBlank: { bg: T.navySoft },
    totLabel: { bold: true, size: 11, color: T.white, bg: T.navy, align: "right" },
    totNum: { bold: true, size: 11, color: T.white, bg: T.navy, align: "right", numFmt: NUM },
    totAmt: { bold: true, size: 12, color: T.white, bg: T.navy, align: "right", numFmt: WON },
    totBlank: { bg: T.navy },
    section: { bold: true, size: 11, color: T.navy, border: T.line },
    note: { size: 10, color: T.sub, wrap: true },
  };
  function sheetSpec(m) {
    const { s, r, d } = info();
    const rows = [];
    const add = (h, cells = []) => { rows.push({ h, cells }); return rows.length; };
    add(18);
    add(20, [{ v: "삼묘상점", s: "eyebrow", span: 8 }]);
    add(40, [{ v: "거래 명세서", s: "title", span: 8 }]);
    add(22, [{ v: `발행일자 ${dotDate(d.date)}   ·   발주 ${m.orders.length}건   ·   ${m.from === m.to ? dotDate(m.from) : `${dotDate(m.from)} – ${dotDate(m.to)}`}`, s: "meta", span: 8 }]);
    add(14);
    add(28, [{ v: "  공급자", s: "party", span: 4 }, { v: "  공급받는자", s: "party", span: 4 }]);
    const L = [["사업자번호", s.biz, r.biz], ["상호", s.name, r.name], ["대표", s.ceo, r.ceo], ["주소", s.addr, r.addr], ["TEL", s.tel, r.tel], ["담당자", s.person, r.person]];
    const lines = (v) => String(v || "").split(/\r?\n/).length; // 주소처럼 줄을 바꿔 쓴 칸은 행을 높여요
    for (const [k, a, b] of L) add(Math.max(24, 8 + 17 * Math.max(lines(a), lines(b))), [{ v: k, s: "label" }, { v: a || "", s: "value", span: 3 }, { v: k, s: "label" }, { v: b || "", s: "value", span: 3 }]);
    add(24, [{ v: "발행일자", s: "label" }, { v: dotDate(d.date), s: "value", span: 3 }, { v: "납품 지점", s: "label" }, { v: d.branch || "", s: "value", span: 3 }]);
    add(16);
    const grand = { v: m.tot.amount, s: "grandValue", span: 5 };
    add(40, [{ v: "  합계 금액 (부가세 포함)", s: "grandLabel", span: 3 }, grand]);
    add(22, [{ v: `일금 ${hangulWon(m.tot.amount)} 원정`, s: "meta", span: 8 }]);
    add(24, [{ v: "공급가액", s: "sumLabel" }, { v: m.vat.supply, s: "sumValue", span: 3 }, { v: "부가세", s: "sumLabel" }, { v: m.vat.vat, s: "sumValue", span: 3 }]);
    add(24, [{ v: "소비자가 합계", s: "sumLabel" }, { v: m.tot.retail, s: "sumValue", span: 3 }, { v: "총 수량", s: "sumLabel" }, { v: `${num(m.tot.qty)}개`, s: "sumValue", span: 3 }]);
    add(18);
    const headerRow = add(30, ["발주일", "발주번호", "지점", "카테고리", "수량", "소비자가", `사입가${m.rateLabel}`, "비고"].map((v) => ({ v, s: "th" })));
    const subs = [];
    for (const b of m.blocks) {
      const first = rows.length + 1;
      b.cats.forEach((c, i) => add(26, [
        { v: i ? "" : b.date, s: "dt" }, { v: i ? "" : b.o.id, s: "id" }, { v: i ? "" : b.branch, s: "br" },
        { v: c.category, s: "cat" }, { v: c.qty, s: "q" }, { v: c.retail, s: "r" }, { v: c.amount, s: "a" }, { v: i ? "" : b.note, s: "nt" },
      ]));
      const last = rows.length;
      subs.push(add(28, [ // 발주(날짜)별 소계
        { v: `${b.date} 소계`, s: "subLabel", span: 4 },
        { f: `SUM(F${first}:F${last})`, v: b.qty, s: "subNum" },
        { f: `SUM(G${first}:G${last})`, v: b.retail, s: "subR" },
        { f: `SUM(H${first}:H${last})`, v: b.amount, s: "subAmt" },
        { v: "", s: "subBlank" },
      ]));
    }
    const sum = (col) => subs.map((n) => `${col}${n}`).join("+") || "0";
    add(8);
    const totRow = add(36, [
      { v: "합계 (부가세 포함)", s: "totLabel", span: 4 },
      { f: sum("F"), v: m.tot.qty, s: "totNum" },
      { f: sum("G"), v: m.tot.retail, s: "totNum" },
      { f: sum("H"), v: m.tot.amount, s: "totAmt" },
      { v: "", s: "totBlank" },
    ]);
    grand.f = `H${totRow}`;
    if (d.note) {
      add(16);
      add(26, [{ v: "기타 사항", s: "section", span: 8 }]);
      for (const line of String(d.note).split(/\r?\n/)) add(22, [{ v: line, s: "note", span: 8 }]);
    }
    add(18);
    return { title: fileBase(), sheetName: "거래명세서", widths: [18, 80, 92, 96, 140, 60, 104, 112, 150, 18], startCol: 2, headerRow, rows, styles: ST };
  }

  window.Statement = { onRender };
})();
