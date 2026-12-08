// 비밀번호 화면 — 상품·가격 데이터와 구글 시트 주소는 data/locked.js 에 암호화되어 있어요.
// 비밀번호가 맞으면 풀어서 window.PRODUCTS_RAW 등에 넣고, data-next 에 적힌 스크립트를 차례로 불러옵니다.
// 한 번 맞히면 이 기기에서는 다시 묻지 않아요 (데이터를 새 비밀번호로 잠그면 다시 물어요).
(function () {
  "use strict";
  const me = document.currentScript;
  const NEXT = (me.dataset.next || "").split(/\s+/).filter(Boolean);
  const KEY_STORE = "samyo-gate-key";
  const L = window.LOCKED_DATA;

  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

  async function deriveRaw(pw) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: b64(L.salt), iterations: L.iter }, base, 256);
  }
  async function open(rawKey) {
    const key = await crypto.subtle.importKey("raw", rawKey, "AES-CBC", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv: b64(L.iv) }, key, b64(L.ct));
    const data = JSON.parse(new TextDecoder().decode(plain));
    if (!data || !Array.isArray(data.products)) throw new Error("bad");
    return data;
  }

  function apply(data) {
    window.PRODUCTS_RAW = data.products;
    window.PRODUCTS_UPDATED_AT = data.updatedAt || "";
    window.ORDER_CONFIG = Object.assign({}, window.ORDER_CONFIG || {}, { appsScriptUrl: data.appsScriptUrl || "" });
  }
  function loadNext(i = 0) {
    if (i >= NEXT.length) return;
    const s = document.createElement("script");
    s.src = NEXT[i];
    s.onload = () => loadNext(i + 1);
    document.body.appendChild(s);
  }
  function unlock(data) {
    apply(data);
    document.getElementById("site-gate")?.remove();
    document.documentElement.classList.remove("locked");
    loadNext();
  }

  // ---- 화면 ----
  const css = `
  html.locked body > *:not(#site-gate){visibility:hidden}
  #site-gate{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:24px;background:#f4f3f1;
    font-family:Pretendard Variable,Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;color:#1b2533}
  #site-gate form{width:min(380px,100%);background:#fff;border-radius:24px;padding:32px 28px 28px;text-align:center;
    box-shadow:0 2px 6px rgba(0,27,55,.06),0 18px 40px rgba(0,27,55,.10)}
  #site-gate img{height:88px;margin:-6px auto 10px;display:block}
  #site-gate h1{font-size:20px;margin:0 0 6px;letter-spacing:-.02em}
  #site-gate p{margin:0 0 20px;color:#8a919b;font-size:14px;line-height:1.5}
  #site-gate input{width:100%;box-sizing:border-box;height:52px;border-radius:14px;border:0;background:#f2f1ef;padding:0 16px;
    font:inherit;font-size:16px;color:inherit;outline:none}
  #site-gate input:focus{box-shadow:0 0 0 2px #1e4d76}
  #site-gate button{width:100%;height:52px;margin-top:12px;border:0;border-radius:14px;background:#b92f38;color:#fff;
    font:inherit;font-size:16px;font-weight:700;cursor:pointer}
  #site-gate button:disabled{opacity:.6;cursor:default}
  #site-gate .err{color:#d6343f;font-size:13px;min-height:18px;margin:10px 0 0}`;

  function showForm(msg) {
    const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    const box = document.createElement("div");
    box.id = "site-gate";
    box.innerHTML = `<form autocomplete="off">
      <img src="images/logo.png" alt="삼묘상점">
      <h1>삼묘상점 거래처 전용</h1>
      <p>전달받은 비밀번호를 입력해 주세요.</p>
      <input type="password" aria-label="비밀번호" placeholder="비밀번호" required>
      <button type="submit">들어가기</button>
      <p class="err" role="alert">${msg || ""}</p>
    </form>`;
    document.body.appendChild(box);
    const form = box.querySelector("form"), input = box.querySelector("input"), btn = box.querySelector("button"), err = box.querySelector(".err");
    input.focus();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      btn.disabled = true; btn.textContent = "확인 중…"; err.textContent = "";
      try {
        const raw = await deriveRaw(input.value);
        const data = await open(raw);
        try { localStorage.setItem(KEY_STORE, toB64(raw)); } catch {}
        unlock(data);
      } catch {
        err.textContent = "비밀번호가 맞지 않아요.";
        btn.disabled = false; btn.textContent = "들어가기";
        input.select();
      }
    });
  }

  async function start() {
    document.documentElement.classList.add("locked");
    if (!L || !window.crypto?.subtle) {
      showForm(!L ? "데이터를 불러오지 못했어요." : "이 브라우저에서는 열 수 없어요. 크롬이나 사파리로 열어 주세요.");
      return;
    }
    const saved = (() => { try { return localStorage.getItem(KEY_STORE); } catch { return null; } })();
    if (saved) {
      try { unlock(await open(b64(saved))); return; } catch { try { localStorage.removeItem(KEY_STORE); } catch {} }
    }
    showForm();
  }
  start();
})();
