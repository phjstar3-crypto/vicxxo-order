(function () {
  "use strict";

  const CFG = window.ORDER_CONFIG || {};
  const RATE = CFG.wholesaleRate > 0 ? CFG.wholesaleRate : 1;
  const CART_KEY = "samyo-wholesale-cart";
  const FORM_KEY = "samyo-wholesale-form";

  // ---- 데이터 정리 ----
  // 형식: [상품명, SKU, 카테고리, 판매가] — 사진은 images/<SKU>.jpg (data/images.js 목록에 있는 것만)
  const hasImage = new Set(window.PRODUCT_IMAGES || []);
  const discontinued = new Set(window.DISCONTINUED_SKUS || []);   // 단종·단종예정은 주문 화면에서 뺌
  // 신상품: data/new.js 의 날짜부터 newDays 동안 NEW 표시
  const NEW_MS = (CFG.newDays > 0 ? CFG.newDays : 30) * 86400000;
  function isNewSku(sku) {
    const d = Date.parse(`${(window.NEW_PRODUCTS || {})[sku] || ""}T00:00:00+09:00`);
    return Number.isFinite(d) && Date.now() - d < NEW_MS;
  }
  const products = (window.PRODUCTS_RAW || [])
    .filter(([, sku]) => !discontinued.has(sku))
    .map(([name, sku, category, price]) => ({
      name, sku, category,
      retail: Number(price) || 0,                       // 판매가
      price: Math.round((Number(price) || 0) * RATE),  // 사입가 (주문 금액 계산 기준)
      image: hasImage.has(sku) ? `images/${sku}.jpg${window.PRODUCT_IMAGES_VERSION ? `?v=${window.PRODUCT_IMAGES_VERSION}` : ""}` : "",
      isNew: isNewSku(sku),
    }))
    .filter((p) => !(CFG.hiddenCategories || []).includes(p.category));
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const categories = [...new Set(products.map((p) => p.category))];
  const newCats = new Set(products.filter((p) => p.isNew).map((p) => p.category));
  const newBadge = (cls) => `<span class="new-badge ${cls}" aria-label="신상품">NEW</span>`;

  // ---- 상태 ----
  const state = { q: "", category: "전체", cart: loadCart() };

  function loadCart() {
    try {
      const raw = JSON.parse(localStorage.getItem(CART_KEY) || "{}");
      const out = {};
      for (const [sku, qty] of Object.entries(raw)) if (bySku.has(sku) && qty > 0) out[sku] = qty;
      return out;
    } catch { return {}; }
  }
  function saveCart() {
    try { localStorage.setItem(CART_KEY, JSON.stringify(state.cart)); } catch {}
  }

  // ---- 유틸 ----
  const $ = (s) => document.querySelector(s);
  const won = (n) => n.toLocaleString("ko-KR") + "원";
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MAX_QTY = 9999;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 1800);
  }

  // 상품명 "카테고리_디자인" → 카드에는 디자인 이름을 크게, 앞부분은 작게
  function splitName(name) {
    const i = name.indexOf("_");
    return i > 0 ? [name.slice(0, i), name.slice(i + 1).replace(/_/g, " · ")] : ["", name];
  }

  // ---- 카탈로그 ----
  function filtered() {
    const q = state.q.trim().toLowerCase();
    return products.filter((p) =>
      (state.category === "전체" || p.category === state.category) &&
      (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q))
    );
  }

  function renderChips() {
    const counts = {};
    for (const p of products) counts[p.category] = (counts[p.category] || 0) + 1;
    $("#categories").innerHTML = ["전체", ...categories]
      .map((c) => `<button type="button" class="chip" data-cat="${esc(c)}" aria-pressed="${state.category === c}">${esc(c)}<span class="n">${c === "전체" ? products.length : counts[c]}</span>${newCats.has(c) ? newBadge("chip-new") : ""}</button>`)
      .join("");
  }

  function thumbHtml(p) {
    return p.image
      ? `<button type="button" class="thumb" data-zoom aria-label="${esc(p.name)} 크게 보기"><img src="${esc(p.image)}" alt="" loading="lazy" onerror="this.parentNode.classList.add('noimg');this.remove()"></button>`
      : `<div class="thumb noimg" aria-hidden="true"></div>`;
  }

  const RATE_LABEL = `${Math.round((1 - RATE) * 100)}%`;
  function priceHtml(p) {
    if (!p.price) return `<div class="price ask">가격 문의</div>`;
    if (RATE >= 1) return `<div class="price"><span class="ws">${won(p.price)}</span></div>`;
    return `<dl class="price">
      <div class="retail"><dt>소비자가</dt><dd>${won(p.retail)}</dd></div>
      <div class="wholesale"><dt>사입가 <em>${RATE_LABEL}</em></dt><dd>${won(p.price)}</dd></div>
    </dl>`;
  }

  function cardHtml(p) {
    const qty = state.cart[p.sku] || 0;
    const [prefix, title] = splitName(p.name);
    return `<article class="card${qty ? " in-cart" : ""}${p.isNew ? " is-new" : ""}" data-sku="${p.sku}">
      ${thumbHtml(p)}${p.isNew ? newBadge("card-new") : ""}
      <div class="body">
        ${prefix ? `<div class="prefix">${esc(prefix)}</div>` : ""}
        <div class="name">${esc(title)}</div>
        ${priceHtml(p)}
      </div>
      <div class="qty">
        <button type="button" data-d="-1" aria-label="빼기" ${qty ? "" : "disabled"}>−</button>
        <input type="number" inputmode="numeric" min="0" value="${qty || ""}" placeholder="0" aria-label="${esc(p.name)} 수량" />
        <button type="button" data-d="1" aria-label="더하기">+</button>
      </div>
    </article>`;
  }

  function renderList() {
    const list = filtered();
    $("#resultCount").textContent = `${list.length}개 상품`;
    const groups = {};
    for (const p of list) (groups[p.category] ||= []).push(p);
    $("#productList").innerHTML = Object.keys(groups).length
      ? Object.entries(groups).map(([cat, items]) =>
          `<section class="group"><h2>${esc(cat)}<span class="muted">${items.length}</span>${newCats.has(cat) ? newBadge("group-new") : ""}</h2><div class="grid">${items.map(cardHtml).join("")}</div></section>`
        ).join("")
      : `<p class="muted">조건에 맞는 상품이 없습니다.</p>`;
  }

  function updateCard(sku) {
    const el = document.querySelector(`.card[data-sku="${sku}"]`);
    if (el) el.outerHTML = cardHtml(bySku.get(sku));
  }

  // ---- 장바구니 ----
  function setQty(sku, qty) {
    if (!bySku.has(sku)) return;
    qty = Math.min(MAX_QTY, Math.max(0, Math.floor(Number(qty) || 0)));
    if (qty) state.cart[sku] = qty; else delete state.cart[sku];
    saveCart();
    updateCard(sku);
    renderCart();
  }

  const order = new Map(products.map((p, i) => [p.sku, i]));
  function cartLines() {
    return Object.entries(state.cart)
      .map(([sku, qty]) => {
        const p = bySku.get(sku);
        return { ...p, qty, amount: p.price * qty };
      })
      .sort((a, b) => order.get(a.sku) - order.get(b.sku));
  }

  // 카테고리별로 묶고 소계 계산 (카테고리 순서는 상품 목록 순서)
  function cartGroups(lines) {
    const map = new Map();
    for (const l of lines) {
      if (!map.has(l.category)) map.set(l.category, { category: l.category, lines: [], qty: 0, amount: 0 });
      const g = map.get(l.category);
      g.lines.push(l); g.qty += l.qty; g.amount += l.amount;
    }
    return [...map.values()];
  }

  function renderCart() {
    const lines = cartLines();
    const totalQty = lines.reduce((a, l) => a + l.qty, 0);
    const totalAmt = lines.reduce((a, l) => a + l.amount, 0);
    const hasAsk = lines.some((l) => !l.price);
    const num = (n) => (n ? n.toLocaleString("ko-KR") : "문의");
    $("#cartItems").innerHTML = lines.length
      ? `<table class="ct">
          <colgroup><col><col class="c-r"><col class="c-w"><col class="c-q"><col class="c-a"><col class="c-x"></colgroup>
          <thead><tr><th>상품명</th><th>소비자가</th><th>사입가</th><th>수량</th><th>합계</th><th></th></tr></thead>
          ${cartGroups(lines).map((g) => `
            <tbody class="gap"><tr><td colspan="6"></td></tr></tbody>
            <tbody class="grp">
            <tr class="cat"><td colspan="6">${esc(g.category)}</td></tr>
            ${g.lines.map((l) => {
              const [prefix, title] = splitName(l.name);
              return `<tr class="item ci" data-sku="${l.sku}">
                <td class="nm">${prefix ? `<small>${esc(prefix)}</small>` : ""}${esc(title)}</td>
                <td class="r">${num(l.retail)}</td>
                <td class="w">${num(l.price)}</td>
                <td class="q">${l.qty}</td>
                <td class="a">${l.price ? num(l.amount) : "문의"}</td>
                <td><button type="button" class="x" aria-label="${esc(l.name)} 삭제">✕</button></td>
              </tr>`;
            }).join("")}
            <tr class="sub"><td colspan="3">${esc(g.category)} 소계</td><td class="q">${g.qty}</td><td class="a">${num(g.amount)}</td><td></td></tr>
            </tbody>
          `).join("")}
        </table>
        <p class="unit">금액 단위: 원 · 수량 단위: 개</p>`
      : `<p class="empty">주문할 상품의 수량을 입력해 주세요</p>`;
    $("#totalLines").textContent = `${lines.length}종 / ${totalQty}개`;
    $("#retailTotal").textContent = won(lines.reduce((a, l) => a + l.retail * l.qty, 0));
    $("#totalAmount").textContent = won(totalAmt) + (hasAsk ? " + 문의" : "");
    $("#fabCount").textContent = totalQty;
    const min = CFG.minOrderAmount || 0;
    const notice = $("#minNotice");
    notice.hidden = !(min && lines.length && totalAmt < min);
    if (!notice.hidden) notice.textContent = `최소 주문 금액은 ${won(min)}입니다 (${won(min - totalAmt)} 부족)`;
  }

  // ---- 주문서 ----
  // 지금 장바구니 + 입력한 주문 정보 → 주문(order) 한 건 (형식은 order-doc.js 참고)
  function buildOrder() {
    const f = Object.fromEntries(new FormData($("#orderForm")));
    const lines = cartLines();
    const groups = cartGroups(lines).map((g) => ({
      category: g.category, qty: g.qty, amount: g.amount,
      lines: g.lines.map(({ sku, name, retail, price, qty, amount }) => ({ sku, name, retail, price, qty, amount })),
    }));
    const trim = (v) => String(v || "").trim();
    return {
      id: "",
      createdAt: new Date().toISOString(),
      status: "new",
      title: document.title,
      rate: RATE,
      customer: {
        company: trim(f.company), person: trim(f.person), phone: trim(f.phone),
        address: trim(f.address), date: trim(f.date), memo: trim(f.memo),
      },
      groups,
      totals: {
        kinds: lines.length,
        qty: lines.reduce((a, l) => a + l.qty, 0),
        retail: lines.reduce((a, l) => a + l.retail * l.qty, 0),
        amount: lines.reduce((a, l) => a + l.amount, 0),
        ask: lines.some((l) => !l.price),
      },
    };
  }

  // 버튼을 잠깐 '진행 중' 상태로
  async function busy(btn, label, fn) {
    const old = btn.textContent;
    btn.disabled = true; btn.textContent = label;
    try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; }
  }

  function showReview(show) {
    $("#orderReview").hidden = !show;
    $("#orderDone").hidden = show;
  }

  // 목록이 고정 영역 아래로 지나가 있으면, 목록 맨 위로 올려서 보여주기
  function scrollListTop() {
    const list = $("#productList");
    const offset = $(".topbar").offsetHeight + $("#catalogHead").offsetHeight;
    const y = list.getBoundingClientRect().top + window.scrollY - offset;
    if (window.scrollY > y) window.scrollTo({ top: y });
  }

  // ---- 이벤트 ----
  function bind() {
    $("#search").addEventListener("input", (e) => { state.q = e.target.value; renderList(); });
    $("#categories").addEventListener("click", (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      state.category = b.dataset.cat; renderChips(); renderList();
      scrollListTop();
    });
    $("#search").addEventListener("input", scrollListTop);

    // 검색 · 카테고리 고정 영역: 상단 바 높이만큼 아래에 붙이고, 붙었을 때 그림자
    const head = $("#catalogHead");
    const syncTop = () => document.documentElement.style.setProperty("--topbar-h", `${$(".topbar").offsetHeight}px`);
    const syncStuck = () => head.classList.toggle("stuck", head.getBoundingClientRect().top <= $(".topbar").offsetHeight + 1 && window.scrollY > 0);
    syncTop(); syncStuck();
    window.addEventListener("resize", () => { syncTop(); syncStuck(); });
    // 글꼴이 늦게 로드되거나 줄바꿈이 바뀌어 상단 바 높이가 달라져도 틈이 생기지 않게
    if ("ResizeObserver" in window) new ResizeObserver(syncTop).observe($(".topbar"));
    window.addEventListener("scroll", syncStuck, { passive: true });

    const list = $("#productList");
    list.addEventListener("click", (e) => {
      const zoom = e.target.closest("[data-zoom]");
      if (zoom) {
        const p = bySku.get(zoom.closest(".card").dataset.sku);
        $("#zoomImg").src = p.image; $("#zoomName").textContent = p.name;
        $("#zoomDialog").showModal();
        return;
      }
      const b = e.target.closest("button[data-d]"); if (!b) return;
      const sku = b.closest(".card").dataset.sku;
      setQty(sku, (state.cart[sku] || 0) + Number(b.dataset.d));
    });
    list.addEventListener("change", (e) => {
      if (e.target.matches(".qty input")) setQty(e.target.closest(".card").dataset.sku, e.target.value);
    });
    list.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.matches(".qty input")) e.target.blur();
    });

    $("#cartItems").addEventListener("click", (e) => {
      const b = e.target.closest(".x"); if (!b) return;
      setQty(b.closest(".ci").dataset.sku, 0);
    });
    $("#clearCart").addEventListener("click", () => {
      if (!Object.keys(state.cart).length || !confirm("주문 목록을 모두 비울까요?")) return;
      state.cart = {}; saveCart(); renderList(); renderCart();
    });

    // 주문 정보 입력값 기억
    const form = $("#orderForm");
    try {
      const saved = JSON.parse(localStorage.getItem(FORM_KEY) || "{}");
      for (const [k, v] of Object.entries(saved)) if (form.elements[k]) form.elements[k].value = v;
    } catch {}
    form.addEventListener("input", () => {
      const { company, person, phone, address } = Object.fromEntries(new FormData(form));
      try { localStorage.setItem(FORM_KEY, JSON.stringify({ company, person, phone, address })); } catch {}
    });

    let current = null; // 주문서 창에 띄운 주문
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!cartLines().length) { toast("주문할 상품을 먼저 선택해 주세요"); return; }
      current = buildOrder();
      if (CFG.minOrderAmount && current.totals.amount < CFG.minOrderAmount) { toast(`최소 주문 금액은 ${won(CFG.minOrderAmount)}입니다`); return; }
      $("#orderText").textContent = window.OrderDoc.text(current);
      showReview(true);
      $("#orderDialog").showModal();
    });

    // 1) 주문서 복사
    $("#copyOrder").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText($("#orderText").textContent); toast("주문서를 복사했어요"); }
      catch { toast("복사에 실패했어요. 직접 선택해 복사해 주세요"); }
    });

    // 2) 구글 시트 내보내기 — 거래처가 볼 수 있는 시트 링크를 새 탭으로 엽니다
    $("#exportSheet").addEventListener("click", (ev) => {
      if (!current) return;
      const spec = window.OrderDoc.sheetSpec(current);
      if (!window.OrderAPI.remote) {
        // 데모 모드: 같은 디자인의 엑셀 파일로 저장 (구글 시트에서 그대로 열 수 있어요)
        busy(ev.currentTarget, "만드는 중…", () => window.saveOrderXlsx(current))
          .then(() => toast("구글 시트 연결 전이라 엑셀 파일로 저장했어요"))
          .catch(() => toast("파일을 만들지 못했어요. 잠시 후 다시 시도해 주세요"));
        return;
      }
      // 팝업 차단을 피하려고 클릭하는 순간 새 탭을 먼저 엽니다
      const win = window.open("", "_blank");
      if (win) win.document.write('<p style="font:15px/1.6 -apple-system,sans-serif;padding:32px;color:#4e5968">구글 시트를 만들고 있어요…</p>');
      busy(ev.currentTarget, "시트 만드는 중…", () => window.OrderAPI.exportSheet(spec))
        .then((url) => {
          if (win && !win.closed) win.location.href = url; else window.open(url, "_blank");
          toast("구글 시트를 열었어요");
        })
        .catch((err) => { if (win) win.close(); toast(err.message); });
    });

    // 3) 발주하기 — 발주 기록에 저장
    $("#placeOrder").addEventListener("click", async (ev) => {
      if (!current) return;
      try {
        const saved = await busy(ev.currentTarget, "발주하는 중…", () => window.OrderAPI.submitOrder(current));
        current = saved;
        $("#doneText").innerHTML = `발주번호 <b>${esc(saved.id)}</b><br>${esc(saved.customer.company)} · ${saved.totals.kinds}종 ${saved.totals.qty.toLocaleString("ko-KR")}개 · ${won(saved.totals.amount)}`;
        $("#doneView").href = `orders.html#${encodeURIComponent(saved.id)}`;
        showReview(false);
        state.cart = {}; saveCart(); renderList(); renderCart();
      } catch (err) {
        toast(err.message || "발주하지 못했어요. 잠시 후 다시 시도해 주세요");
      }
    });
    $("#doneClose").addEventListener("click", () => $("#orderDialog").close());
    $("#closeDialog").addEventListener("click", () => $("#orderDialog").close());
    $("#zoomDialog").addEventListener("click", () => $("#zoomDialog").close());
    $("#cartFab").addEventListener("click", () => $("#cart").scrollIntoView({ behavior: "smooth" }));
  }

  // ---- 시작 ----
  document.title = `${CFG.shopName || ""} ${CFG.pageTitle || "사입 주문"}`.trim();
  $("#shopTitle").textContent = document.title;
  $("#updatedAt").textContent = window.PRODUCTS_UPDATED_AT || "-";
  $("#amountLabel").textContent = RATE < 1 ? "총 합계 (사입가)" : "총 합계";
  renderChips(); renderList(); renderCart(); bind();
})();
