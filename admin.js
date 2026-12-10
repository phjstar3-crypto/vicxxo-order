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
          <b>${esc(a.company)}</b>
          <small>아이디 <code>${esc(a.id)}</code> · ${esc(a.person)} · ${esc(a.phone)}</small>
          <small>가입 신청 ${when(a.createdAt)}${a.approvedAt ? ` · 승인 ${when(a.approvedAt)}` : ""}</small>
        </div>
        <div class="acc-act">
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
    b.disabled = true;
    try {
      if (b.dataset.act === "reset") {
        const pw = await API.resetPassword(id, key);
        $("#pwFor").textContent = `${a.company} (${a.id})`;
        $("#pwValue").textContent = pw;
        $("#pwDialog").showModal();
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

  document.addEventListener("admin-key", (e) => { if (e.detail) load(); else { state.list = []; render(); } });
  load(); // 승인 대기 숫자를 탭에 보여 주려고 처음에 한 번 불러와요
})();
