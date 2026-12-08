// 발주 저장 · 구글 시트 내보내기 · 발주 기록 조회
// config.js 의 appsScriptUrl 이 있으면 구글 Apps Script(구글 시트)와 통신하고,
// 비어 있으면 '데모 모드'로 이 브라우저(localStorage)에만 저장합니다.
(function () {
  "use strict";

  const CFG = window.ORDER_CONFIG || {};
  const ENDPOINT = (CFG.appsScriptUrl || "").trim();
  const DEMO_KEY = "samyo-orders-demo";

  async function call(action, payload) {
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

  const demo = {
    load() { try { return JSON.parse(localStorage.getItem(DEMO_KEY) || "[]"); } catch { return []; } },
    save(list) { localStorage.setItem(DEMO_KEY, JSON.stringify(list)); },
  };
  function nextId(list, iso) {
    const day = window.OrderDoc.dateKey(iso).slice(2).replace(/-/g, "");
    const n = list.filter((o) => String(o.id).startsWith(day + "-")).length + 1;
    return `${day}-${String(n).padStart(3, "0")}`;
  }

  window.OrderAPI = {
    remote: !!ENDPOINT,

    /** 발주 접수 → 발주번호가 붙은 주문을 돌려줍니다 */
    async submitOrder(order) {
      if (ENDPOINT) return (await call("order", { order })).order;
      const list = demo.load();
      const createdAt = new Date().toISOString();
      const saved = { ...order, id: nextId(list, createdAt), createdAt, status: "new", confirmedAt: "" };
      list.push(saved);
      demo.save(list);
      return saved;
    },

    /** 구글 시트로 내보내기 → 시트 주소 (데모 모드면 null) */
    async exportSheet(spec) {
      if (!ENDPOINT) return null;
      return (await call("export", { spec })).url;
    },

    /** 발주 기록 전체 (거래처 · 관리자 모두 볼 수 있음) */
    async listOrders() {
      if (ENDPOINT) return (await call("list", {})).orders;
      return demo.load();
    },

    /** 관리자 키 확인 */
    async verifyKey(key) {
      if (ENDPOINT) await call("auth", { key });
      return true;
    },

    /** 상태 바꾸기 (관리자): status = "new" | "confirmed" | "shipped" */
    async setStatus(id, status, key) {
      if (ENDPOINT) return (await call("status", { id, status, key })).order;
      const list = demo.load();
      const o = list.find((x) => x.id === id);
      if (!o) throw new Error("발주를 찾지 못했어요");
      o.status = status;
      o.confirmedAt = status === "new" ? "" : new Date().toISOString();
      demo.save(list);
      return o;
    },
  };
})();
