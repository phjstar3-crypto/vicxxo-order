/**
 * 삼묘상점 사입 주문 — Google Apps Script 백엔드
 *
 * 하는 일
 *  - order  : 거래처가 '발주하기'를 누르면 '발주 기록' 시트에 한 줄 추가 (발주번호 발급)
 *  - export : '구글 시트 내보내기' → 토스 스타일 주문서 시트를 새로 만들고, 링크가 있는 사람은 볼 수 있게 공유
 *  - list   : 발주 내역 화면에 발주 기록 전체 전달 (빅쏘갤러리 전용이라 키 없이 볼 수 있음)
 *  - auth   : 관리자 키 확인
 *  - status : 확인 전 / 확인 완료 / 발송 완료 표시 (관리자 키 필요)
 *
 * 설치 방법은 README.md 의 "구글 시트 연결" 을 참고하세요.
 * 스크립트 속성(프로젝트 설정 → 스크립트 속성)에 ADMIN_KEY 를 꼭 넣어 주세요.
 */

const ORDER_SHEET = '발주 기록';
const EXPORT_FOLDER = '사입 주문서 (거래처 내보내기)';
const HEADERS = ['발주번호', '발주일시', '상태', '업체명', '담당자', '연락처', '품목 수', '총 수량', '사입가 합계', '처리일시', '주문 데이터 (수정하지 마세요)'];
const COL = { id: 1, at: 2, status: 3, company: 4, person: 5, phone: 6, kinds: 7, qty: 8, amount: 9, confirmedAt: 10, json: 11 };
const STATUS_LABEL = { new: '확인 전', confirmed: '확인 완료', shipped: '발송 완료' };
const TZ = 'Asia/Seoul';

// ---------- 입구 ----------
function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: '잘못된 요청이에요' }); }
  try {
    switch (req.action) {
      case 'order':  return json_({ ok: true, order: saveOrder_(req.order) });
      case 'export': return json_({ ok: true, url: exportSheet_(req.spec) });
      case 'list':   return json_({ ok: true, orders: listOrders_() });   // 빅쏘갤러리 전용이라 키 없이 조회
      case 'auth':   auth_(req.key); return json_({ ok: true });
      case 'status': auth_(req.key); return json_({ ok: true, order: setStatus_(req.id, req.status) });
      default:       return json_({ ok: false, error: '알 수 없는 요청이에요' });
    }
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function doGet() {
  return json_({ ok: true, service: '삼묘상점 사입 주문' });
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function auth_(key) {
  const k = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!k) throw new Error('ADMIN_KEY가 설정되지 않았어요 (Apps Script 스크립트 속성)');
  if (String(key || '') !== k) throw new Error('관리자 키가 맞지 않아요');
}

// 사용자 입력이 수식(=, +, -, @)으로 읽히지 않도록 글자로 고정
function text_(v) {
  return "'" + String(v == null ? '' : v).slice(0, 2000);
}

// ---------- 발주 기록 시트 ----------
function book_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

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
  return sh;
}

function checkOrder_(o) {
  if (!o || typeof o !== 'object' || !o.customer || !Array.isArray(o.groups) || !o.groups.length) throw new Error('주문 내용이 비어 있어요');
  if (!String(o.customer.company || '').trim()) throw new Error('업체명을 입력해 주세요');
  const lines = o.groups.reduce(function (a, g) { return a + ((g && g.lines) || []).length; }, 0);
  if (lines > 2000) throw new Error('품목이 너무 많아요. 나눠서 발주해 주세요');
}

function saveOrder_(order) {
  checkOrder_(order);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_();
    const now = new Date();
    const day = Utilities.formatDate(now, TZ, 'yyMMdd');
    const last = sh.getLastRow();
    const ids = last > 1 ? sh.getRange(2, COL.id, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    const n = ids.filter(function (id) { return id.indexOf(day + '-') === 0; }).length + 1;
    const id = day + '-' + ('00' + n).slice(-3);

    const o = Object.assign({}, order, { id: id, createdAt: now.toISOString(), status: 'new', confirmedAt: '' });
    const json = JSON.stringify(o);
    if (json.length > 49000) throw new Error('주문 내용이 너무 길어요. 나눠서 발주해 주세요');
    const t = o.totals || {};
    sh.appendRow([
      text_(id), now, STATUS_LABEL.new,
      text_(o.customer.company), text_(o.customer.person), text_(o.customer.phone),
      Number(t.kinds) || 0, Number(t.qty) || 0, Number(t.amount) || 0, '', text_(json),
    ]);
    return o;
  } finally {
    lock.releaseLock();
  }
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
  sh.getRange(r.row, COL.status).setValue(STATUS_LABEL[status]);
  const at = status === 'new' ? '' : new Date();   // 확인·발송한 시각
  sh.getRange(r.row, COL.confirmedAt).setValue(at);
  SpreadsheetApp.flush();
  r.values[COL.status - 1] = STATUS_LABEL[status];
  r.values[COL.confirmedAt - 1] = at;
  return toOrder_(r);
}

