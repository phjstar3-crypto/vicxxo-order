/**
 * 삼묘상점 거래처 주문 — Google Apps Script 백엔드
 *
 * 거래처
 *  - signup   : 가입 신청 ('거래처' 시트에 '승인 대기'로 추가)
 *  - login    : 승인된 거래처만 로그인 → 로그인 토큰 + 상품 데이터 열쇠
 *  - me       : 로그인 유지 확인
 *  - logout   : 로그아웃
 *  - order    : 발주하기 ('발주 기록' 시트에 한 줄, 발주번호 발급)
 *  - myOrders : 내 발주만 조회
 *  - editOrder: 확인 전이면 바로 수정, 확인 완료면 '수정 요청'으로 저장 (발송 완료는 불가)
 *  - saveDraft / getDraft : 고르던 상품 임시 저장 · 불러오기 (발주하면 지워져요)
 * 관리자 (ADMIN_KEY 필요)
 *  - auth, adminOrders, adminData(주문 화면 미리보기), status(확인 전/확인 완료/발송 완료), accounts, setAccount(승인/정지), resetPassword
 *  - resolveRequest : 거래처의 수정 요청 반영 / 거절
 *  - deleteOrder    : 발주 삭제 (숨긴 '삭제된 발주' 시트로 옮겨 둬요. 발주번호는 다시 쓰지 않아요)
 *
 * 스크립트 속성(프로젝트 설정 → 스크립트 속성)
 *  - ADMIN_KEY : 관리자 화면 비밀번호
 *  - DATA_KEY  : tools/lock.ps1 이 알려 주는 상품 데이터 열쇠
 * 설치 방법은 README.md 의 "구글 시트 연결" 을 참고하세요.
 */

const ORDER_SHEET = '발주 기록';
const ACC_SHEET = '거래처';
const HEADERS = ['발주번호', '발주일시', '상태', '업체명', '담당자', '연락처', '품목 수', '총 수량', '사입가 합계', '처리일시', '주문 데이터 (수정하지 마세요)', '거래처 아이디', '수정'];
const COL = { id: 1, at: 2, status: 3, company: 4, person: 5, phone: 6, kinds: 7, qty: 8, amount: 9, confirmedAt: 10, json: 11, account: 12, edit: 13 };
const STATUS_LABEL = { new: '확인 전', confirmed: '확인 완료', shipped: '발송 완료' };
const ACC_HEADERS = ['아이디', '업체명', '담당자', '연락처', '상태', '가입일시', '승인일시', '메모', '(비밀번호 확인용 1)', '(비밀번호 확인용 2)'];
const AC = { id: 1, company: 2, person: 3, phone: 4, status: 5, at: 6, approvedAt: 7, memo: 8, salt: 9, hash: 10 };
const ACC_LABEL = { pending: '승인 대기', approved: '승인', stopped: '정지' };
const DRAFT_SHEET = '임시 저장';
const TRASH_SHEET = '삭제된 발주';
const TOKEN_DAYS = 180;
const TZ = 'Asia/Seoul';

