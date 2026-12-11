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
 *  - updateProfile / changePassword : 내 정보(사업자 정보 · 세금계산서 메일 · 사업자등록증) 고치기 / 비밀번호 바꾸기
 * 관리자 (ADMIN_KEY 필요)
 *  - createAccount / updateAccount : 거래처 미리 등록(임시 비밀번호) / 정보 고치기
 *  - auth, adminOrders, adminData(주문 화면 미리보기), status(확인 전/확인 완료/발송 완료), accounts, setAccount(승인/정지), resetPassword
 *  - resolveRequest : 거래처의 수정 요청 반영 / 거절
 *  - deleteOrder    : 발주 삭제 (숨긴 '삭제된 발주' 시트로 옮겨 둬요. 발주번호는 다시 쓰지 않아요)
 *  - setRate        : 등급별 제품 사입가 비율
 *  - setBest        : 상품 BEST 표시 켜기 / 끄기
 *  - setLink        : 상품 자세히 보기 링크(스마트스토어) 넣기 / 고치기 / 지우기
 *  - setGrade / saveGrades : 거래처 등급 바꾸기 / 등급 목록('사입가 등급' 탭) 저장
 *  - sendStatement  : 거래명세서 발행 — PDF를 첨부해 메일 보내기 ('명세서 발송' 탭에 기록)
 * 사입가는 거래처 등급의 비율(예: VIP 50%, 일반 60%)로 정해지고, 발주를 받을 때 서버에서 다시 계산해요.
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
const ACC_HEADERS = ['아이디 (메일)', '상호', '담당자', '연락처', '상태', '가입일시', '승인일시', '메모', '(비밀번호 확인용 1)', '(비밀번호 확인용 2)', '등급',
  '사업자번호', '대표자명', '업태', '종목', '주소', '상세 주소', '세금계산서 메일', '사업자등록증', '비밀번호 변경 필요'];
const AC = { id: 1, company: 2, person: 3, phone: 4, status: 5, at: 6, approvedAt: 7, memo: 8, salt: 9, hash: 10, grade: 11,
  bizNo: 12, ceo: 13, bizType: 14, bizItem: 15, addr: 16, addr2: 17, taxEmail: 18, cert: 19, mustChange: 20 };
const ACC_LABEL = { pending: '승인 대기', approved: '승인', stopped: '정지' };
const DRAFT_SHEET = '임시 저장';
const TRASH_SHEET = '삭제된 발주';
const TOKEN_DAYS = 180;
const TZ = 'Asia/Seoul';