// ---------- 구글 시트 내보내기 ----------
function folder_() {
  const it = DriveApp.getFoldersByName(EXPORT_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(EXPORT_FOLDER);
}

function exportSheet_(spec) {
  if (!spec || !Array.isArray(spec.rows) || !Array.isArray(spec.widths) || spec.rows.length > 3000 || spec.widths.length > 26) {
    throw new Error('주문서 형식이 올바르지 않아요');
  }
  const ss = SpreadsheetApp.create(String(spec.title || '사입 주문서').slice(0, 100));
  const sh = ss.getSheets()[0];
  sh.setName(String(spec.sheetName || '사입 주문서').slice(0, 50));
  renderSpec_(sh, spec);

  const file = DriveApp.getFileById(ss.getId());
  file.moveTo(folder_());
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    throw new Error('링크 공유가 막혀 있어요. 구글 계정의 공유 설정을 확인해 주세요');
  }
  return ss.getUrl();
}

function a1_(r, c) {
  return String.fromCharCode(64 + c) + r;
}

// order-doc.js 의 sheetSpec 을 그대로 그립니다 (엑셀 저장과 같은 모양)
function renderSpec_(sh, spec) {
  const nCols = spec.widths.length;
  const nRows = spec.rows.length;
  const start = spec.startCol || 1;

  // 크기 맞추기
  const maxC = sh.getMaxColumns();
  if (maxC < nCols) sh.insertColumnsAfter(maxC, nCols - maxC); else if (maxC > nCols) sh.deleteColumns(nCols + 1, maxC - nCols);
  const maxR = sh.getMaxRows();
  if (maxR < nRows) sh.insertRowsAfter(maxR, nRows - maxR); else if (maxR > nRows) sh.deleteRows(nRows + 1, maxR - nRows);
  sh.setHiddenGridlines(true);
  spec.widths.forEach(function (w, i) { sh.setColumnWidth(i + 1, Math.max(4, Number(w) || 60)); });

  const values = [];
  const byStyle = {};
  const merges = [];
  spec.rows.forEach(function (row, ri) {
    const r = ri + 1;
    const line = new Array(nCols).fill('');
    let c = start;
    (row.cells || []).forEach(function (cell) {
      const span = Math.max(1, Math.min(nCols, cell.span || 1));
      if (c > nCols) return;
      if (cell.f) line[c - 1] = '=' + String(cell.f).replace(/[^A-Z0-9:+*\-()]/gi, '');
      else if (typeof cell.v === 'number') line[c - 1] = cell.v;
      else line[c - 1] = text_(cell.v);
      const a1 = span > 1 ? a1_(r, c) + ':' + a1_(r, c + span - 1) : a1_(r, c);
      if (span > 1) merges.push(a1);
      if (cell.s) (byStyle[cell.s] = byStyle[cell.s] || []).push(a1);
      c += span;
    });
    values.push(line);
  });

  const all = sh.getRange(1, 1, nRows, nCols);
  all.setValues(values)
    .setFontFamily('Noto Sans KR').setFontSize(10).setFontColor('#1B2533')
    .setVerticalAlignment('middle').setBackground('#FFFFFF');

  // 행 높이 (같은 높이끼리 묶어서)
  let s = 0;
  for (let i = 1; i <= nRows; i++) {
    const h = (spec.rows[s] && spec.rows[s].h) || 21;
    const next = i < nRows ? (spec.rows[i].h || 21) : -1;
    if (next !== h) { sh.setRowHeightsForced(s + 1, i - s, h); s = i; }
  }

  merges.forEach(function (a1) { sh.getRange(a1).merge(); });

  Object.keys(byStyle).forEach(function (name) {
    const st = (spec.styles || {})[name];
    if (!st) return;
    const rl = sh.getRangeList(byStyle[name]);
    if (st.bg) rl.setBackground(st.bg);
    if (st.color) rl.setFontColor(st.color);
    if (st.bold) rl.setFontWeight('bold');
    if (st.size) rl.setFontSize(st.size);
    if (st.align) rl.setHorizontalAlignment(st.align);
    if (st.numFmt) rl.setNumberFormat(st.numFmt);
    if (st.wrap) rl.setWrap(true);
    if (st.border) rl.setBorder(null, null, true, null, null, null, st.border, SpreadsheetApp.BorderStyle.SOLID);
  });

  SpreadsheetApp.flush();
}