// ---------- 입구 ----------
function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: '잘못된 요청이에요' }); }
  try {
    switch (req.action) {
      case 'signup':   return json_({ ok: true, account: signup_(req) });
      case 'login':    return json_(Object.assign({ ok: true }, login_(req.loginId, req.password)));
      case 'me':       { const a = session_(req.token); return json_({ ok: true, account: pub_(a), dataKey: dataKey_(), catalog: catalog_() }); }
      case 'logout':   PropertiesService.getScriptProperties().deleteProperty('tok:' + String(req.token || '')); return json_({ ok: true });
      case 'order':    return json_({ ok: true, order: saveOrder_(session_(req.token), req.order) });
      case 'myOrders': { const a = session_(req.token); return json_({ ok: true, orders: listOrders_().filter(function (o) { return o.accountId === a.id; }) }); }
      case 'editOrder': return json_(Object.assign({ ok: true }, editOrder_(session_(req.token), req.id, req.order)));
      case 'saveDraft': return json_({ ok: true, savedAt: saveDraft_(session_(req.token), req.draft) });
      case 'getDraft':  return json_({ ok: true, draft: getDraft_(session_(req.token)) });

      case 'auth':          auth_(req.key); return json_({ ok: true });
      case 'adminOrders':   auth_(req.key); return json_({ ok: true, orders: listOrders_() });
      case 'adminData':     auth_(req.key); return json_({ ok: true, dataKey: dataKey_(), catalog: catalog_() });   // 관리자 미리보기용 상품 열쇠
      case 'status':        auth_(req.key); return json_({ ok: true, order: setStatus_(req.id, req.status) });
      case 'resolveRequest': auth_(req.key); return json_({ ok: true, order: resolveRequest_(req.id, !!req.accept) });
      case 'deleteOrder':   auth_(req.key); deleteOrder_(req.id); return json_({ ok: true });
      case 'setRate':       auth_(req.key); return json_({ ok: true, rates: setRate_(req.sku, req.rate) });
      case 'accounts':      auth_(req.key); return json_({ ok: true, accounts: accRows_().map(function (r) { return pub_(acc_(r)); }) });
      case 'setAccount':    auth_(req.key); return json_({ ok: true, account: setAccount_(req.id, req.status) });
      case 'resetPassword': auth_(req.key); return json_({ ok: true, password: resetPassword_(req.id) });
      default:              return json_({ ok: false, error: '알 수 없는 요청이에요' });
    }
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function doGet() {
  return json_({ ok: true, service: '삼묘상점 거래처 주문' });
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }

function auth_(key) {
  const k = prop_('ADMIN_KEY');
  if (!k) throw new Error('ADMIN_KEY가 설정되지 않았어요 (Apps Script 스크립트 속성)');
  if (String(key || '') !== k) throw new Error('관리자 키가 맞지 않아요');
}

// ---------- 상품 목록 (삼묘오피스 → '상품 데이터' 탭) ----------
// 1줄: 동기화 시각 | 값,  3줄: 머리글,  4줄부터: SKU | 상품명 | 카테고리 | 판매가 | 사진 파일 ID | 숨김 | 신상품 날짜
// 탭이 없거나 비어 있으면 null → 주문 화면은 예전처럼 data/locked.js 를 써요.
const CATALOG_SHEET = '상품 데이터';
function catalog_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CATALOG_SHEET);
  if (!sh || sh.getLastRow() < 4) return null;
  const vals = sh.getRange(1, 1, sh.getLastRow(), 7).getValues();
  const day = function (v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v || '').trim(); };
  const out = { updatedAt: day(vals[0][1]), products: [], images: {}, hide: [], newDates: {} };
  for (let i = 3; i < vals.length; i++) {
    const r = vals[i], sku = String(r[0] || '').trim();
    if (!sku) continue;
    out.products.push([String(r[1] || ''), sku, String(r[2] || ''), Number(r[3]) || 0]);
    if (String(r[4] || '').trim()) out.images[sku] = String(r[4]).trim();
    if (String(r[5] || '').trim()) out.hide.push(sku);
    const d = day(r[6]); if (d) out.newDates[sku] = d;
  }
  out.rates = rates_();
  return out.products.length ? out : null;
}

