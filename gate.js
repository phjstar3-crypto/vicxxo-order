// 거래처 로그인 화면 — 가입 신청 → 삼묘상점 승인 → 자기 아이디·비밀번호로 로그인
// 로그인하면 구글 시트(Apps Script)가 로그인 토큰과 상품 데이터 열쇠를 줘요.
// 열쇠로 data/locked.js 를 풀어 window.PRODUCTS_RAW 등에 넣고, data-next 의 스크립트를 차례로 불러옵니다.
// 창(탭)을 닫으면 자동으로 로그아웃돼요. 계정이 정지되면 바로 로그인 화면으로 돌아가요.
(function () {
  "use strict";
  const me = document.currentScript;
  const NEXT = (me.dataset.next || "").split(/\s+/).filter(Boolean);
  const NEEDS_DATA = me.dataset.decrypt !== "no";
  const STORE = "samyo-session";
  const ENDPOINT = String((window.ORDER_CONFIG || {}).appsScriptUrl || "").trim();
  const L = window.LOCKED_DATA;

  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---- 로그인 정보 (다른 스크립트도 씀: window.Session) ----
  const Session = {
    preview: false,
    // sessionStorage: 창(탭)을 닫으면 지워져서 자동으로 로그아웃돼요
    get() { try { return JSON.parse(sessionStorage.getItem(STORE) || "null"); } catch { return null; } },
    set(s) { try { sessionStorage.setItem(STORE, JSON.stringify(s)); } catch {} },
    clear() { try { for (const k of [STORE, "samyo-wholesale-cart", "samyo-wholesale-form"]) sessionStorage.removeItem(k); } catch {} },
    get token() { return (this.get() || {}).token || ""; },
    get account() { return (this.get() || {}).account || null; },
    async logout() {
      const t = this.token;
      this.clear();
      if (t && ENDPOINT) try { await call("logout", { token: t }); } catch {}
      location.reload();
    },
  };
  window.Session = Session;

  async function call(action, payload) {
    let res;
    try {
      res = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action, ...payload }) });
    } catch { throw new Error("서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요"); }
    let data;
    try { data = await res.json(); } catch { throw new Error("서버 응답을 읽지 못했어요"); }
    if (!data.ok) throw new Error(data.error || "요청을 처리하지 못했어요");
    return data;
  }

  async function decrypt(keyB64) {
    const key = await crypto.subtle.importKey("raw", b64(keyB64), "AES-CBC", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv: b64(L.iv) }, key, b64(L.ct));
    const data = JSON.parse(new TextDecoder().decode(plain));
    if (!data || !Array.isArray(data.products)) throw new Error("bad");
    return data;
  }

  function loadNext(i = 0) {
    if (i >= NEXT.length) return;
    const s = document.createElement("script");
    s.src = NEXT[i];
    s.onload = () => loadNext(i + 1);
    document.body.appendChild(s);
  }
  function accountChip(acc) {
    const nav = document.querySelector(".top-actions");
    if (!nav || !acc) return;
    const wrap = document.createElement("span");
    wrap.className = "acct";
    wrap.innerHTML = `<span class="acct-name">${esc(acc.company)}</span><button type="button" class="ghost acct-me">내 정보${needs(acc) ? `<i class="acct-dot" aria-label="입력할 정보가 있어요"></i>` : ""}</button><button type="button" class="ghost acct-out">로그아웃</button>`;
    wrap.querySelector(".acct-me").addEventListener("click", () => openProfile(false));
    wrap.querySelector(".acct-out").addEventListener("click", () => Session.logout());
    nav.prepend(wrap);
    // 임시 비밀번호이거나 사업자 정보가 비어 있으면 바로 내 정보를 열어요
    if (needs(acc)) setTimeout(() => openProfile(true), 300);
  }
  // 관리자 미리보기: 관리자 키로 로그인한 기기에서는 주문 화면을 볼 수 있어요 (발주는 막혀 있어요)
  function previewBar() {
    const nav = document.querySelector(".top-actions");
    if (nav) {
      const wrap = document.createElement("span");
      wrap.className = "acct";
      wrap.innerHTML = `<span class="acct-name preview">관리자 미리보기</span><a class="top-link blue" href="admin.html">관리자 화면 ›</a>`;
      const gs = window.PREVIEW_GRADES || [];
      if (gs.length) {
        // 어느 등급 거래처가 보는 가격으로 볼지 골라요
        const lab = document.createElement("label");
        lab.className = "grade-pick";
        lab.innerHTML = `<span>등급</span><select aria-label="미리보기 등급">${gs.map((g) =>
          `<option value="${esc(g.name)}"${g.name === window.PRICE_GRADE ? " selected" : ""}>${esc(g.name)} (${Math.round(g.rate * 100)}%)</option>`).join("")}</select>`;
        lab.querySelector("select").addEventListener("change", (e) => {
          try { sessionStorage.setItem(GRADE_KEY, e.target.value); } catch {}
          location.reload();
        });
        wrap.prepend(lab);
      }
      nav.replaceChildren(wrap);
    }
    const note = document.createElement("div");
    note.className = "preview-note";
    note.textContent = "관리자 미리보기예요. 거래처가 보는 화면과 같지만, 발주하기는 할 수 없어요.";
    document.querySelector(".topbar")?.after(note);
  }
  // ---- 삼묘오피스에서 동기화한 상품 목록 · 사진 (구글 시트 '상품 데이터' 탭) ----
  // 로그인하면 Apps Script가 catalog 를 같이 줘요. 없으면 예전처럼 data/locked.js 를 풀어 써요.
  const okCatalog = (c) => !!(c && Array.isArray(c.products) && c.products.length);
  const driveImg = (id) => `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w600`;
  function applyCatalog(c) {
    window.PRODUCTS_RAW = c.products;
    window.PRODUCTS_UPDATED_AT = c.updatedAt || "";
    window.DISCONTINUED_SKUS = Array.isArray(c.hide) ? c.hide : (window.DISCONTINUED_SKUS || []);
    window.NEW_PRODUCTS = Object.assign({}, window.NEW_PRODUCTS || {}, c.newDates || {});
    const urls = {}, fallback = {};
    const repo = new Set(window.PRODUCT_IMAGES || []);
    const v = window.PRODUCT_IMAGES_VERSION ? `?v=${window.PRODUCT_IMAGES_VERSION}` : "";
    for (const [sku, id] of Object.entries(c.images || {})) {
      if (!/^[\w-]{10,}$/.test(String(id))) continue;
      urls[sku] = driveImg(id);
      if (repo.has(sku)) fallback[urls[sku]] = `images/${sku}.jpg${v}`;
    }
    window.PRODUCT_IMAGE_URLS = urls;
    window.PRODUCT_IMAGES = [...new Set([...repo, ...Object.keys(urls)])];
    // 드라이브 사진이 안 뜨면 GitHub에 있는 예전 사진으로 바꿔요 (그 사진도 없으면 원래대로 빈칸)
    window.addEventListener("error", (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || img.dataset.fb) return;
      const alt = fallback[img.src];
      if (!alt) return;
      img.dataset.fb = "1"; img.src = alt; e.stopPropagation();
    }, true);
  }
  // ---- 사입가 등급 ----
  // 거래처: pricing = { grade, rate, rates } — 내 등급의 비율과 등급별 제품 비율
  // 관리자 미리보기: pricing = { grades: [{ name, rate }], table: { 등급: { SKU: 비율 } } } — 보고 싶은 등급을 골라요
  const GRADE_KEY = "samyo-preview-grade";
  function applyPricing(pr) {
    window.PRODUCT_RATES = {}; window.BASE_RATE = 0; window.PRICE_GRADE = ""; window.BEST_SKUS = []; window.PRODUCT_LINKS = {};
    if (!pr) return;
    window.BEST_SKUS = Array.isArray(pr.best) ? pr.best : [];   // 관리자가 고른 BEST 상품
    window.PRODUCT_LINKS = pr.links && typeof pr.links === "object" ? pr.links : {};   // 상품 자세히 보기 (스마트스토어)
    if (Array.isArray(pr.grades) && pr.grades.length) {
      let want = "";
      try { want = sessionStorage.getItem(GRADE_KEY) || ""; } catch {}
      const g = pr.grades.find((x) => x.name === want) || pr.grades[0];
      window.PREVIEW_GRADES = pr.grades;
      window.PRICE_GRADE = g.name; window.BASE_RATE = g.rate;
      window.PRODUCT_RATES = (pr.table && pr.table[g.name]) || {};
    } else {
      window.PRICE_GRADE = pr.grade || ""; window.BASE_RATE = pr.rate > 0 ? pr.rate : 0;
      window.PRODUCT_RATES = pr.rates || {};
    }
  }
  async function enter(s) {
    // 사입가 비율: 등급 비율 + 등급별 제품 비율 (관리자가 주문 화면에서 바꾼 것)
    applyPricing(s.pricing);
    if (okCatalog(s.catalog)) applyCatalog(s.catalog);
    else if (NEEDS_DATA) {
      const data = await decrypt(s.dataKey);
      window.PRODUCTS_RAW = data.products;
      window.PRODUCTS_UPDATED_AT = data.updatedAt || "";
    }
    document.getElementById("site-gate")?.remove();
    document.documentElement.classList.remove("locked");
    if (Session.preview) previewBar(); else accountChip(s.account);
    loadNext();
  }

  // ---- 화면 ----
  const css = `
  html.locked body > *:not(#site-gate){visibility:hidden}
  #site-gate{position:fixed;inset:0;z-index:9999;overflow:auto;display:grid;place-items:center;padding:24px;background:#f4f3f1;
    font-family:Pretendard Variable,Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;color:#1b2533}
  #site-gate .card{width:min(400px,100%);background:#fff;border-radius:24px;padding:30px 26px 24px;text-align:center;
    box-shadow:0 2px 6px rgba(0,27,55,.06),0 18px 40px rgba(0,27,55,.10)}
  #site-gate img{height:84px;margin:-6px auto 8px;display:block}
  #site-gate h1{font-size:20px;margin:0 0 6px;letter-spacing:-.02em}
  #site-gate .lead{margin:0 0 18px;color:#8a919b;font-size:14px;line-height:1.5}
  #site-gate form{display:grid;gap:8px;text-align:left}
  #site-gate label{font-size:13px;color:#4e5968;display:grid;gap:4px}
  #site-gate input{width:100%;box-sizing:border-box;height:48px;border-radius:12px;border:0;background:#f2f1ef;padding:0 14px;
    font:inherit;font-size:16px;color:inherit;outline:none}
  #site-gate input:focus{box-shadow:0 0 0 2px #1e4d76}
  #site-gate .go{width:100%;height:52px;margin-top:8px;border:0;border-radius:14px;background:#b92f38;color:#fff;
    font:inherit;font-size:16px;font-weight:700;cursor:pointer}
  #site-gate .go:disabled{opacity:.6;cursor:default}
  #site-gate .err{color:#d6343f;font-size:13px;min-height:18px;margin:6px 0 0;text-align:center}
  #site-gate .swap{margin:14px 0 0;font-size:14px;color:#8a919b}
  #site-gate .swap button{border:0;background:none;color:#1e4d76;font:inherit;font-weight:700;cursor:pointer;padding:4px}
  #site-gate .two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}
  #site-gate .hint{font-size:12px;color:#9aa1aa;margin:-2px 0 2px}
  #site-gate .admin-in{margin:18px 0 0;padding-top:14px;border-top:1px solid #f0efed;font-size:13px}
  #site-gate .admin-in a{color:#9aa1aa;text-decoration:none;padding:6px}
  #site-gate .admin-in a:hover{color:#1e4d76;text-decoration:underline}
  #site-gate .okbox{background:#e8f7ef;color:#11804c;border-radius:14px;padding:16px;font-size:14px;line-height:1.6;margin:4px 0 0}
  #site-gate .card.wide{width:min(560px,100%)}
  #site-gate .hint.center{text-align:center;margin:10px 0 0}
  #site-gate .pf label b{color:#d6343f;font-weight:600;margin-left:2px}
  #site-gate .pf .file input{width:1px;height:1px;padding:0}
  #site-gate .pf .pf-row .sub{height:48px}
  #site-gate .pf .note{font-size:12px;color:#9aa1aa;margin:-4px 0 0}
  #site-gate .pf .sec{margin:8px 0 0;padding-top:12px;border-top:1px solid #f0efed;font-size:14px;font-weight:700}`;

  let box;
  function frame(inner, wide) {
    if (!box) {
      const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
      box = document.createElement("div"); box.id = "site-gate";
      document.body.appendChild(box);
    }
    box.scrollTop = 0;
    box.innerHTML = `<div class="card${wide ? " wide" : ""}"><img src="images/logo.png" alt="삼묘상점"><h1>삼묘상점 거래처 전용</h1>${inner}</div>`;
    return box;
  }
  function message(msg) { frame(`<p class="lead">${esc(msg)}</p>`); }

  function showLogin(msg) {
    const b = frame(`<p class="lead">가입 승인을 받은 메일 주소로 로그인해 주세요.</p>
      <form autocomplete="on">
        <label>메일 주소<input name="loginId" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>
        <label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="go" type="submit">로그인</button>
        <p class="err" role="alert">${esc(msg || "")}</p>
      </form>
      <p class="swap">처음이신가요? <button type="button" data-to="signup">가입 신청</button></p>
      <p class="hint center">비밀번호를 잊었다면 삼묘상점에 연락해 주세요. 임시 비밀번호를 알려 드려요.</p>
      <p class="admin-in"><a href="admin.html">삼묘상점 관리자 로그인</a></p>`);
    const form = b.querySelector("form"), btn = b.querySelector(".go"), err = b.querySelector(".err");
    // 예전 영문 아이디로도 로그인할 수 있게 메일 모양 검사는 하지 않아요
    form.elements.loginId.type = "text";
    form.elements.loginId.setAttribute("inputmode", "email");
    b.querySelector("[data-to]").addEventListener("click", () => showSignup());
    form.elements.loginId.focus();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      btn.disabled = true; btn.textContent = "확인 중…"; err.textContent = "";
      try {
        const r = await call("login", { loginId: form.elements.loginId.value.trim(), password: form.elements.password.value });
        const s = { token: r.token, account: r.account, dataKey: r.dataKey, catalog: r.catalog || null, pricing: r.pricing || null };
        Session.set(s);
        await enter(s);
      } catch (x) {
        err.textContent = x.message === "bad" ? "상품 데이터를 열지 못했어요. 삼묘상점에 알려 주세요." : x.message;
        btn.disabled = false; btn.textContent = "로그인";
      }
    });
  }

  // 빈 필수 칸의 이름 (별표 빼고)
  const labelOf = (el) => ((el.closest("label")?.querySelector(".lb") || {}).textContent || "필수 정보").replace("*", "").trim();

  function showSignup() {
    const PF = window.ProfileForm;
    const b = frame(`<p class="lead">가입 신청을 보내면 삼묘상점에서 확인 후 승인해 드려요.<br>세금계산서 발행을 위해 사업자 정보를 정확히 적어 주세요.</p>
      <form autocomplete="on" class="pf" novalidate>
        <label><span class="lb">메일 주소 (로그인 아이디)<b aria-hidden="true">*</b></span><input name="email" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" required maxlength="100"></label>
        <div class="two">
          <label><span class="lb">비밀번호<b aria-hidden="true">*</b></span><input name="password" type="password" autocomplete="new-password" required minlength="6"></label>
          <label><span class="lb">비밀번호 확인<b aria-hidden="true">*</b></span><input name="password2" type="password" autocomplete="new-password" required minlength="6"></label>
        </div>
        <p class="note">6자 이상 · 삼묘상점도 알 수 없게 암호화해 저장해요</p>
        <p class="sec">사업자 정보</p>
        ${PF.fields({}, { sameEmail: true })}
        <button class="go" type="submit">가입 신청</button>
        <p class="err" role="alert"></p>
      </form>
      <p class="swap">이미 승인을 받았나요? <button type="button" data-to="login">로그인</button></p>`, true);
    const form = b.querySelector("form"), btn = b.querySelector(".go"), err = b.querySelector(".err");
    PF.bind(form, { email: () => form.elements.email.value.trim() });
    b.querySelector("[data-to]").addEventListener("click", () => showLogin());
    form.elements.email.focus();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.textContent = "";
      const bad = [...form.querySelectorAll("[required]")].find((el) => el.type === "file" ? !el.files.length : !el.value.trim());
      if (bad) { err.textContent = `${labelOf(bad)}을(를) 넣어 주세요.`; bad.focus(); return; }
      if (!form.elements.email.checkValidity()) { err.textContent = "메일 주소를 바르게 넣어 주세요."; return; }
      if (form.elements.password.value.length < 6) { err.textContent = "비밀번호는 6자 이상으로 정해 주세요."; return; }
      if (form.elements.password.value !== form.elements.password2.value) { err.textContent = "비밀번호 두 개가 서로 달라요."; return; }
      btn.disabled = true; btn.textContent = "보내는 중…";
      try {
        const { profile, cert } = await PF.read(form);
        const email = form.elements.email.value.trim().toLowerCase();
        await call("signup", { email, password: form.elements.password.value, profile, cert });
        const done = frame(`<div class="okbox"><b>가입 신청을 보냈어요.</b><br>삼묘상점에서 승인하면 <b>${esc(email)}</b> 와 정한 비밀번호로 로그인할 수 있어요.</div>
          <p class="swap"><button type="button" data-to="login">로그인 화면으로</button></p>`);
        done.querySelector("[data-to]").addEventListener("click", () => showLogin());
      } catch (x) {
        err.textContent = x.message;
        btn.disabled = false; btn.textContent = "가입 신청";
      }
    });
  }

  // ---- 내 정보 · 비밀번호 바꾸기 ----
  // 임시 비밀번호로 들어왔거나 사업자 정보가 비어 있으면 처음에 바로 열고, 다 채울 때까지 닫을 수 없어요.
  const needs = (a) => !!(a && (a.mustChange || (a.missing && a.missing.length)));
  function openProfile(force) {
    const PF = window.ProfileForm, a = Session.account;
    if (!PF || !a) return;
    const d = PF.modal(`
      <h2>내 정보</h2>
      <p class="lead">${a.email ? `로그인 메일 <b>${esc(a.email)}</b>` : `아이디 <b>${esc(a.id)}</b>`} · 세금계산서는 아래 정보로 발행돼요.</p>
      ${a.mustChange ? `<p class="warn"><b>임시 비밀번호로 로그인했어요.</b> 아래에서 새 비밀번호로 바꿔 주세요.</p>` : ""}
      ${a.missing && a.missing.length ? `<p class="warn">발주하려면 <b>${esc(a.missing.join(", "))}</b>을(를) 채워 주세요.</p>` : ""}
      <form class="pf" novalidate>
        ${PF.fields(a, {})}
        <p class="sec">비밀번호 바꾸기${a.mustChange ? "" : ` <small style="font-weight:400;color:#9aa1aa">(바꿀 때만 적어 주세요)</small>`}</p>
        <label>지금 비밀번호${a.mustChange ? " (받은 임시 비밀번호)" : ""}<input name="current" type="password" autocomplete="current-password"></label>
        <div class="two">
          <label>새 비밀번호<input name="next" type="password" autocomplete="new-password" minlength="6"></label>
          <label>새 비밀번호 확인<input name="next2" type="password" autocomplete="new-password" minlength="6"></label>
        </div>
        <p class="err" role="alert"></p>
        <div class="acts">
          <button type="button" class="ghost" data-out>로그아웃</button><span class="sp"></span>
          ${force ? "" : `<button type="button" data-close>닫기</button>`}
          <button type="submit" class="go">저장</button>
        </div>
      </form>`);
    const form = d.querySelector("form"), err = d.querySelector(".err"), btn = d.querySelector(".go");
    PF.bind(form, { email: () => a.email });
    if (force) d.addEventListener("cancel", (e) => e.preventDefault());   // Esc 로 닫히지 않게
    d.querySelector("[data-close]")?.addEventListener("click", () => d.close());
    d.querySelector("[data-out]").addEventListener("click", () => Session.logout());
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.textContent = "";
      const f = form.elements, pw = { cur: f.current.value, next: f.next.value, next2: f.next2.value };
      const bad = [...form.querySelectorAll("[required]")].find((el) => el.type === "file" ? !el.files.length : !el.value.trim());
      if (bad) { err.textContent = `${labelOf(bad)}을(를) 넣어 주세요.`; bad.focus(); return; }
      const wantPw = a.mustChange || pw.cur || pw.next || pw.next2;
      if (wantPw) {
        if (!pw.cur) { err.textContent = "지금 비밀번호를 넣어 주세요."; f.current.focus(); return; }
        if (pw.next.length < 6) { err.textContent = "새 비밀번호는 6자 이상으로 정해 주세요."; f.next.focus(); return; }
        if (pw.next !== pw.next2) { err.textContent = "새 비밀번호 두 개가 서로 달라요."; f.next2.focus(); return; }
      }
      btn.disabled = true; btn.textContent = "저장 중…";
      try {
        const token = Session.token;
        let acc = null;
        if (wantPw) {
          acc = (await call("changePassword", { token, current: pw.cur, password: pw.next })).account;
          // 비밀번호는 바뀌었어요: 정보 저장이 실패해도 다시 바꾸지 않게 비워 둬요
          f.current.value = f.next.value = f.next2.value = ""; a.mustChange = false;
          Session.set({ ...Session.get(), account: acc });
        }
        const { profile, cert } = await PF.read(form);
        acc = (await call("updateProfile", { token, profile, cert })).account;
        Session.set({ ...Session.get(), account: acc });
        d.close();
        document.querySelectorAll(".acct-name:not(.preview)").forEach((el) => { el.textContent = acc.company; });
        if (!needs(acc)) document.querySelectorAll(".acct-dot").forEach((el) => el.remove());
        const form2 = document.getElementById("orderForm");
        if (form2 && form2.elements.company) form2.elements.company.value = acc.company;
        if (needs(acc)) openProfile(true);
        else toast2(wantPw ? "비밀번호와 정보를 저장했어요" : "내 정보를 저장했어요");
      } catch (x) {
        err.textContent = x.message;
        btn.disabled = false; btn.textContent = "저장";
      }
    });
  }
  function toast2(m) { if (typeof window.toast === "function") window.toast(m); }
  window.openProfile = () => openProfile(false);

  async function start() {
    document.documentElement.classList.add("locked");
    // 예전에 이 기기에 남겨 두던 로그인 정보는 지워요 (지금은 창을 닫으면 로그아웃)
    try { for (const k of ["samyo-session", "samyo-admin-key", "samyo-wholesale-cart", "samyo-wholesale-form"]) localStorage.removeItem(k); } catch {}
    if (!ENDPOINT) { message("아직 준비 중이에요. 삼묘상점에 문의해 주세요."); return; }
    if (NEEDS_DATA && (!L || !window.crypto?.subtle)) {
      message(!L ? "데이터를 불러오지 못했어요." : "이 브라우저에서는 열 수 없어요. 크롬이나 사파리로 열어 주세요.");
      return;
    }
    // 관리자 미리보기: 관리자 화면의 "주문 화면 보기"(?preview)로 왔거나,
    // 거래처로 로그인하지 않았는데 이 기기에 관리자 키가 있으면
    async function tryPreview() {
      let key = "";
      try { key = sessionStorage.getItem("samyo-admin-key") || ""; } catch {}
      if (!NEEDS_DATA || !key) return false;
      try {
        const r = await call("adminData", { key });
        Session.preview = true;
        await enter({ dataKey: r.dataKey, account: null, catalog: r.catalog || null, pricing: r.pricing || null });
        return true;
      } catch { Session.preview = false; return false; }
    }
    const s = Session.get();
    if (/[?&]preview\b/.test(location.search) && await tryPreview()) return;
    if (!s || !s.token) {
      if (!(await tryPreview())) showLogin();
      return;
    }
    try { await enter(s); }
    catch { Session.clear(); showLogin(); return; }
    // 계정이 정지됐거나 상품 열쇠가 바뀌었는지 뒤에서 확인
    try {
      const r = await call("me", { token: s.token });
      // 상품 목록이나 사입가(등급 · 비율)가 바뀌었으면 다시 열어요
      const catChanged = JSON.stringify(r.catalog || null) !== JSON.stringify(s.catalog || null) ||
        JSON.stringify(r.pricing || null) !== JSON.stringify(s.pricing || null);
      if (catChanged || r.dataKey !== s.dataKey || JSON.stringify(r.account) !== JSON.stringify(s.account)) {
        Session.set({ ...s, account: r.account, dataKey: r.dataKey, catalog: r.catalog || null, pricing: r.pricing || null });
        // 상품 목록이 새로 동기화됐으면 다시 열어서 반영 (고르던 상품은 그대로 남아요)
        if (r.dataKey !== s.dataKey || catChanged) location.reload();
      }
    } catch (x) {
      if (/로그인이 필요/.test(x.message)) { Session.clear(); location.reload(); }
    }
  }
  start();
})();