// ---------- 입구 ----------
function doPost(e) {
  GRADES_ = null;
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: '잘못된 요청이에요' }); }
  try {
    switch (req.action) {
      case 'signup':   return json_({ ok: true, account: signup_(req) });
      case 'login':    return json_(Object.assign({ ok: true }, login_(req.loginId, req.password)));
      case 'me':       { const a = session_(req.token); return json_({ ok: true, account: pub_(a), dataKey: dataKey_(), catalog: catalog_(), pricing: pricing_(a) }); }
      case 'logout':   PropertiesService.getScriptProperties().deleteProperty('tok:' + String(req.token || '')); return json_({ ok: true });
      case 'order':    return json_({ ok: true, order: saveOrder_(session_(req.token), req.order) });
      case 'myOrders': { const a = session_(req.token); return json_({ ok: true, orders: listOrders_().filter(function (o) { return o.accountId === a.id; }) }); }
      case 'editOrder': return json_(Object.assign({ ok: true }, editOrder_(session_(req.token), req.id, req.order)));
      case 'saveDraft': return json_({ ok: true, savedAt: saveDraft_(session_(req.token), req.draft) });
      case 'getDraft':  return json_({ ok: true, draft: getDraft_(session_(req.token)) });
      case 'updateProfile':  return json_({ ok: true, account: updateProfile_(session_(req.token), req.profile, req.cert) });
      case 'changePassword': return json_({ ok: true, account: changePassword_(session_(req.token), req.current, req.password) });

      case 'auth':          auth_(req.key); return json_({ ok: true });
      case 'adminOrders':   auth_(req.key); return json_({ ok: true, orders: listOrders_() });
      case 'adminData':     auth_(req.key); return json_({ ok: true, dataKey: dataKey_(), catalog: catalog_(), pricing: adminPricing_() });   // 관리자 미리보기용 상품 열쇠
      case 'status':        auth_(req.key); return json_({ ok: true, order: setStatus_(req.id, req.status) });
      case 'resolveRequest': auth_(req.key); return json_({ ok: true, order: resolveRequest_(req.id, !!req.accept) });
      case 'deleteOrder':   auth_(req.key); deleteOrder_(req.id); return json_({ ok: true });
      case 'setRate':       auth_(req.key); return json_({ ok: true, rates: setRate_(req.sku, req.rate, req.grade) });
      case 'setBest':       auth_(req.key); return json_({ ok: true, best: setBest_(req.sku, req.on) });
      case 'setLink':       auth_(req.key); return json_({ ok: true, links: setLink_(req.sku, req.url, req.name) });
      case 'accounts':      auth_(req.key); return json_({ ok: true, accounts: accRows_().map(function (r) { return pub_(acc_(r), true); }), grades: grades_() });
      case 'createAccount': auth_(req.key); return json_(Object.assign({ ok: true }, createAccount_(req.profile, req.grade, req.cert, req.password)));
      case 'updateAccount': auth_(req.key); return json_({ ok: true, account: adminUpdate_(req.id, req.profile, req.cert) });
      case 'setGrade':      auth_(req.key); return json_({ ok: true, account: setGrade_(req.id, req.grade) });
      case 'saveGrades':    auth_(req.key); return json_({ ok: true, grades: saveGrades_(req.grades) });
      case 'setAccount':    auth_(req.key); return json_({ ok: true, account: setAccount_(req.id, req.status) });
      case 'resetPassword': auth_(req.key); return json_({ ok: true, password: resetPassword_(req.id) });
      case 'sendStatement': auth_(req.key); return json_(Object.assign({ ok: true }, sendStatement_(req.mail)));
      default:             return json_({ ok: false, error: '알 수 없는 요청이에요' });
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
  return out.products.length ? out : null;
}

// ---------- 제품별 사입가 비율 (숨긴 '사입가 비율' 탭: SKU | 비율 | 바꾼 시각 | 등급) ----------
// 삼묘오피스 동기화가 '상품 데이터' 탭을 덮어써도 지워지지 않도록 따로 둬요. 등급마다 따로 정하고,
// 정하지 않은 SKU는 그 등급의 비율('사입가 등급' 탭)을 써요. 등급 칸이 비어 있으면 첫 번째 등급 것이에요.
const RATE_SHEET = '사입가 비율';
function rateSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(RATE_SHEET);
  if (!sh) {
    sh = ss.insertSheet(RATE_SHEET);
    sh.setFrozenRows(1);
    sh.hideSheet();
  }
  if (sh.getRange(1, 4).getValue() !== '등급') sh.getRange(1, 1, 1, 4).setValues([['SKU', '비율 (소비자가 대비)', '바꾼 시각', '등급']]);
  return sh;
}
/** [{ row, sku, rate, grade }] */
function rateRows_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(RATE_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  const first = grades_()[0].name;
  return sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues().map(function (r, i) {
    return { row: i + 2, sku: String(r[0] || '').trim(), rate: Number(r[1]), grade: String(r[3] || '').trim() || first };
  }).filter(function (x) { return x.sku && x.rate > 0 && x.rate <= 1; });
}
/** 그 등급의 제품별 비율 { SKU: 비율 } */
function rates_(grade) {
  const out = {};
  rateRows_().forEach(function (x) { if (x.grade === grade) out[x.sku] = x.rate; });
  return out;
}
/** rate: 0.01~1 (소비자가의 몇 %), 비우면 그 등급의 비율로 되돌려요 */
function setRate_(sku, rate, grade) {
  sku = clean_(sku, 60);
  if (!sku) throw new Error('SKU가 없어요');
  const g = grades_().filter(function (x) { return x.name === String(grade || ''); })[0];
  if (!g) throw new Error('등급을 찾지 못했어요. 관리자 화면을 새로고침해 주세요');
  const v = rate === '' || rate == null ? null : Math.round(Number(rate) * 1000) / 1000;
  if (v !== null && !(v >= 0.01 && v <= 1)) throw new Error('비율은 1~100% 사이로 넣어 주세요');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = rateSheet_();
    const hit = rateRows_().filter(function (x) { return x.sku === sku && x.grade === g.name; })[0];
    if (v === null) { if (hit) sh.deleteRow(hit.row); }
    else if (hit) sh.getRange(hit.row, 2, 1, 3).setValues([[v, new Date(), text_(g.name)]]);
    else sh.appendRow([text_(sku), v, new Date(), text_(g.name)]);
  } finally { lock.releaseLock(); }
  return rates_(g.name);
}

// ---------- BEST 상품 (관리자가 주문 화면 미리보기에서 켜고 꺼요) ----------
// 스크립트 속성 BEST_SKUS 에 SKU 목록(JSON)을 넣어 둬요. 먼저 켠 상품이 앞에 와요.
function best_() {
  try {
    const v = JSON.parse(PropertiesService.getScriptProperties().getProperty('BEST_SKUS') || '[]');
    return Array.isArray(v) ? v.filter(function (s) { return typeof s === 'string' && s; }) : [];
  } catch (e) { return []; }
}
function setBest_(sku, on) {
  sku = clean_(sku, 60);
  if (!sku) throw new Error('SKU가 없어요');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const list = best_().filter(function (s) { return s !== sku; });
    if (on) list.push(sku);
    if (list.length > 300) throw new Error('BEST 상품은 300개까지 정할 수 있어요');
    PropertiesService.getScriptProperties().setProperty('BEST_SKUS', JSON.stringify(list));
    return list;
  } finally { lock.releaseLock(); }
}