// ---------- 제품별 사입가 비율 (숨긴 '사입가 비율' 탭: SKU | 소비자가 대비 비율) ----------
// 삼묘오피스 동기화가 '상품 데이터' 탭을 덮어써도 지워지지 않도록 따로 둬요. 없는 SKU는 기본 비율(config.js)을 써요.
const RATE_SHEET = '사입가 비율';
function rateSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(RATE_SHEET);
  if (!sh) {
    sh = ss.insertSheet(RATE_SHEET);
    sh.getRange(1, 1, 1, 3).setValues([['SKU', '비율 (소비자가 대비)', '바꾼 시각']]);
    sh.setFrozenRows(1);
    sh.hideSheet();
  }
  return sh;
}
function rates_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(RATE_SHEET);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
    const sku = String(r[0] || '').trim(), v = Number(r[1]);
    if (sku && v > 0 && v <= 1) out[sku] = v;
  });
  return out;
}
/** rate: 0.01~1 (소비자가의 몇 %), 비우면 기본 비율로 되돌려요 */
function setRate_(sku, rate) {
  sku = clean_(sku, 60);
  if (!sku) throw new Error('SKU가 없어요');
  const v = rate === '' || rate == null ? null : Math.round(Number(rate) * 1000) / 1000;
  if (v !== null && !(v >= 0.01 && v <= 1)) throw new Error('비율은 1~100% 사이로 넣어 주세요');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = rateSheet_();
    const n = sh.getLastRow() - 1;
    const skus = n > 0 ? sh.getRange(2, 1, n, 1).getValues().map(function (r) { return String(r[0]).trim(); }) : [];
    const i = skus.indexOf(sku);
    if (v === null) { if (i >= 0) sh.deleteRow(i + 2); }
    else if (i >= 0) sh.getRange(i + 2, 2, 1, 2).setValues([[v, new Date()]]);
    else sh.appendRow([text_(sku), v, new Date()]);
  } finally { lock.releaseLock(); }
  return rates_();
}

function dataKey_() {
  const k = prop_('DATA_KEY');
  if (!k) throw new Error('DATA_KEY가 설정되지 않았어요 (Apps Script 스크립트 속성)');
  return k;
}

// 사용자 입력이 수식(=, +, -, @)으로 읽히지 않도록 글자로 고정
function text_(v) {
  return "'" + String(v == null ? '' : v).slice(0, 2000);
}
// 주문 데이터(JSON)처럼 긴 글자: 자르지 않아요 (셀 한 칸은 5만 자까지)
function long_(v) {
  return "'" + String(v == null ? '' : v);
}
function clean_(v, n) { return String(v == null ? '' : v).trim().slice(0, n || 100); }

function book_() {
  const id = prop_('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

// ---------- 거래처 계정 ----------
function accSheet_() {
  const ss = book_();
  let sh = ss.getSheetByName(ACC_SHEET);
  if (!sh) {
    sh = ss.insertSheet(ACC_SHEET);
    sh.getRange(1, 1, 1, ACC_HEADERS.length).setValues([ACC_HEADERS])
      .setFontWeight('bold').setBackground('#1E4D76').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.setColumnWidths(1, ACC_HEADERS.length, 110);
    sh.setColumnWidth(AC.company, 160);
    sh.getRange('F:G').setNumberFormat('yyyy-mm-dd hh:mm');
    sh.hideColumns(AC.salt, 2);
  }
  return sh;
}

function accRows_() {
  const sh = accSheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, ACC_HEADERS.length).getValues().map(function (r, i) { return { row: i + 2, values: r }; });
}

function acc_(r) {
  const v = r.values, label = String(v[AC.status - 1]);
  const status = label === ACC_LABEL.approved ? 'approved' : label === ACC_LABEL.stopped ? 'stopped' : 'pending';
  const iso = function (d) { return d instanceof Date ? d.toISOString() : ''; };
  return { row: r.row, id: String(v[AC.id - 1]), company: String(v[AC.company - 1]), person: String(v[AC.person - 1]),
    phone: String(v[AC.phone - 1]), status: status, createdAt: iso(v[AC.at - 1]), approvedAt: iso(v[AC.approvedAt - 1]),
    salt: String(v[AC.salt - 1]), hash: String(v[AC.hash - 1]) };
}
function pub_(a) {
  return { id: a.id, company: a.company, person: a.person, phone: a.phone, status: a.status, createdAt: a.createdAt, approvedAt: a.approvedAt };
}
function findAcc_(id) {
  id = String(id || '').trim().toLowerCase();
  const r = accRows_().filter(function (x) { return String(x.values[AC.id - 1]).toLowerCase() === id; })[0];
  return r ? acc_(r) : null;
}

function hash_(salt, pw) {
  let h = salt + '|' + pw;
  for (let i = 0; i < 1000; i++) {
    h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + salt, Utilities.Charset.UTF_8));
  }
  return h;
}
function salt_() { return Utilities.getUuid().replace(/-/g, ''); }

