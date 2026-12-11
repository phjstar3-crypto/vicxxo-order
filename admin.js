// 관리자 화면의 '거래처 관리' 탭 — 가입 승인 · 정지 · 비밀번호 초기화
(function () {
  "use strict";

  const API = window.OrderAPI;
  const $ = (s) => document.querySelector(s);
  const { esc } = window.OrderDoc;
  const toast = (m) => window.toast(m);
  // grades: 저장된 등급, draft: 고치는 중인 등급 [{ name, rate(%), isDefault, from }]
  const state = { list: [], grades: [], draft: [], dirty: false, filter: "pending", tab: "orders" };
  const pct = (r) => Math.round(r * 1000) / 10;
  const when = (iso) => (iso ? new Date(iso).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }) : "-");

  function onKeyError(err) {
    if (/관리자 키/.test(err.message)) window.AdminKey.expired(err.message);
    else toast(err.message);
  }

  async function load() {
    if (!window.AdminKey.get()) { state.list = []; state.grades = []; resetDraft(); render(); return; }
    try {
      const r = await API.accounts(window.AdminKey.get());
      state.list = r.accounts; state.grades = r.grades;
      if (!state.dirty) resetDraft();
      render();
    } catch (err) { onKeyError(err); }
  }

  // ---- 사입가 등급 ----
  function resetDraft() {
    state.draft = state.grades.map((g) => ({ name: g.name, rate: pct(g.rate), isDefault: !!g.isDefault, from: g.name }));
    state.dirty = false;
  }
  function renderGrades() {
    const box = $("#gradeList");
    if (!state.grades.length && !state.draft.length) {
      box.innerHTML = `<p class="list-empty">${window.AdminKey.get() ? "등급을 불러오는 중이에요 (Apps Script를 새 버전으로 배포해야 보여요)" : "관리자 로그인 후 볼 수 있어요"}</p>`;
    } else {
      const count = (name) => state.list.filter((a) => a.status !== "stopped" && a.grade === name).length;
      box.innerHTML = state.draft.map((g, i) => `
        <div class="grade-row" data-i="${i}">
          <input type="text" data-f="name" maxlength="20" value="${esc(g.name)}" aria-label="등급 이름" placeholder="등급 이름" />
          <label class="pct">소비자가의 <input type="number" data-f="rate" min="1" max="100" step="0.5" inputmode="decimal" value="${esc(g.rate)}" aria-label="${esc(g.name)} 사입가 비율" /> %</label>
          <label class="def"><input type="radio" name="gradeDefault" data-f="def"${g.isDefault ? " checked" : ""} /> 신규 기본</label>
          <span class="cnt">${g.from ? `거래처 ${count(g.from)}곳` : "새 등급"}</span>
          <button type="button" class="del" data-del${state.draft.length < 2 ? " disabled" : ""}>삭제</button>
        </div>`).join("");
    }
    $("#gradeSave").disabled = !state.dirty;
    $("#gradeAdd").disabled = !state.grades.length;
  }
  $("#gradeList").addEventListener("input", (e) => {
    const row = e.target.closest(".grade-row"); if (!row) return;
    const g = state.draft[Number(row.dataset.i)], f = e.target.dataset.f;
    if (f === "name") g.name = e.target.value;
    else if (f === "rate") g.rate = e.target.value;
    else if (f === "def") state.draft.forEach((x) => { x.isDefault = x === g; });
    state.dirty = true;
    $("#gradeSave").disabled = false;
  });
  $("#gradeList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    const i = Number(b.closest(".grade-row").dataset.i), g = state.draft[i];
    const n = g.from ? state.list.filter((a) => a.grade === g.from).length : 0;
    if (n && !confirm(`'${g.from}' 등급 거래처 ${n}곳은 신규 기본 등급으로 바뀌고, 이 등급에서 바꾼 제품별 비율은 지워져요. 삭제할까요? (등급 저장을 눌러야 반영돼요)`)) return;
    state.draft.splice(i, 1);
    if (!state.draft.some((x) => x.isDefault)) state.draft[0].isDefault = true;
    state.dirty = true;
    renderGrades();
  });
  $("#gradeAdd").addEventListener("click", () => {
    state.draft.push({ name: "", rate: 60, isDefault: false, from: "" });
    state.dirty = true;
    renderGrades();
    const ins = document.querySelectorAll('#gradeList input[data-f="name"]');
    ins[ins.length - 1]?.focus();
  });
  $("#gradeSave").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    const list = state.draft.map((g) => ({ name: String(g.name).trim(), rate: Number(g.rate) / 100, isDefault: g.isDefault, from: g.from }));
    const bad = list.find((g) => !g.name || !(g.rate >= 0.01 && g.rate <= 1));
    if (bad) { toast(bad.name ? `${bad.name}: 비율은 1~100% 사이로 넣어 주세요` : "등급 이름을 넣어 주세요"); return; }
    b.disabled = true;
    try {
      state.grades = await API.saveGrades(list, window.AdminKey.get());
      state.dirty = false;
      await load();
      toast("사입가 등급을 저장했어요. 거래처 화면은 다음에 열 때 바뀌어요");
    } catch (err) { onKeyError(err); b.disabled = false; }
  });

  function render() {
    const pending = state.list.filter((a) => a.status === "pending").length;
    const badge = $("#pendingBadge");
    badge.hidden = !pending; badge.textContent = pending;
    for (const b of document.querySelectorAll(".acc-seg button")) {
      const n = state.list.filter((a) => a.status === b.dataset.af).length;
      b.textContent = `${{ pending: "승인 대기", approved: "승인", stopped: "정지" }[b.dataset.af]} ${n}`;
    }
    const rows = state.list.filter((a) => a.status === state.filter)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    $("#accList").innerHTML = rows.length ? rows.map((a) => `
      <div class="acc-row" data-id="${esc(a.id)}">
        <div class="acc-who">
          <b>${esc(a.company)}${a.mustChange ? ` <span class="acc-tag">임시 비밀번호</span>` : ""}${a.missing && a.missing.length ? ` <span class="acc-tag warn" title="${esc(a.missing.join(", "))}">정보 ${a.missing.length}개 비어 있음</span>` : ""}</b>
          <small>메일 <code>${esc(a.id)}</code> · ${esc(a.person || "-")} · ${esc(a.phone || "-")}</small>
          <small>${a.bizNo ? `사업자 ${esc(a.bizNo)} · 대표 ${esc(a.ceo || "-")} · ` : ""}${a.taxEmail ? `계산서 ${esc(a.taxEmail)} · ` : ""}${a.certUrl ? `<a href="${esc(/^https:\/\//.test(a.certUrl) ? a.certUrl : "#")}" target="_blank" rel="noopener">사업자등록증 ↗</a>` : "사업자등록증 없음"}</small>
          <small>가입 ${when(a.createdAt)}${a.approvedAt ? ` · 승인 ${when(a.approvedAt)}` : ""}${a.memo ? ` · 메모: ${esc(a.memo)}` : ""}</small>
        </div>
        <div class="acc-act">
          <button type="button" data-act="info">정보</button>
          ${state.grades.length && a.status !== "stopped" ? `<label class="acc-grade">등급 <select data-grade aria-label="${esc(a.company)} 등급">${state.grades.map((g) =>
            `<option value="${esc(g.name)}"${g.name === a.grade ? " selected" : ""}>${esc(g.name)} · ${pct(g.rate)}%</option>`).join("")}</select></label>` : ""}
          ${a.status === "pending" ? `<button type="button" class="primary" data-act="approved">승인</button><button type="button" data-act="stopped">거절</button>` : ""}
          ${a.status === "approved" ? `<button type="button" data-act="reset">비밀번호 초기화</button><button type="button" data-act="stopped">이용 정지</button>` : ""}
          ${a.status === "stopped" ? `<button type="button" data-act="approved">다시 승인</button>` : ""}
        </div>
      </div>`).join("")
      : `<p class="list-empty">${{ pending: "승인을 기다리는 가입 신청이 없어요", approved: "승인한 거래처가 없어요", stopped: "정지한 거래처가 없어요" }[state.filter]}</p>`;
    renderGrades();
  }

  // ---- 거래처 등급 바꾸기 (고르면 바로 저장) ----
  $("#accList").addEventListener("change", async (e) => {
    const sel = e.target.closest("select[data-grade]"); if (!sel) return;
    const id = sel.closest(".acc-row").dataset.id;
    const a = state.list.find((x) => x.id === id); if (!a) return;
    const before = a.grade;
    sel.disabled = true;
    try {
      Object.assign(a, await API.setGrade(id, sel.value, window.AdminKey.get()));
      toast(`${a.company}을(를) ${a.grade} 등급으로 바꿨어요`);
      renderGrades();
    } catch (err) { sel.value = before; onKeyError(err); }
    finally { sel.disabled = false; }
  });

  // ---- 탭 ----
  function showTab(tab) {
    state.tab = tab;
    for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-pressed", b.dataset.tab === tab);
    $("#ordersView").hidden = tab !== "orders";
    $("#accountsView").hidden = tab !== "accounts";
    if (tab === "accounts") load();
  }
  $(".tabs").addEventListener("click", (e) => { const b = e.target.closest("button[data-tab]"); if (b) showTab(b.dataset.tab); });
  $(".acc-seg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-af]"); if (!b) return;
    state.filter = b.dataset.af;
    for (const x of document.querySelectorAll(".acc-seg button")) x.setAttribute("aria-pressed", x === b);
    render();
  });
  // 새로고침 버튼은 지금 보고 있는 탭을 새로 불러와요
  $("#refresh").addEventListener("click", (e) => {
    if (state.tab === "accounts") { e.stopImmediatePropagation(); load().then(() => toast("거래처 목록을 새로 불러왔어요")); }
  }, true);

  // ---- 승인 · 정지 · 비밀번호 초기화 ----
  $("#accList").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const id = b.closest(".acc-row").dataset.id;
    const a = state.list.find((x) => x.id === id); if (!a) return;
    const key = window.AdminKey.get();
    if (b.dataset.act === "info") { accDialog(a); return; }
    if (b.dataset.act === "reset" && !confirm(`${a.company}의 비밀번호를 새 임시 비밀번호로 바꿀까요? 지금 비밀번호로는 더 이상 로그인할 수 없어요.`)) return;
    b.disabled = true;
    try {
      if (b.dataset.act === "reset") {
        const pw = await API.resetPassword(id, key);
        a.mustChange = true; render();
        showPw(a, pw);
      } else {
        const saved = await API.setAccount(id, b.dataset.act, key);
        Object.assign(a, saved);
        render();
        toast({ approved: `${a.company}을(를) 승인했어요`, stopped: `${a.company}을(를) ${a.approvedAt ? "이용 정지" : "거절"}했어요` }[b.dataset.act]);
      }
    } catch (err) { onKeyError(err); }
    finally { b.disabled = false; }
  });
  $("#pwCopy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#pwValue").textContent); toast("임시 비밀번호를 복사했어요"); }
    catch { toast("복사하지 못했어요. 직접 적어 주세요"); }
  });
  $("#pwClose").addEventListener("click", () => { $("#pwValue").textContent = ""; $("#pwDialog").close(); });


  // ---- 거래처 등록 (미리 가입) · 정보 보기 · 고치기 ----
  const PF = window.ProfileForm;
  // 처음 비밀번호는 이 창(탭)에서만 기억해요
  const INIT_PW = "samyo-init-pw";
  const initPw = () => { try { return sessionStorage.getItem(INIT_PW) || ""; } catch { return ""; } };
  function accDialog(a) {
    const isNew = !a;
    const v = a || {};
    const d = PF.modal(`
      <h2>${isNew ? "거래처 등록" : esc(v.company)}</h2>
      <p class="lead">${isNew
        ? "메일 주소와 상호만 있으면 등록돼요. 임시 비밀번호가 만들어지고, 거래처가 처음 로그인하면 비밀번호를 바꾸고 비어 있는 정보를 채우게 돼요."
        : `로그인 메일 <b>${esc(v.id)}</b> · 가입 ${when(v.createdAt)}${v.mustChange ? " · <b>임시 비밀번호 사용 중</b>" : ""}`}</p>
      ${!isNew && v.missing && v.missing.length ? `<p class="warn">비어 있는 정보: ${esc(v.missing.join(", "))}</p>` : ""}
      <form class="pf" novalidate>
        ${isNew ? `<label><span class="lb">메일 주소 (로그인 아이디)<b aria-hidden="true">*</b></span><input name="email" type="email" required maxlength="100" autocomplete="off"></label>
        <label>등급<select name="grade" class="pf-sel">${state.grades.map((g) => `<option value="${esc(g.name)}"${g.isDefault ? " selected" : ""}>${esc(g.name)} · ${pct(g.rate)}%</option>`).join("")}</select></label>
        <label><span class="lb">처음 비밀번호 (비우면 자동으로 만들어요 · 4자 이상)</span><input name="initPw" maxlength="100" autocomplete="off" spellcheck="false" value="${esc(initPw())}"></label>` : ""}
        ${PF.fields(v, { req: false, sameEmail: true })}
        ${!isNew && v.certUrl ? `<a class="pf-cert" href="${esc(/^https:\/\//.test(v.certUrl) ? v.certUrl : "#")}" target="_blank" rel="noopener">사업자등록증 보기 ↗</a>` : ""}
        <label>메모 (거래처에는 안 보여요)<input name="memo" maxlength="200" value="${esc(v.memo || "")}"></label>
        <p class="err" role="alert"></p>
        <div class="acts"><span class="sp"></span><button type="button" data-close>닫기</button><button type="submit" class="go">${isNew ? "등록하고 임시 비밀번호 만들기" : "저장"}</button></div>
      </form>`);
    const form = d.querySelector("form"), err = d.querySelector(".err"), btn = d.querySelector(".go");
    PF.bind(form, { email: () => (isNew ? form.elements.email.value.trim() : v.email) });
    d.querySelector("[data-close]").addEventListener("click", () => d.close());
    if (isNew) form.elements.initPw.addEventListener("input", () => { try { sessionStorage.setItem(INIT_PW, form.elements.initPw.value.trim()); } catch {} });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.textContent = "";
      if (isNew && !form.elements.email.value.trim()) { err.textContent = "메일 주소를 넣어 주세요."; return; }
      if (!form.elements.company.value.trim()) { err.textContent = "상호를 넣어 주세요."; return; }
      btn.disabled = true;
      try {
        const { profile, cert } = await PF.read(form);
        profile.memo = form.elements.memo.value.trim();
        const key = window.AdminKey.get();
        if (isNew) {
          profile.email = form.elements.email.value.trim().toLowerCase();
          const pw0 = form.elements.initPw.value.trim();
          if (pw0 && pw0.length < 4) throw new Error("처음 비밀번호는 4자 이상으로 정해 주세요");
          try { sessionStorage.setItem(INIT_PW, pw0); } catch {}
          const r = await API.createAccount(profile, form.elements.grade.value, cert, key, pw0);
          state.list.push(r.account);
          d.close();
          state.filter = "approved";
          for (const x of document.querySelectorAll(".acc-seg button")) x.setAttribute("aria-pressed", x.dataset.af === "approved");
          render();
          showPw(r.account, r.password);
        } else {
          Object.assign(v, await API.updateAccount(v.id, profile, cert, key));
          d.close(); render();
          toast(`${v.company} 정보를 저장했어요`);
        }
      } catch (x) { err.textContent = x.message; btn.disabled = false; if (/관리자 키/.test(x.message)) onKeyError(x); }
    });
  }
  $("#accAdd").addEventListener("click", () => {
    if (!window.AdminKey.get()) { toast("관리자 로그인 후 등록할 수 있어요"); return; }
    if (!state.grades.length) { toast("Apps Script를 새 버전으로 배포해야 써요"); return; }
    accDialog(null);
  });

  // 임시 비밀번호 창 + 거래처에 보낼 안내 문자
  let pwFor = null;
  function showPw(a, pw) {
    pwFor = a;
    $("#pwFor").textContent = `${a.company} (${a.id})`;
    $("#pwValue").textContent = pw;
    $("#pwDialog").showModal();
  }
  const siteUrl = () => new URL("./", location.href).href;
  $("#pwGuide").addEventListener("click", async () => {
    const a = pwFor || {};
    const text = `[삼묘상점] ${a.company || ""} 담당자님, 삼묘상점 도매 주문 사이트 계정을 만들어 두었어요.\n\n` +
      `주소: ${siteUrl()}\n로그인 메일: ${a.id || ""}\n임시 비밀번호: ${$("#pwValue").textContent}\n\n` +
      `처음 로그인하면 새 비밀번호로 바꾸고, 세금계산서 발행을 위한 사업자 정보와 사업자등록증을 올려 주세요.`;
    try { await navigator.clipboard.writeText(text); toast("안내 문자를 복사했어요. 문자나 카톡에 붙여 넣어 주세요"); }
    catch { toast("복사하지 못했어요"); }
  });

  document.addEventListener("admin-key", (e) => { if (e.detail) load(); else { state.list = []; render(); } });
  load(); // 승인 대기 숫자를 탭에 보여 주려고 처음에 한 번 불러와요
})();