// ---------- 사입가 등급 ('사입가 등급' 탭: 등급 | 사입가 비율 | 신규 가입 기본) ----------
// 거래처마다 '거래처' 탭 '등급' 열에 등급 이름이 있어요. 비어 있거나 없는 이름이면 '기본' 등급을 써요.
const GRADE_SHEET = '사입가 등급';
const GRADE_SEED = [['VIP', 0.5, ''], ['일반', 0.6, '기본']];
let GRADES_ = null;   // 요청 한 번 안에서만 기억해요
function gradeSheet_() {
  const ss = book_();
  let sh = ss.getSheetByName(GRADE_SHEET);
  if (!sh) {
    sh = ss.insertSheet(GRADE_SHEET);
    sh.getRange(1, 1, 1, 3).setValues([['등급', '사입가 비율 (소비자가 대비)', '신규 가입 기본']])
      .setFontWeight('bold').setBackground('#1E4D76').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.setColumnWidths(1, 3, 170);
    sh.getRange('B2:B').setNumberFormat('0%');
    sh.getRange(2, 1, GRADE_SEED.length, 3).setValues(GRADE_SEED);
    // 등급이 생기기 전에 바꾼 제품별 비율은 첫 등급(VIP) 것으로 적어 둬요
    const rs = rateSheet_(), n = rs.getLastRow() - 1;
    if (n > 0) {
      const col = rs.getRange(2, 4, n, 1);
      col.setValues(col.getValues().map(function (r) { return [String(r[0] || '').trim() || GRADE_SEED[0][0]]; }));
    }
    SpreadsheetApp.flush();
  }
  return sh;
}
/** [{ name, rate, isDefault }] — 시트 순서대로, 기본 등급은 꼭 하나 */
function grades_() {
  if (GRADES_) return GRADES_;
  const sh = gradeSheet_(), last = sh.getLastRow(), out = [], seen = {};
  if (last >= 2) sh.getRange(2, 1, last - 1, 3).getValues().forEach(function (r) {
    const name = String(r[0] || '').trim(), v = Number(r[1]);
    if (!name || seen[name] || !(v > 0 && v <= 1)) return;
    seen[name] = true;
    out.push({ name: name, rate: Math.round(v * 1000) / 1000, isDefault: !!String(r[2] || '').trim() });
  });
  if (!out.length) out.push({ name: '일반', rate: 0.6, isDefault: true });
  let found = false;
  out.forEach(function (g) { if (g.isDefault) { if (found) g.isDefault = false; found = true; } });
  if (!found) out[out.length - 1].isDefault = true;
  GRADES_ = out;
  return out;
}
function defaultGrade_() { return grades_().filter(function (g) { return g.isDefault; })[0]; }
function gradeOf_(a) {
  const name = a && a.grade;
  return grades_().filter(function (g) { return g.name === name; })[0] || defaultGrade_();
}
/** 거래처 화면에 주는 가격 정보 */
function pricing_(a) {
  const g = gradeOf_(a);
  return { grade: g.name, rate: g.rate, rates: rates_(g.name), best: best_(), links: links_() };
}
/** 관리자 미리보기: 모든 등급 + 등급별 제품 비율 */
function adminPricing_() {
  const gs = grades_(), table = {};
  gs.forEach(function (g) { table[g.name] = {}; });
  rateRows_().forEach(function (x) { if (table[x.grade]) table[x.grade][x.sku] = x.rate; });
  return { grades: gs, table: table, best: best_(), links: links_() };
}

// ---------- 상품 자세히 보기 링크 ('상품 링크' 탭: SKU | 상품명 | 링크 | 바꾼 시각) ----------
// 확대 화면의 '해당 상품 자세히 보기' 버튼이 여는 스마트스토어 상품 페이지예요.
// 시트에서 바로 고쳐도 되고, 관리자 미리보기의 확대 화면에서 고쳐도 돼요. 링크가 비어 있으면 버튼이 안 보여요.
const LINK_SHEET = '상품 링크';
function linkSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(LINK_SHEET);
  if (!sh) { sh = ss.insertSheet(LINK_SHEET); sh.setFrozenRows(1); }
  if (sh.getRange(1, 1).getValue() !== 'SKU') sh.getRange(1, 1, 1, 4).setValues([['SKU', '상품명 (참고용)', '링크 (https://…)', '바꾼 시각']]);
  return sh;
}
// ---------- 거래명세서 발행: PDF를 첨부해 메일로 보내고 '명세서 발송' 탭에 기록 ----------
const SEND_SHEET = '명세서 발송';
const BRAND_FROM = 'lakepark@sammyostore.com';
function sendSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SEND_SHEET);
  if (!sh) { sh = ss.insertSheet(SEND_SHEET); sh.setFrozenRows(1); }
  if (sh.getRange(1, 1).getValue() !== '보낸 시각') sh.getRange(1, 1, 1, 8).setValues([['보낸 시각', '업체', '받는 메일', '참조', '제목', '예상 발송일', '합계 금액', '발주번호']]);
  return sh;
}
function mails_(v, max) {
  const list = String(v || '').split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  if (list.length > max) throw new Error('메일 주소가 너무 많아요');
  list.forEach(function (x) { if (!EMAIL_RE.test(x) || x.length > 100) throw new Error('메일 주소를 확인해 주세요: ' + x); });
  return list.join(',');
}
/** 편집기에서 한 번 실행하세요: 메일 보내기 권한을 허용하고, 보내는 주소(lakepark) 등록 여부를 보여 줘요 */
function checkMail() {
  Logger.log('오늘 더 보낼 수 있는 메일: ' + MailApp.getRemainingDailyQuota() + '통');
  const ok = GmailApp.getAliases().indexOf(BRAND_FROM) >= 0;
  Logger.log(ok ? BRAND_FROM + ' 주소로 보내요' : BRAND_FROM + ' 이(가) 아직 Gmail 보내는 주소에 없어요. ' + Session.getEffectiveUser().getEmail() + ' 로 보내고 답장은 ' + BRAND_FROM + ' 로 받아요');
}

