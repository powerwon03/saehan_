// 근태 평가 엑셀: 「교대 근무표」 양식 모양(부서마다 시트, 합친 칸, 날짜 칸의 글자와 색)으로 나오는지
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { buildEvalSheet, type EvalSheetRow } from '@/lib/evalSheet';
import { evalView } from '@/server/views';
import { seedDemo } from '@/lib/seed';
import { seoulMs } from '@/lib/dates';

const days = Array.from({ length: 31 }, (_, i) => ({ date: `2027-01-${String(i + 1).padStart(2, '0')}`, day: i + 1, dow: (5 + i) % 7 })); // 2027-01-01 은 금요일
const cells = (first: string) => [first, 'D', '', '', 'N', 'N', 'N', 'N', ...Array(23).fill('')];
const person = (factory: string, crew: string, group: string, no: number, first = 'D'): EvalSheetRow => ({
  factory, crew, group, groupLabel: group === 'M' ? 'BOX&운반' : '품질검사', gender: group, empNo: `T-${crew}${group}${no}`, company: '가나', name: `사람${crew}${group}${no}`, cells: cells(first),
});
const rows = [
  person('가공장', 'A', 'M', 4), person('가공장', 'A', 'M', 5),
  person('가공장', 'A', 'W', 1, '휴'), person('가공장', 'A', 'W', 2, '개'), person('가공장', 'A', 'W', 3, '+N'),
  person('가공장', 'B', 'M', 4, '휴'), person('가공장', 'B', 'W', 1, '경'),
  person('나공장', 'A', 'W', 1),
];
async function book() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildEvalSheet({ month: '2027-01', days, rows }));
  return wb;
}
const merges = (ws: ExcelJS.Worksheet) => new Set(Object.values((ws as unknown as { _merges: Record<string, { range: string }> })._merges).map((m) => m.range));
const fill = (ws: ExcelJS.Worksheet, c: string) => (ws.getCell(c).fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb;

describe('근태 평가 엑셀(교대 근무표 양식 모양)', () => {
  it('부서마다 시트가 하나이고, 제목 · 월 띠 · 칸 이름 · 날짜와 요일이 양식 자리에 온다', async () => {
    const wb = await book();
    expect(wb.worksheets.map((w) => w.name)).toEqual(['가공장', '나공장']);
    const ws = wb.worksheets[0];
    expect([ws.getCell('A1').value, ws.getCell('D1').value, ws.getCell('G1').value, ws.getCell('A2').value, ws.getCell('G2').value]).toEqual(['2027년', '가공장', '근태 평가', '근 태 평 가', '01월']);
    expect(['A3', 'B3', 'C3', 'D3', 'E3', 'F3'].map((c) => ws.getCell(c).value)).toEqual(['조', '구분', '성별', '직무코드', '소속회사', '성명']);
    expect([ws.getCell('G3').value, ws.getCell('G4').value, ws.getCell('AK3').value, ws.getCell('AK4').value]).toEqual([1, '금', 31, '일']);
    expect((ws.getCell('H4').font.color as { argb: string }).argb).toBe('FF1F6FEB'); // 토요일 파랑
    expect((ws.getCell('I4').font.color as { argb: string }).argb).toBe('FFD63B3B'); // 일요일 빨강
    const m = merges(ws);
    for (const r of ['A1:C1', 'D1:F1', 'G1:AK1', 'A2:F2', 'G2:AK2', 'A3:A4', 'F3:F4']) expect(m.has(r), r).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', xSplit: 6, ySplit: 4 });
  });

  it('조 · 구분 칸은 세로로 합치고, 날짜 칸은 화면과 같은 글자와 색으로 채운다', async () => {
    const ws = (await book()).worksheets[0];
    const m = merges(ws);
    // 가공장: A조 5명(운반포장 2 + 검사원 3), B조 2명
    for (const r of ['A5:A9', 'B5:B6', 'B7:B9', 'A10:A11']) expect(m.has(r), r).toBe(true);
    expect([ws.getCell('A5').value, ws.getCell('B5').value, ws.getCell('B7').value, ws.getCell('A10').value]).toEqual(['A', '운반포장', '검사원', 'B']);
    expect(['C5', 'D5', 'E5', 'F5', 'C7'].map((c) => ws.getCell(c).value)).toEqual(['남', 'T-AM4', '가나', '사람AM4', '여']);
    // 1일 칸(G): 주 · 주 · 휴(회사) · 개(개인) · 대체 야 · 휴 · 경
    expect(['G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G11'].map((c) => ws.getCell(c).value)).toEqual(['주', '주', '휴', '개', '야', '휴', '경']);
    expect(['G5', 'G7', 'G8', 'G9', 'G11', 'K5'].map((c) => fill(ws, c))).toEqual(['FFFFFF99', 'FFE3E6EA', 'FFF8C9C9', 'FFC9EECF', 'FFE6DCF5', 'FFDCE6F1']);
    expect([ws.getCell('I5').value ?? '', fill(ws, 'I5')]).toEqual(['', undefined]); // 쉬는 날은 빈칸
    expect(ws.getCell('A10').border.top?.style).toBe('medium'); // 조가 바뀌는 줄은 굵은 선
  });

  it('근태 평가 자료를 그대로 넣으면 사람 수만큼 줄이 나오고 병가 표시는 없다', async () => {
    const v = evalView(seedDemo(), seoulMs('2025-04-28', '07:00'), { month: '2025-04' });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildEvalSheet({ month: v.month, days: v.days, rows: v.rows }));
    expect(wb.worksheets.map((w) => w.name)).toEqual([...new Set(v.rows.map((r) => r.factory))]);
    expect(wb.worksheets.reduce((n, w) => n + w.rowCount - 4, 0)).toBe(v.rows.length);
    const seen = new Set<string>();
    wb.worksheets.forEach((w) => w.eachRow((row, r) => { if (r > 4) row.eachCell((c, k) => { if (k > 6) seen.add(String(c.value ?? '')); }); }));
    expect([...seen].filter(Boolean).sort()).toEqual(['야', '주']);
    expect(wb.worksheets[0].getCell('G2').value).toBe('04월');
  });
});