function signup_(req) {
  const id = clean_(req.loginId, 30).toLowerCase();
  const pw = String(req.password || '');
  const company = clean_(req.company, 60), person = clean_(req.person, 30), phone = clean_(req.phone, 30);
  if (!/^[a-z0-9_]{4,20}$/.test(id)) throw new Error('아이디는 영문 소문자·숫자 4~20자로 정해 주세요');
  if (pw.length < 6 || pw.length > 100) throw new Error('비밀번호는 6자 이상으로 정해 주세요');
  if (!company || !person || !phone) throw new Error('업체명, 담당자, 연락처를 모두 입력해 주세요');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (findAcc_(id)) throw new Error('이미 쓰고 있는 아이디예요. 다른 아이디를 정해 주세요');
    if (accRows_().length >= 500) throw new Error('가입 신청이 너무 많아요. 삼묘상점에 문의해 주세요');
    const salt = salt_();
    accSheet_().appendRow([text_(id), text_(company), text_(person), text_(phone), ACC_LABEL.pending, new Date(), '', '', salt, hash_(salt, pw)]);
    return { id: id, company: company, status: 'pending' };
  } finally { lock.releaseLock(); }
}

function login_(loginId, pw) {
  const id = clean_(loginId, 30).toLowerCase();
  const cache = CacheService.getScriptCache(), fk = 'fail:' + id;
  const fails = Number(cache.get(fk) || 0);
  if (fails >= 5) throw new Error('비밀번호를 여러 번 틀렸어요. 10분 뒤에 다시 시도해 주세요');
  const a = findAcc_(id);
  if (!a || !a.hash || hash_(a.salt, String(pw || '')) !== a.hash) {
    cache.put(fk, String(fails + 1), 600);
    throw new Error('아이디나 비밀번호가 맞지 않아요');
  }
  cache.remove(fk);
  if (a.status === 'pending') throw new Error('아직 가입 승인 전이에요. 삼묘상점에서 승인하면 로그인할 수 있어요');
  if (a.status === 'stopped') throw new Error('이용이 멈춘 계정이에요. 삼묘상점에 문의해 주세요');
  const props = PropertiesService.getScriptProperties();
  cleanTokens_(props);
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  props.setProperty('tok:' + token, JSON.stringify({ id: a.id, exp: Date.now() + TOKEN_DAYS * 86400000 }));
  return { token: token, account: pub_(a), dataKey: dataKey_(), catalog: catalog_() };
}

function cleanTokens_(props) {
  const all = props.getProperties(), now = Date.now();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('tok:') !== 0) return;
    try { if (JSON.parse(all[k]).exp < now) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
  });
}

/** 로그인 토큰 → 승인된 거래처 (아니면 오류) */
function session_(token) {
  const raw = token ? prop_('tok:' + String(token)) : null;
  let t = null;
  try { t = raw && JSON.parse(raw); } catch (e) {}
  if (!t || t.exp < Date.now()) throw new Error('로그인이 필요해요');
  const a = findAcc_(t.id);
  if (!a || a.status !== 'approved') throw new Error('로그인이 필요해요');
  return a;
}

function setAccount_(id, status) {
  if (!ACC_LABEL[status]) throw new Error('알 수 없는 상태예요');
  const a = findAcc_(id);
  if (!a) throw new Error('거래처를 찾지 못했어요');
  const sh = accSheet_();
  sh.getRange(a.row, AC.status).setValue(ACC_LABEL[status]);
  if (status === 'approved' && !a.approvedAt) sh.getRange(a.row, AC.approvedAt).setValue(new Date());
  SpreadsheetApp.flush();
  return pub_(findAcc_(id));
}

