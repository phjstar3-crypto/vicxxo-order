// 운영 설정 — 이 파일만 고쳐도 화면 동작이 바뀝니다.
window.ORDER_CONFIG = {
  shopName: "삼묘상점",
  pageTitle: "굿즈 주문하기 (빅쏘갤러리 전용)",

  // 구글 Apps Script 웹 앱 주소는 여기 적지 않아요 (공개 저장소라서).
  // private/settings.json 에 넣고 tools/lock.ps1 로 잠그면 비밀번호를 안 사람만 쓸 수 있어요.
  // 비어 있으면 '데모 모드': 발주 기록이 이 브라우저에만 저장되고,
  // '구글 시트 내보내기'는 같은 디자인의 엑셀 파일로 저장됩니다.

  // 사입가 = 판매가 × wholesaleRate (0.5 → 판매가의 50%)
  // 화면에는 판매가와 사입가가 함께 보이고, 주문 합계는 사입가로 계산합니다.
  wholesaleRate: 0.5,

  // 최소 주문 금액 (0이면 제한 없음)
  minOrderAmount: 0,

  // 화면에서 숨길 카테고리
  hiddenCategories: [],

  // 신상품(data/new.js)에 NEW 표시를 붙이는 기간 (일)
  newDays: 30,

  // 발주 내역의 '발송 완료 · 출고 반영하기'가 여는 삼묘오피스 주소 (삼묘상점 팀만 열 수 있어요)
  officeUrl: "https://claude.ai/artifact/BRDdxb49QaUnXH9mtDTTqp",
};
