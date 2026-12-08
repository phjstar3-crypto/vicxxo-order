// 주문서 시트 설계도(OrderDoc.sheetSpec)를 엑셀(.xlsx)로 그립니다 — ExcelJS는 필요할 때만 불러옵니다.
(function () {
  "use strict";

  const EXCELJS_URL = "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js";
  let loading = null;
  function loadExcelJS() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = EXCELJS_URL;
        s.onload = () => (window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error("ExcelJS 없음")));
        s.onerror = () => { loading = null; reject(new Error("ExcelJS를 불러오지 못했습니다")); };
        document.head.appendChild(s);
      });
    }
    return loading;
  }

  const FONT = "맑은 고딕";
  const argb = (hex) => "FF" + String(hex).replace("#", "").toUpperCase();

  function styleCell(cell, st) {
    cell.font = { name: FONT, size: st.size || 10, bold: !!st.bold, color: { argb: argb(st.color || "#1B2533") } };
    if (st.bg) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(st.bg) } };
    cell.alignment = { vertical: "middle", horizontal: st.align || "left", wrapText: !!st.wrap };
    if (st.numFmt && typeof cell.value !== "string") cell.numFmt = st.numFmt;
    if (st.border) cell.border = { bottom: { style: "thin", color: { argb: argb(st.border) } } };
  }

  /** @param {object} spec OrderDoc.sheetSpec(order) @returns {Promise<Blob>} */
  async function buildOrderXlsx(spec) {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    wb.creator = "삼묘상점";
    wb.created = new Date();
    const ws = wb.addWorksheet(spec.sheetName, {
      views: [{ showGridLines: false }],
      pageSetup: {
        paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        horizontalCentered: true,
        margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 },
      },
      headerFooter: { oddFooter: "&C&8&P / &N" },
    });
    ws.columns = spec.widths.map((w) => ({ width: Math.max(1, Math.round((w / 7) * 10) / 10) }));

    spec.rows.forEach((row, i) => {
      const r = i + 1;
      const xr = ws.getRow(r);
      xr.height = Math.round((row.h || 21) * 0.75);
      let c = spec.startCol || 1;
      for (const cell of row.cells) {
        const span = cell.span || 1;
        const st = spec.styles[cell.s] || {};
        const master = xr.getCell(c);
        master.value = cell.f ? { formula: cell.f, result: cell.v } : cell.v ?? "";
        for (let k = 0; k < span; k++) styleCell(xr.getCell(c + k), st);
        if (span > 1) ws.mergeCells(r, c, r, c + span - 1);
        c += span;
      }
    });
    if (spec.headerRow) ws.pageSetup.printTitlesRow = `${spec.headerRow}:${spec.headerRow}`;

    const buf = await wb.xlsx.writeBuffer();
    return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  function saveBlob(blob, filename) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /** 주문 하나를 엑셀 파일로 저장 */
  async function saveOrderXlsx(order) {
    const spec = window.OrderDoc.sheetSpec(order);
    saveBlob(await buildOrderXlsx(spec), `${spec.title}.xlsx`);
  }

  window.buildOrderXlsx = buildOrderXlsx;
  window.saveOrderXlsx = saveOrderXlsx;
})();
