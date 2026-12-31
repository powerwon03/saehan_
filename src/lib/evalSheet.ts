// 근태 평가를 「교대 근무표」 양식 모양의 엑셀로 낸다(한 달에 한 파일, 부서마다 시트 하나).
//  1줄: 「2027년」 · 부서 이름 · 「근태 평가」
//  2줄: 「근 태 평 가」 · 「01월」 띠
//  3~4줄: 조 · 구분 · 성별 · 직무코드 · 소속회사 · 성명 + 날짜와 요일
//  그 아래: 사람마다 한 줄. 조 · 구분 칸은 세로로 합치고, 날짜 칸은 화면과 같은 글자 · 색으로 채운다.
import type { Borders, Cell, Workbook, Worksheet } from 'exceljs';
import { CREW_SHORT, WEEKDAY } from './labels';

export interface EvalSheetDay { date: string; day: number; dow: number }
export interface EvalSheetRow {
  factory: string; crew: string; group: string; groupLabel: string; gender: string;
  empNo: string; company: string; name: string;
  /** 날짜 칸: D · N · +D · +N · 결 · 휴 · 경 · 회 · '' */
  cells: string[];
}
export interface EvalSheetInput { month: string; days: EvalSheetDay[]; rows: EvalSheetRow[] }

const FONT = '맑은 고딕';
const NAVY = 'FF1B2A52';
const BAND = 'FF2F5597';
const LINE = 'FFB9C2D3';
/** 날짜 칸의 글자 · 바탕색 · 글자색(화면의 색과 같다) */
export const MARK: Record<string, { text: string; fill: string; color: string }> = {
  D: { text: '주', fill: 'FFFFFF99', color: 'FF3D3500' },
  N: { text: '야', fill: 'FFDCE6F1', color: 'FF1B2A52' },
  '+D': { text: '주', fill: 'FFC9EECF', color: 'FF0B6B2A' },
  '+N': { text: '야', fill: 'FFC9EECF', color: 'FF0B6B2A' },
  결: { text: '결', fill: 'FFF8C9C9', color: 'FFA01414' },
  휴: { text: '휴', fill: 'FFE6DCF5', color: 'FF4B2A86' },
  경: { text: '경', fill: 'FFE6DCF5', color: 'FF4B2A86' },
  회: { text: '회', fill: 'FFE3E6EA', color: 'FF4A5468' },
};
const KIND: Record<string, string> = { M: '운반포장', W: '검사원' };
const CREW_FILL = ['FFDDEBF7', 'FFE2EFDA', 'FFFFF2CC', 'FFF2F2F2'];
/** 왼쪽 칸: 조 · 구분 · 성별 · 직무코드 · 소속회사 · 성명 */
const LEFT = ['조', '구분', '성별', '직무코드', '소속회사', '성명'];
const LEFT_W = [6, 11, 6, 13, 10, 16];
const DAY_W = 4.4;
const HEAD_ROWS = 4;

type Side = 'thin' | 'medium';
interface Look { fill?: string; color?: string; size?: number; bold?: boolean; top?: Side; left?: Side }

function paint(c: Cell, value: string | number, o: Look = {}) {
  c.value = value;
  c.font = { name: FONT, size: o.size ?? 10, bold: o.bold ?? false, color: { argb: o.color ?? 'FF000000' } };
  c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  if (o.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } };
  const side = (s: Side = 'thin') => ({ style: s, color: { argb: s === 'medium' ? NAVY : LINE } });
  c.border = { top: side(o.top), left: side(o.left), bottom: side(), right: side() } as Partial<Borders>;
}

/** 여러 칸을 합친 칸: 테두리가 끊기지 않게 모든 칸에 같은 모양을 넣고 합친다 */
function block(ws: Worksheet, r1: number, c1: number, r2: number, c2: number, value: string, o: Look = {}) {
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) paint(ws.getCell(r, c), r === r1 && c === c1 ? value : '', o);
  if (r1 !== r2 || c1 !== c2) ws.mergeCells(r1, c1, r2, c2);
}

/** 시트 이름에 쓸 수 없는 글자를 빼고 31자로 자른다 */
const sheetName = (s: string) => (s.replace(/[\\/?*[\]:]/g, ' ').trim() || '근태 평가').slice(0, 31);

