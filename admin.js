// 관리자 화면의 '거래처 관리' 탭 — 가입 승인 · 정지 · 비밀번호 초기화
(function () {
  "use strict";

  const API = window.OrderAPI;
  const $ = (s) => document.querySelector(s);
  const { esc } = window.OrderDoc;
  const toast = (m) => window.toast(m);
  const state = { list: [], filter: "pending", tab: "orders" };
  const when = (iso) => (iso ? new Date(iso).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }) : "-");

  function onKeyError(err) {
    if (/관리자 키/.test(err.message)) window.AdminKey.expired(err.message);
    else toast(err.message);
  }

  async function load() {
    if (!window.AdminKey.get()) { state.list = []; render(); return; }
    try {
      state.list = await API.accounts(window.AdminKey.get());
      render();
    } catch (err) { onKeyError(err); }
  }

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
          ${a.status === "pending" ? `<button type="button" class="primary" data-act="approved">승인</button><button type="button" data-act="stopped">거절</button>` : ""}
          ${a.status === "approved" ? `<button type="button" data-act="reset">비밀번호 초기화</button><button type="button" data-act="stopped">이용 정지</button>` : ""}
          ${a.status === "stopped" ? `<button type="button" data-act="approved">다시 승인</button>` : ""}
        </div>
      </div>`).join("")
      : `<p class="list-empty">${{ pending: "승인을 기다리는 가입 신청이 없어요", approved: "승인한 거래처가 없어요", stopped: "정지한 거래처가 없어요" }[state.filter]}</p>`;
  }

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
