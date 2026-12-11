// 구글 Apps Script(구글 시트)와 통신 — 발주 저장 · 내 발주 조회 · 관리자 기능
// 거래처 요청에는 로그인 토큰(window.Session)을, 관리자 요청에는 관리자 키를 붙여 보냅니다.
(function () {
  "use strict";

  const ENDPOINT = String((window.ORDER_CONFIG || {}).appsScriptUrl || "").trim();

  async function call(action, payload) {
    if (!ENDPOINT) throw new Error("구글 시트에 연결되지 않았어요 (config.js 의 appsScriptUrl)");
    let res;
    try {
      // text/plain 으로 보내야 Apps Script가 추가 확인(preflight) 없이 받습니다.
      res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action, ...payload }),
      });
    } catch {
      throw new Error("서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요");
    }
    if (!res.ok) throw new Error(`서버 응답 오류 (${res.status})`);
    let data;
    try { data = await res.json(); } catch { throw new Error("서버 응답을 읽지 못했어요"); }
    if (!data.ok) throw new Error(data.error || "요청을 처리하지 못했어요");
    return data;
  }

  // 거래처 요청: 로그인이 풀렸으면 로그인 화면으로
  async function partner(action, payload) {
    try {
      return await call(action, { token: window.Session ? window.Session.token : "", ...payload });
    } catch (err) {
      if (/로그인이 필요/.test(err.message) && window.Session) { window.Session.clear(); location.reload(); }
      throw err;
    }
  }

  window.OrderAPI = {
    remote: !!ENDPOINT,

    // ---- 거래처 ----
    /** 발주 접수 → 발주번호가 붙은 주문 */
    async submitOrder(order) { return (await partner("order", { order })).order; },
    /** 내 발주만 */
    async myOrders() { return (await partner("myOrders", {})).orders; },
    /** 발주 고치기 → { mode: "edited"(바로 수정) | "requested"(수정 요청), order } */
    async editOrder(id, order) { const r = await partner("editOrder", { id, order }); return { mode: r.mode, order: r.order }; },
    /** 고르던 상품 임시 저장 → 저장 시각 */
    async saveDraft(draft) { return (await partner("saveDraft", { draft })).savedAt; },
    /** 임시 저장한 내용 (없으면 null) */
    async getDraft() { return (await partner("getDraft", {})).draft; },

    // ---- 관리자 ----
    /** 상품 사진(드라이브 파일 ID) 목록 { SKU: id } */
    async catalogImages(key) { const r = await call("adminData", { key }); return (r.catalog && r.catalog.images) || {}; },
    async verifyKey(key) { await call("auth", { key }); return true; },
    async adminOrders(key) { return (await call("adminOrders", { key })).orders; },
    /** status = "new" | "confirmed" | "shipped" */
    async setStatus(id, status, key) { return (await call("status", { id, status, key })).order; },
    /** 수정 요청 반영(accept=true) / 거절 */
    async resolveRequest(id, accept, key) { return (await call("resolveRequest", { id, accept, key })).order; },
    /** 발주 삭제 (구글 시트의 숨긴 '삭제된 발주' 시트로 옮겨져요) */
    async deleteOrder(id, key) { await call("deleteOrder", { id, key }); return true; },
    /** 등급별 제품 사입가 비율 (rate = 소비자가 대비 0.01~1, "" 이면 등급 비율로) → 그 등급의 바뀐 전체 비율 */
    async setRate(sku, rate, key, grade) { return (await call("setRate", { sku, rate, key, grade })).rates; },
    /** BEST 표시 켜기 · 끄기 → BEST SKU 목록 */
    async setBest(sku, on, key) { return (await call("setBest", { sku, on: !!on, key })).best; },
    async setLink(sku, url, name, key) { return (await call("setLink", { sku, url: url || "", name: name || "", key })).links; },
    /** { accounts, grades } */
    /** 거래명세서 메일 보내기 → { sentAt, to } */
    async sendStatement(mail, key) { return call("sendStatement", { mail, key }); },
    async accounts(key) { const r = await call("accounts", { key }); return { accounts: r.accounts, grades: r.grades || [] }; },
    /** 거래처 등급 바꾸기 → 바뀐 거래처 */
    /** 거래처 미리 등록 → { account, password(임시) } */
    async createAccount(profile, grade, cert, key, password) { const r = await call("createAccount", { profile, grade, cert, key, password: password || "" }); return { account: r.account, password: r.password }; },
    /** 거래처 정보 고치기 → 바뀐 거래처 */
    async updateAccount(id, profile, cert, key) { return (await call("updateAccount", { id, profile, cert, key })).account; },
    async setGrade(id, grade, key) { return (await call("setGrade", { id, grade, key })).account; },
    /** 등급 목록 저장 [{ name, rate, isDefault, from }] → 저장된 등급 목록 */
    async saveGrades(grades, key) { return (await call("saveGrades", { grades, key })).grades; },
    /** status = "pending" | "approved" | "stopped" */
    async setAccount(id, status, key) { return (await call("setAccount", { id, status, key })).account; },
    /** 임시 비밀번호를 만들어 돌려줘요 */
    async resetPassword(id, key) { return (await call("resetPassword", { id, key })).password; },
  };
})();