/** 부서 하나를 시트 한 장으로 그린다 */
export function drawEvalSheet(wb: Workbook, name: string, month: string, days: EvalSheetDay[], rows: EvalSheetRow[]) {
  const ws = wb.addWorksheet(sheetName(name), {
    views: [{ state: 'frozen', xSplit: LEFT.length, ySplit: HEAD_ROWS, showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.25, right: 0.25, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
  });
  const L = LEFT.length;
  const last = L + days.length;
  LEFT_W.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  days.forEach((_, i) => { ws.getColumn(L + 1 + i).width = DAY_W; });

  // 1 · 2줄: 제목과 월 띠
  ws.getRow(1).height = 27;
  ws.getRow(2).height = 27;
  block(ws, 1, 1, 1, 3, `${month.slice(0, 4)}년`, { fill: NAVY, color: 'FFFFFFFF', size: 14, bold: true });
  block(ws, 1, 4, 1, L, name, { fill: NAVY, color: 'FFFFFFFF', size: 14, bold: true });
  block(ws, 1, L + 1, 1, last, '근태 평가', { size: 13, bold: true });
  block(ws, 2, 1, 2, L, '근 태 평 가', { fill: NAVY, color: 'FFFFFFFF', size: 15, bold: true });
  block(ws, 2, L + 1, 2, last, `${month.slice(5)}월`, { fill: BAND, color: 'FFFFFFFF', size: 13, bold: true });

  // 3 · 4줄: 칸 이름, 날짜와 요일
  ws.getRow(3).height = 18;
  ws.getRow(4).height = 18;
  LEFT.forEach((h, i) => block(ws, 3, i + 1, 4, i + 1, h, { fill: NAVY, color: 'FFFFFFFF', bold: true }));
  days.forEach((d, i) => {
    const color = d.dow === 0 ? 'FFD63B3B' : d.dow === 6 ? 'FF1F6FEB' : 'FF1B2A52';
    paint(ws.getCell(3, L + 1 + i), d.day, { fill: 'FFFCE4D6', bold: true });
    paint(ws.getCell(4, L + 1 + i), WEEKDAY[d.dow], { fill: 'FFFCE4D6', color, bold: true });
  });

  // 사람 줄: 조 · 구분이 같은 줄끼리 묶는다
  const sameCrew = (a: EvalSheetRow, b: EvalSheetRow) => a.crew === b.crew;
  const sameKind = (a: EvalSheetRow, b: EvalSheetRow) => sameCrew(a, b) && a.group === b.group;
  const run = (i: number, same: (a: EvalSheetRow, b: EvalSheetRow) => boolean) => {
    if (i > 0 && same(rows[i - 1], rows[i])) return 0;
    let n = 1;
    while (i + n < rows.length && same(rows[i], rows[i + n])) n++;
    return n;
  };
  let crewNo = -1;
  rows.forEach((p, i) => {
    const r = HEAD_ROWS + 1 + i;
    ws.getRow(r).height = 20;
    const crewRun = run(i, sameCrew);
    const kindRun = run(i, sameKind);
    const top: Side | undefined = crewRun ? 'medium' : undefined;
    if (crewRun) {
      crewNo++;
      block(ws, r, 1, r + crewRun - 1, 1, CREW_SHORT[p.crew as 'A'] ?? p.crew, { fill: CREW_FILL[crewNo % CREW_FILL.length], color: NAVY, size: 16, bold: true, top });
    }
    if (kindRun) block(ws, r, 2, r + kindRun - 1, 2, KIND[p.group] ?? p.groupLabel, { bold: true, top });
    paint(ws.getCell(r, 3), p.gender === 'M' ? '남' : '여', { top });
    paint(ws.getCell(r, 4), p.empNo || '-', { top });
    paint(ws.getCell(r, 5), p.company, { top });
    paint(ws.getCell(r, 6), p.name, { bold: true, top });
    days.forEach((_, k) => {
      const m = MARK[p.cells[k] ?? ''];
      paint(ws.getCell(r, L + 1 + k), m?.text ?? '', { fill: m?.fill, color: m?.color, bold: true, top });
    });
  });
  if (!rows.length) block(ws, HEAD_ROWS + 1, 1, HEAD_ROWS + 1, last, '해당하는 근로자가 없습니다.');
  return ws;
}

/** 근태 평가 엑셀 파일(xlsx)을 만든다: 부서마다 시트 하나, 부서는 받은 순서대로 */
export async function buildEvalSheet(input: EvalSheetInput): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const names = [...new Set(input.rows.map((r) => r.factory))];
  if (!names.length) names.push('근태 평가');
  for (const name of names) drawEvalSheet(wb, name, input.month, input.days, input.rows.filter((r) => r.factory === name));
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