function resetPassword_(id) {
  const a = findAcc_(id);
  if (!a) throw new Error('거래처를 찾지 못했어요');
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let pw = '';
  for (let i = 0; i < 8; i++) pw += chars.charAt(Math.floor(Math.random() * chars.length));
  const salt = salt_();
  accSheet_().getRange(a.row, AC.salt, 1, 2).setValues([[salt, hash_(salt, pw)]]);
  return pw;
}

// ---------- 발주 기록 ----------
function sheet_() {
  const ss = book_();
  let sh = ss.getSheetByName(ORDER_SHEET);
  if (!sh) {
    sh = ss.insertSheet(ORDER_SHEET, 0);
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS])
      .setFontWeight('bold').setBackground('#1E4D76').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.setColumnWidths(1, HEADERS.length, 110);
    sh.setColumnWidth(COL.company, 160);
    sh.setColumnWidth(COL.json, 120);
    sh.getRange('B:B').setNumberFormat('yyyy-mm-dd hh:mm');
    sh.getRange('J:J').setNumberFormat('yyyy-mm-dd hh:mm');
    sh.getRange('I:I').setNumberFormat('#,##0"원"');
  }
  // 예전에 만든 시트에도 '수정' 열 머리글을 붙여요
  if (!sh.getRange(1, COL.edit).getValue()) {
    sh.getRange(1, COL.edit).setValue(HEADERS[COL.edit - 1])
      .setFontWeight('bold').setBackground('#1E4D76').setFontColor('#FFFFFF');
  }
  return sh;
}

function checkOrder_(o) {
  if (!o || typeof o !== 'object' || !o.customer || !Array.isArray(o.groups) || !o.groups.length) throw new Error('주문 내용이 비어 있어요');
  const lines = o.groups.reduce(function (a, g) { return a + ((g && g.lines) || []).length; }, 0);
  if (lines > 2000) throw new Error('품목이 너무 많아요. 나눠서 발주해 주세요');
}

function saveOrder_(acc, order) {
  checkOrder_(order);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_();
    const now = new Date();
    const day = Utilities.formatDate(now, TZ, 'yyMMdd');
    const last = sh.getLastRow();
    const ids = last > 1 ? sh.getRange(2, COL.id, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    // 삭제한 발주의 번호도 다시 쓰지 않아요 (삼묘오피스 출고 기록이 발주번호로 구분돼서)
    const tr = book_().getSheetByName(TRASH_SHEET), tl = tr ? tr.getLastRow() : 0;
    if (tl > 1) tr.getRange(2, COL.id, tl - 1, 1).getValues().forEach(function (r) { ids.push(String(r[0])); });
    const n = ids.filter(function (id) { return id.indexOf(day + '-') === 0; })
      .reduce(function (m, id) { return Math.max(m, parseInt(id.slice(day.length + 1), 10) || 0); }, 0) + 1;
    const id = day + '-' + ('00' + n).slice(-3);

    // 업체명은 가입한 계정 기준으로 고정
    const customer = Object.assign({}, order.customer, { company: acc.company });
    const o = Object.assign({}, order, { id: id, createdAt: now.toISOString(), status: 'new', confirmedAt: '', accountId: acc.id, customer: customer });
    const json = JSON.stringify(o);
    if (json.length > 49000) throw new Error('주문 내용이 너무 길어요. 나눠서 발주해 주세요');
    const t = o.totals || {};
    sh.appendRow([
      text_(id), now, STATUS_LABEL.new,
      text_(customer.company), text_(customer.person), text_(customer.phone),
      Number(t.kinds) || 0, Number(t.qty) || 0, Number(t.amount) || 0, '', long_(json), text_(acc.id),
    ]);
    deleteDraft_(acc);
    return o;
  } finally {
    lock.releaseLock();
  }
}