function sendStatement_(m) {
  m = m || {};
  const to = mails_(m.to, 5), cc = mails_(m.cc, 5);
  if (!to) throw new Error('받는 메일 주소를 넣어 주세요');
  const subject = clean_(m.subject, 200), body = String(m.body || '').slice(0, 10000);
  if (!subject || !body.trim()) throw new Error('제목과 내용을 넣어 주세요');
  const b64 = String(m.pdf || '');
  if (!b64 || b64.length > 14e6) throw new Error('거래명세서 PDF를 만들지 못했어요');
  const fname = (clean_(m.filename, 120).replace(/[\\/:*?"<>|]/g, '') || '거래명세서').replace(/\.pdf$/i, '') + '.pdf';
  const pdf = Utilities.newBlob(Utilities.base64Decode(b64), 'application/pdf', fname);
  if (MailApp.getRemainingDailyQuota() < 2 + (cc ? cc.split(',').length : 0)) throw new Error('오늘 보낼 수 있는 메일 수를 다 썼어요. 내일 다시 보내 주세요');
  // 보내는 주소: Gmail '다른 주소에서 메일 보내기'에 BRAND_FROM 이 등록돼 있으면 그 주소로, 아니면 이 계정으로 보내고 답장은 BRAND_FROM 으로 받아요
  // 사본: BRAND_FROM 메일함(다음)에도 남도록 숨은참조로 보내요
  const opt = { name: clean_(m.fromName, 40) || '삼묘상점', attachments: [pdf], replyTo: BRAND_FROM, bcc: BRAND_FROM };
  if (cc) opt.cc = cc;
  let alias = false;
  try { alias = GmailApp.getAliases().indexOf(BRAND_FROM) >= 0; } catch (err) {}
  if (alias) GmailApp.sendEmail(to, subject, body, Object.assign({ from: BRAND_FROM }, opt));
  else MailApp.sendEmail(to, subject, body, opt);
  const from = alias ? BRAND_FROM : Session.getEffectiveUser().getEmail();
  try {
    sendSheet_().appendRow([new Date(), text_(clean_(m.company, 60)), text_(to), text_(cc), text_(subject), text_(clean_(m.shipDate, 20)),
      Number(m.amount) || 0, text_((Array.isArray(m.orders) ? m.orders : []).slice(0, 50).join(', '))]);
  } catch (err) {}
  return { sentAt: new Date().toISOString(), to: to, from: from };
}

function goodUrl_(u) {
  u = String(u || '').trim();
  return /^https:\/\/[^\s<>"']+$/.test(u) && u.length <= 500 ? u : '';
}
function links_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(LINK_SHEET);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach(function (r) {
    const sku = String(r[0] || '').trim(), u = goodUrl_(r[2]);
    if (sku && u) out[sku] = u;
  });
  return out;
}
/** 관리자: 한 상품의 링크 넣기 · 고치기 · 지우기(빈 값) */
function setLink_(sku, url, name) {
  sku = clean_(sku, 60);
  if (!sku) throw new Error('SKU가 없어요');
  url = String(url || '').trim();
  const u = goodUrl_(url);
  if (url && !u) throw new Error('링크는 https:// 로 시작하는 주소로 넣어 주세요');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = linkSheet_(), n = sh.getLastRow();
    const skus = n > 1 ? sh.getRange(2, 1, n - 1, 1).getValues().map(function (r) { return String(r[0] || '').trim(); }) : [];
    const i = skus.indexOf(sku);
    if (i >= 0) sh.getRange(i + 2, 3, 1, 2).setValues([[u, new Date()]]);
    else if (u) sh.appendRow([text_(sku), clean_(name, 100), u, new Date()]);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  return links_();
}

/** 거래처 등급 바꾸기 */
function setGrade_(id, grade) {
  const a = findAcc_(id);
  if (!a) throw new Error('거래처를 찾지 못했어요');
  const g = grades_().filter(function (x) { return x.name === String(grade || ''); })[0];
  if (!g) throw new Error('등급을 찾지 못했어요. 새로고침해 주세요');
  accSheet_().getRange(a.row, AC.grade).setValue(text_(g.name));
  SpreadsheetApp.flush();
  return pub_(findAcc_(id), true);
}
/** 등급 목록 저장: [{ name, rate, isDefault, from(원래 이름) }]. 이름을 바꾸면 거래처 · 제품 비율도 따라 바뀌고,
 *  지운 등급의 거래처는 기본 등급으로, 그 등급의 제품별 비율은 지워져요. */
function saveGrades_(list) {
  if (!Array.isArray(list) || !list.length || list.length > 20) throw new Error('등급은 1~20개로 정해 주세요');
  const next = list.map(function (g) {
    const name = clean_(g && g.name, 20), v = Math.round(Number(g && g.rate) * 1000) / 1000;
    if (!name) throw new Error('등급 이름을 넣어 주세요');
    if (!(v >= 0.01 && v <= 1)) throw new Error(name + ': 비율은 1~100% 사이로 넣어 주세요');
    return { name: name, rate: v, isDefault: !!(g && g.isDefault), from: clean_(g && g.from, 20) };
  });
  const names = {};
  next.forEach(function (g) { if (names[g.name]) throw new Error('같은 이름의 등급이 있어요: ' + g.name); names[g.name] = true; });
  if (next.filter(function (g) { return g.isDefault; }).length !== 1) throw new Error('신규 가입 기본 등급을 하나만 골라 주세요');
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const old = grades_().map(function (g) { return g.name; });
    const rename = {}, kept = {};
    next.forEach(function (g) {
      if (g.from && old.indexOf(g.from) >= 0) { kept[g.from] = true; if (g.from !== g.name) rename[g.from] = g.name; }
    });
    const removed = {};
    old.forEach(function (n) { if (!kept[n]) removed[n] = true; });
    // 거래처 등급
    const as = accSheet_();
    accRows_().forEach(function (r) {
      const v = String(r.values[AC.grade - 1] || '').trim();
      if (rename[v]) as.getRange(r.row, AC.grade).setValue(text_(rename[v]));
      else if (removed[v]) as.getRange(r.row, AC.grade).setValue('');
    });
    // 제품별 비율 (아래 줄부터 지워야 줄 번호가 안 밀려요)
    const rs = rateSheet_();
    rateRows_().reverse().forEach(function (x) {
      if (removed[x.grade]) rs.deleteRow(x.row);
      else rs.getRange(x.row, 4).setValue(text_(rename[x.grade] || x.grade));
    });
    // 등급 탭
    const sh = gradeSheet_(), last = sh.getLastRow();
    if (last >= 2) sh.getRange(2, 1, last - 1, 3).clearContent();
    sh.getRange(2, 1, next.length, 3).setValues(next.map(function (g) { return [text_(g.name), g.rate, g.isDefault ? '기본' : '']; }));
    sh.getRange(2, 2, next.length, 1).setNumberFormat('0%');
    SpreadsheetApp.flush();
    GRADES_ = null;
    return grades_();
  } finally { lock.releaseLock(); }
}
/** 발주 금액을 서버에서 다시 계산해요: 거래처 등급과 '상품 데이터' 탭의 판매가 기준 (화면에서 바꾼 값은 무시) */
function reprice_(acc, order) {
  const p = pricing_(acc);
  order.rate = p.rate;
  order.grade = p.grade;
  const sh = SpreadsheetApp.getActive().getSheetByName(CATALOG_SHEET);
  const retail = {};
  if (sh && sh.getLastRow() >= 4) sh.getRange(4, 1, sh.getLastRow() - 3, 4).getValues().forEach(function (r) {
    const sku = String(r[0] || '').trim(); if (sku) retail[sku] = Number(r[3]) || 0;
  });
  const t = { kinds: 0, qty: 0, retail: 0, amount: 0, ask: false };
  order.groups.forEach(function (g) {
    let ga = 0, gq = 0;
    (g.lines || []).forEach(function (l) {
      const q = Math.max(0, Math.floor(Number(l.qty) || 0));
      l.qty = q;
      if (Object.prototype.hasOwnProperty.call(retail, l.sku)) {
        const r = p.rates[l.sku] || p.rate;
        l.retail = retail[l.sku]; l.rate = r; l.price = Math.round(l.retail * r);
      }
      l.amount = (Number(l.price) || 0) * q;
      if (!l.price) t.ask = true;
      ga += l.amount; gq += q;
      t.kinds++; t.retail += (Number(l.retail) || 0) * q;
    });
    g.amount = ga; g.qty = gq;
    t.amount += ga; t.qty += gq;
  });
  order.totals = t;
  return order;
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
// 아이디는 메일 주소예요 (예전에 만든 영문 아이디도 그대로 로그인돼요).
// 사업자 정보 · 세금계산서 메일 · 사업자등록증(구글 드라이브 '거래처 사업자등록증' 폴더)을 같이 받아요.
function accSheet_() {
  const ss = book_();
  let sh = ss.getSheetByName(ACC_SHEET);
  if (!sh) {
    sh = ss.insertSheet(ACC_SHEET);
    sh.setFrozenRows(1);
    sh.setColumnWidths(1, ACC_HEADERS.length, 110);
    sh.setColumnWidth(AC.id, 180);
    sh.setColumnWidth(AC.company, 160);
    sh.getRange('F:G').setNumberFormat('yyyy-mm-dd hh:mm');
    sh.hideColumns(AC.salt, 2);
  }
  // 예전에 만든 시트에도 새 열 머리글을 붙여요
  const head = sh.getRange(1, 1, 1, ACC_HEADERS.length).getValues()[0];
  if (head.some(function (v, i) { return String(v) !== ACC_HEADERS[i]; })) {
    sh.getRange(1, 1, 1, ACC_HEADERS.length).setValues([ACC_HEADERS])
      .setFontWeight('bold').setBackground('#1E4D76').setFontColor('#FFFFFF');
  }
  return sh;
}

function accRows_() {
  const sh = accSheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, ACC_HEADERS.length).getValues().map(function (r, i) { return { row: i + 2, values: r }; });
}

// 거래처가 적는 정보: 키 → [열, 최대 글자 수, 이름]
const PROFILE = {
  company: [AC.company, 60, '상호'], person: [AC.person, 30, '담당자'], phone: [AC.phone, 30, '연락처'],
  bizNo: [AC.bizNo, 20, '사업자번호'], ceo: [AC.ceo, 30, '대표자명'], bizType: [AC.bizType, 100, '업태'], bizItem: [AC.bizItem, 200, '종목'],
  addr: [AC.addr, 120, '주소'], addr2: [AC.addr2, 80, '상세 주소'], taxEmail: [AC.taxEmail, 100, '세금계산서 메일'],
};
// 발주하려면 꼭 있어야 하는 정보 (사업자등록증 포함)
const REQUIRED = ['company', 'person', 'phone', 'bizNo', 'ceo', 'bizType', 'bizItem', 'addr', 'taxEmail'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function acc_(r) {
  const v = r.values, label = String(v[AC.status - 1]);
  const status = label === ACC_LABEL.approved ? 'approved' : label === ACC_LABEL.stopped ? 'stopped' : 'pending';
  const iso = function (d) { return d instanceof Date ? d.toISOString() : ''; };
  const a = { row: r.row, id: String(v[AC.id - 1]), status: status, createdAt: iso(v[AC.at - 1]), approvedAt: iso(v[AC.approvedAt - 1]),
    salt: String(v[AC.salt - 1]), hash: String(v[AC.hash - 1]), grade: String(v[AC.grade - 1] || '').trim(),
    memo: String(v[AC.memo - 1] || ''), cert: String(v[AC.cert - 1] || '').trim(), mustChange: !!String(v[AC.mustChange - 1] || '').trim() };
  Object.keys(PROFILE).forEach(function (k) { a[k] = String(v[PROFILE[k][0] - 1] == null ? '' : v[PROFILE[k][0] - 1]).trim(); });
  return a;
}
/** 비어 있는 필수 정보 이름들 */
function missing_(a) {
  const out = REQUIRED.filter(function (k) { return !a[k]; }).map(function (k) { return PROFILE[k][2]; });
  if (!a.cert) out.push('사업자등록증');
  return out;
}
/** 화면에 주는 계정 정보. admin 이면 사업자등록증 주소 · 메모도 */
function pub_(a, admin) {
  const o = { id: a.id, email: a.id.indexOf('@') > 0 ? a.id : '', status: a.status, createdAt: a.createdAt, approvedAt: a.approvedAt,
    grade: gradeOf_(a).name, hasCert: !!a.cert, mustChange: a.mustChange, missing: missing_(a) };
  Object.keys(PROFILE).forEach(function (k) { o[k] = a[k]; });
  if (admin) { o.certUrl = a.cert; o.memo = a.memo; }
  return o;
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
function tempPw_() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let pw = '';
  for (let i = 0; i < 8; i++) pw += chars.charAt(Math.floor(Math.random() * chars.length));
  return pw;
}
function checkPw_(pw) {
  if (pw.length < 6 || pw.length > 100) throw new Error('비밀번호는 6자 이상으로 정해 주세요');
}
/** 관리자가 정하는 처음 비밀번호 (거래처가 첫 로그인 때 바꿔요) */
function initPw_(pw) {
  pw = String(pw).trim();
  if (pw.length < 4 || pw.length > 100) throw new Error('처음 비밀번호는 4자 이상으로 정해 주세요');
  return pw;
}
function email_(v, label) {
  const e = clean_(v, 100).toLowerCase();
  if (!EMAIL_RE.test(e)) throw new Error((label || '메일 주소') + '를 바르게 넣어 주세요');
  return e;
}
/** 받은 정보 정리 (없는 칸은 건드리지 않아요) */
function cleanProfile_(p) {
  const out = {};
  p = p || {};
  Object.keys(PROFILE).forEach(function (k) { if (k in p) out[k] = clean_(p[k], PROFILE[k][1]); });
  if (out.bizNo) {
    const d = out.bizNo.replace(/\D/g, '');
    if (d.length !== 10) throw new Error('사업자번호는 숫자 10자리로 넣어 주세요');
    out.bizNo = d.slice(0, 3) + '-' + d.slice(3, 5) + '-' + d.slice(5);
  }
  if (out.taxEmail) out.taxEmail = email_(out.taxEmail, '세금계산서 메일');
  return out;
}
function writeProfile_(sh, row, p) {
  Object.keys(p).forEach(function (k) { sh.getRange(row, PROFILE[k][0]).setValue(text_(p[k])); });
}

/** 사업자등록증 저장 → 드라이브 파일 주소. cert = { name, type, data(base64) } */
const CERT_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf' };
function saveCert_(email, company, cert) {
  if (!cert || !cert.data) return '';
  const ext = CERT_TYPES[String(cert.type || '').toLowerCase()];
  if (!ext) throw new Error('사업자등록증은 사진(JPG · PNG) 또는 PDF로 올려 주세요');
  const bytes = Utilities.base64Decode(String(cert.data));
  if (bytes.length > 8 * 1024 * 1024) throw new Error('사업자등록증 파일이 너무 커요 (8MB까지)');
  const props = PropertiesService.getScriptProperties();
  let folder = null;
  const fid = props.getProperty('CERT_FOLDER');
  if (fid) try { folder = DriveApp.getFolderById(fid); } catch (e) { folder = null; }
  if (!folder) { folder = DriveApp.createFolder('거래처 사업자등록증'); props.setProperty('CERT_FOLDER', folder.getId()); }
  const day = Utilities.formatDate(new Date(), TZ, 'yyMMdd');
  const name = (clean_(company, 40) || '거래처') + '_' + email + '_' + day + '.' + ext;
  return folder.createFile(Utilities.newBlob(bytes, cert.type, name)).getUrl();
}

function signup_(req) {
  const id = email_(req.email || req.loginId);
  const pw = String(req.password || '');
  checkPw_(pw);
  const p = cleanProfile_(req.profile || req);
  const miss = REQUIRED.filter(function (k) { return !p[k]; }).map(function (k) { return PROFILE[k][2]; });
  if (miss.length) throw new Error(miss.join(', ') + '을(를) 넣어 주세요');
  if (!req.cert || !req.cert.data) throw new Error('사업자등록증을 첨부해 주세요');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (findAcc_(id)) throw new Error('이미 가입된 메일 주소예요. 로그인하거나 삼묘상점에 문의해 주세요');
    if (accRows_().length >= 500) throw new Error('가입 신청이 너무 많아요. 삼묘상점에 문의해 주세요');
    const url = saveCert_(id, p.company, req.cert);
    const salt = salt_();
    const sh = accSheet_();
    sh.appendRow(newRow_(id, ACC_LABEL.pending, '', salt, hash_(salt, pw), '', url, ''));
    writeProfile_(sh, sh.getLastRow(), p);
    return { id: id, company: p.company, status: 'pending' };
  } finally { lock.releaseLock(); }
}
function newRow_(id, status, approvedAt, salt, hash, grade, cert, mustChange) {
  const row = [];
  for (let i = 0; i < ACC_HEADERS.length; i++) row.push('');
  row[AC.id - 1] = text_(id); row[AC.status - 1] = status; row[AC.at - 1] = new Date(); row[AC.approvedAt - 1] = approvedAt;
  row[AC.salt - 1] = salt; row[AC.hash - 1] = hash; row[AC.grade - 1] = grade ? text_(grade) : '';
  row[AC.cert - 1] = cert || ''; row[AC.mustChange - 1] = mustChange || '';
  return row;
}

function login_(loginId, pw) {
  const id = clean_(loginId, 100).toLowerCase();
  const cache = CacheService.getScriptCache(), fk = 'fail:' + id;
  const fails = Number(cache.get(fk) || 0);
  if (fails >= 5) throw new Error('비밀번호를 여러 번 틀렸어요. 10분 뒤에 다시 시도해 주세요');
  const a = findAcc_(id);
  if (!a || !a.hash || hash_(a.salt, String(pw || '')) !== a.hash) {
    cache.put(fk, String(fails + 1), 600);
    throw new Error('메일 주소나 비밀번호가 맞지 않아요');
  }
  cache.remove(fk);
  if (a.status === 'pending') throw new Error('아직 가입 승인 전이에요. 삼묘상점에서 승인하면 로그인할 수 있어요');
  if (a.status === 'stopped') throw new Error('이용이 멈춘 계정이에요. 삼묘상점에 문의해 주세요');
  const props = PropertiesService.getScriptProperties();
  cleanTokens_(props);
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  props.setProperty('tok:' + token, JSON.stringify({ id: a.id, exp: Date.now() + TOKEN_DAYS * 86400000 }));
  return { token: token, account: pub_(a), dataKey: dataKey_(), catalog: catalog_(), pricing: pricing_(a) };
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

/** 거래처: 내 정보 고치기 (사업자등록증을 새로 올리면 바꿔요) */
function updateProfile_(acc, profile, cert) {
  const p = cleanProfile_(profile);
  const blank = REQUIRED.filter(function (k) { return k in p && !p[k]; }).map(function (k) { return PROFILE[k][2]; });
  if (blank.length) throw new Error(blank.join(', ') + '을(를) 비워 둘 수 없어요');
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = accSheet_();
    writeProfile_(sh, acc.row, p);
    if (cert && cert.data) sh.getRange(acc.row, AC.cert).setValue(saveCert_(acc.id, p.company || acc.company, cert));
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  return pub_(findAcc_(acc.id));
}
/** 거래처: 비밀번호 바꾸기 (지금 비밀번호 확인) */
function changePassword_(acc, current, next) {
  if (hash_(acc.salt, String(current || '')) !== acc.hash) throw new Error('지금 비밀번호가 맞지 않아요');
  next = String(next || '');
  checkPw_(next);
  if (next === String(current)) throw new Error('지금과 다른 비밀번호로 정해 주세요');
  const salt = salt_();
  const sh = accSheet_();
  sh.getRange(acc.row, AC.salt, 1, 2).setValues([[salt, hash_(salt, next)]]);
  sh.getRange(acc.row, AC.mustChange).setValue('');
  SpreadsheetApp.flush();
  return pub_(findAcc_(acc.id));
}

/** 관리자: 거래처 미리 등록 (바로 승인 · 임시 비밀번호) → { account, password } */
function createAccount_(profile, grade, cert, password) {
  const p = cleanProfile_(profile);
  const id = email_(profile && profile.email);
  if (!p.company) throw new Error('상호를 넣어 주세요');
  const g = grades_().filter(function (x) { return x.name === String(grade || ''); })[0] || defaultGrade_();
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (findAcc_(id)) throw new Error('이미 등록된 메일 주소예요');
    const url = cert && cert.data ? saveCert_(id, p.company, cert) : '';
    const pw = password ? initPw_(password) : tempPw_(), salt = salt_();
    const sh = accSheet_();
    sh.appendRow(newRow_(id, ACC_LABEL.approved, new Date(), salt, hash_(salt, pw), g.name, url, '임시 비밀번호'));
    const row = sh.getLastRow();
    writeProfile_(sh, row, p);
    if (profile && profile.memo) sh.getRange(row, AC.memo).setValue(text_(clean_(profile.memo, 200)));
    SpreadsheetApp.flush();
    return { account: pub_(findAcc_(id), true), password: pw };
  } finally { lock.releaseLock(); }
}
/** 관리자: 거래처 정보 고치기 */
function adminUpdate_(id, profile, cert) {
  const a = findAcc_(id);
  if (!a) throw new Error('거래처를 찾지 못했어요');
  const p = cleanProfile_(profile);
  if ('company' in p && !p.company) throw new Error('상호는 비워 둘 수 없어요');
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = accSheet_();
    writeProfile_(sh, a.row, p);
    if (profile && 'memo' in profile) sh.getRange(a.row, AC.memo).setValue(text_(clean_(profile.memo, 200)));
    if (cert && cert.data) sh.getRange(a.row, AC.cert).setValue(saveCert_(a.id, p.company || a.company, cert));
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  return pub_(findAcc_(id), true);
}

function setAccount_(id, status) {
  if (!ACC_LABEL[status]) throw new Error('알 수 없는 상태예요');
  const a = findAcc_(id);
  if (!a) throw new Error('거래처를 찾지 못했어요');
  const sh = accSheet_();
  sh.getRange(a.row, AC.status).setValue(ACC_LABEL[status]);
  if (status === 'approved' && !a.approvedAt) sh.getRange(a.row, AC.approvedAt).setValue(new Date());
  // 승인할 때 등급이 비어 있으면 신규 가입 기본 등급을 적어 둬요 (기본 등급을 나중에 바꿔도 그대로)
  if (status === 'approved' && !a.grade) sh.getRange(a.row, AC.grade).setValue(text_(defaultGrade_().name));
  SpreadsheetApp.flush();
  return pub_(findAcc_(id), true);
}

/** 임시 비밀번호 → 거래처가 다음에 로그인하면 바꾸게 해요 */
function resetPassword_(id) {
  const a = findAcc_(id);
  if (!a) throw new Error('거래처를 찾지 못했어요');
  const pw = tempPw_(), salt = salt_();
  const sh = accSheet_();
  sh.getRange(a.row, AC.salt, 1, 2).setValues([[salt, hash_(salt, pw)]]);
  sh.getRange(a.row, AC.mustChange).setValue('임시 비밀번호');
  return pw;
}

/** 처음 한 번 편집기에서 실행해 구글 드라이브 권한을 허용해요 (사업자등록증 저장용) */
function 드라이브권한확인() {
  const f = DriveApp.getRootFolder();
  Logger.log('드라이브 권한 OK: ' + f.getName());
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
  // 세금계산서 때문에 사업자 정보가 다 있어야 발주할 수 있어요
  if (acc.mustChange) throw new Error('임시 비밀번호를 먼저 바꿔 주세요 (오른쪽 위 내 정보)');
  const miss = missing_(acc);
  if (miss.length) throw new Error('내 정보에서 ' + miss.join(', ') + '을(를) 먼저 넣어 주세요');
  reprice_(acc, order);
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
  reprice_(acc, order);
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