// ---------- 임시 저장 (거래처별 한 줄, 숨긴 시트) ----------
function draftSheet_() {
  const ss = book_();
  let sh = ss.getSheetByName(DRAFT_SHEET);
  if (!sh) {
    sh = ss.insertSheet(DRAFT_SHEET);
    sh.getRange(1, 1, 1, 3).setValues([['거래처 아이디', '저장일시', '데이터 (수정하지 마세요)']]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.hideSheet();
  }
  return sh;
}
function draftRow_(sh, id) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return i + 2;
  return 0;
}
function saveDraft_(acc, draft) {
  if (!draft || typeof draft !== 'object' || typeof draft.cart !== 'object') throw new Error('저장할 내용이 없어요');
  const json = JSON.stringify({ cart: draft.cart, form: draft.form || {} });
  if (json.length > 45000) throw new Error('임시 저장 내용이 너무 길어요');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = draftSheet_(), now = new Date();
    const row = draftRow_(sh, acc.id);
    if (row) sh.getRange(row, 2, 1, 2).setValues([[now, long_(json)]]);
    else sh.appendRow([text_(acc.id), now, long_(json)]);
    return now.toISOString();
  } finally { lock.releaseLock(); }
}
function getDraft_(acc) {
  const sh = draftSheet_(), row = draftRow_(sh, acc.id);
  if (!row) return null;
  const v = sh.getRange(row, 2, 1, 2).getValues()[0];
  try {
    const d = JSON.parse(v[1]);
    d.savedAt = v[0] instanceof Date ? v[0].toISOString() : '';
    return d;
  } catch (e) { return null; }
}
function deleteDraft_(acc) {
  const sh = draftSheet_(), row = draftRow_(sh, acc.id);
  if (row) sh.deleteRow(row);
}

function rows_() {
  const sh = sheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEADERS.length).getValues().map(function (r, i) {
    return { row: i + 2, values: r };
  });
}

function toOrder_(r) {
  let o;
  try { o = JSON.parse(r.values[COL.json - 1]); } catch (e) { return null; }
  // 시트에서 '상태'를 직접 고쳐도 반영되게 시트 값을 우선합니다
  const label = String(r.values[COL.status - 1]);
  o.status = label === STATUS_LABEL.shipped ? 'shipped' : label === STATUS_LABEL.confirmed ? 'confirmed' : 'new';
  const c = r.values[COL.confirmedAt - 1];
  o.confirmedAt = c instanceof Date ? c.toISOString() : '';
  o.accountId = String(r.values[COL.account - 1] || o.accountId || '');
  return o;
}

function listOrders_() {
  return rows_().map(toOrder_).filter(Boolean);
}

function setStatus_(id, status) {
  if (!STATUS_LABEL[status]) throw new Error('알 수 없는 상태예요');
  const sh = sheet_();
  const r = rows_().filter(function (x) { return String(x.values[COL.id - 1]) === String(id); })[0];
  if (!r) throw new Error('발주를 찾지 못했어요');
  const at = status === 'new' ? '' : new Date();   // 확인·발송한 시각
  sh.getRange(r.row, COL.status).setValue(STATUS_LABEL[status]);
  sh.getRange(r.row, COL.confirmedAt).setValue(at);
  SpreadsheetApp.flush();
  r.values[COL.status - 1] = STATUS_LABEL[status];
  r.values[COL.confirmedAt - 1] = at;
  return toOrder_(r);
}

// ---------- 발주 삭제 (숨긴 '삭제된 발주' 시트로 옮겨요) ----------
function trashSheet_() {
  const ss = book_();
  let sh = ss.getSheetByName(TRASH_SHEET);
  if (!sh) {
    sh = ss.insertSheet(TRASH_SHEET);
    sh.getRange(1, 1, 1, HEADERS.length + 1).setValues([HEADERS.concat(['삭제일시'])]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.hideSheet();
  }
  return sh;
}
function deleteOrder_(id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_(), r = findRow_(id);
    if (!r) throw new Error('발주를 찾지 못했어요 (이미 삭제됐을 수 있어요)');
    trashSheet_().appendRow(r.values.map(function (v) { return typeof v === 'string' ? long_(v) : v; }).concat([new Date()]));
    sh.deleteRow(r.row);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
}

// ---------- 수정 · 수정 요청 ----------
function findRow_(id) {
  return rows_().filter(function (x) { return String(x.values[COL.id - 1]) === String(id); })[0];
}

// 발주 내용(상품 · 주문 정보 · 합계)만 바꾼 새 주문
function withContent_(o, src, company) {
  return Object.assign({}, o, {
    groups: src.groups, totals: src.totals, rate: src.rate || o.rate,
    customer: Object.assign({}, src.customer, { company: company }),
  });
}

function writeOrder_(sh, r, o, editNote) {
  const json = JSON.stringify(o);
  if (json.length > 49000) throw new Error('주문 내용이 너무 길어요. 나눠서 발주해 주세요');
  const t = o.totals || {}, c = o.customer || {};
  sh.getRange(r.row, COL.person, 1, 6).setValues([[text_(c.person), text_(c.phone), Number(t.kinds) || 0, Number(t.qty) || 0, Number(t.amount) || 0, r.values[COL.confirmedAt - 1]]]);
  sh.getRange(r.row, COL.json).setValue(long_(json));
  sh.getRange(r.row, COL.edit).setValue(editNote);
  SpreadsheetApp.flush();
  r.values[COL.json - 1] = json;
  r.values[COL.edit - 1] = editNote;
  return toOrder_(r);
}

function stamp_(d) { return Utilities.formatDate(d, TZ, 'MM/dd HH:mm'); }

/** 거래처가 발주를 고쳐요: 확인 전 → 바로 수정 / 확인 완료 → 수정 요청 */
function editOrder_(acc, id, order) {
  checkOrder_(order);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_(), r = findRow_(id);
    const cur = r && toOrder_(r);
    if (!cur || cur.accountId !== acc.id) throw new Error('발주를 찾지 못했어요');
    if (cur.status === 'shipped') throw new Error('이미 발송된 발주는 고칠 수 없어요. 삼묘상점에 문의해 주세요');
    const now = new Date();
    if (cur.status === 'new') {
      const o = withContent_(cur, order, acc.company);
      o.editedAt = now.toISOString();
      o.editCount = (Number(cur.editCount) || 0) + 1;
      delete o.request;
      return { mode: 'edited', order: writeOrder_(sh, r, o, '수정됨 ' + stamp_(now)) };
    }
    const o = Object.assign({}, cur, {
      request: { at: now.toISOString(), groups: order.groups, totals: order.totals, rate: order.rate, customer: Object.assign({}, order.customer, { company: acc.company }) },
    });
    delete o.requestResult;
    return { mode: 'requested', order: writeOrder_(sh, r, o, '수정 요청 ' + stamp_(now)) };
  } finally { lock.releaseLock(); }
}

/** 관리자: 수정 요청 반영(accept) / 거절 */
function resolveRequest_(id, accept) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_(), r = findRow_(id);
    const cur = r && toOrder_(r);
    if (!cur) throw new Error('발주를 찾지 못했어요');
    if (!cur.request) throw new Error('수정 요청이 없어요');
    const now = new Date();
    let o;
    if (accept) {
      o = withContent_(cur, cur.request, cur.customer.company);
      o.editedAt = now.toISOString();
      o.editCount = (Number(cur.editCount) || 0) + 1;
    } else {
      o = Object.assign({}, cur);
    }
    o.requestResult = { result: accept ? 'accepted' : 'rejected', at: now.toISOString(), requestedAt: cur.request.at };
    delete o.request;
    return writeOrder_(sh, r, o, (accept ? '요청 반영 ' : '요청 거절 ') + stamp_(now));
  } finally { lock.releaseLock(); }
}
