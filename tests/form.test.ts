// 「부서별 근무자 배치」 엑셀 양식: 실제 양식(부서별인원배치현황)과 같은 칸 모양으로 나오는지
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { buildDeptForm, nameLines, teamsOf, type FormBlock } from '@/lib/deptForm';

const people = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
const dept = (name: string, m: number, w: number, f = 0) => ({
  name,
  groups: [
    { group: 'M', gender: '남', label: 'BOX&운반', count: m, diff: 0, names: people('남가', m) },
    { group: 'W', gender: '여', label: '품질검사', count: w, diff: name === '생산2팀' ? -2 : 0, names: people('여나', w) },
    ...(f ? [{ group: 'F', gender: '', label: '반장 · OP', count: f, diff: 0, names: people('반다', f) }] : []),
  ],
});
// 실제 공장 구성과 같은 순서(PET 가 먼저 들어온다)
const block = (date: string, shift: 'day' | 'night'): FormBlock => ({ date, shift, depts: [dept('생산1팀 PET', 4, 14, 2), dept('생산1팀 PE', 2, 3), dept('생산2팀', 5, 12, 1)] });

async function sheet(blocks: FormBlock[], notice?: string[]) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildDeptForm(blocks, notice));
  return wb.worksheets[0];
}
const merges = (ws: ExcelJS.Worksheet) => new Set(Object.values((ws as unknown as { _merges: Record<string, { range: string }> })._merges).map((m) => m.range));

describe('부서별 근무자 배치 엑셀 양식', () => {
  it('팀으로 묶는다: 생산1팀은 PE · PET 으로 나누고(PE 가 먼저), 생산2팀은 나누지 않는다', () => {
    const t = teamsOf([{ name: '생산1팀 PET' }, { name: '생산1팀 PE' }, { name: '생산2팀' }]);
    expect(t.map((x) => [x.name, x.subs.map((s) => s.sub)])).toEqual([['생산1팀', ['PE', 'PET']], ['생산2팀', ['']]]);
  });

  it('이름이 많으면 줄을 나눈다', () => {
    expect(nameLines([])).toEqual(['']);
    expect(nameLines(people('여나', 3))).toEqual(['여나1, 여나2, 여나3']);
    const lines = nameLines(people('홍길동', 30));
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(', ').split(', ')).toHaveLength(30);
  });

  it('양식과 같은 칸 모양으로 나온다(병합 · 머리칸 · 인원 · 계 · 총인원)', async () => {
    const ws = await sheet([block('2026-11-27', 'night')]);
    const m = merges(ws);
    expect(ws.getCell('A1').value).toBe('부 서 별 근 무 자 배 치');
    expect(ws.getCell('A2').value).toBe('야간근무');
    expect(ws.getCell('E2').value).toEqual(new Date(Date.UTC(2026, 10, 27)));
    expect(ws.getCell('L2').value).toBe('총인원');
    expect(ws.getCell('N2').value).toMatchObject({ formula: 'SUM(M4:M11)', result: 40 });
    for (const r of ['A1:N1', 'A2:D2', 'E2:K2', 'L2:M2', 'A3:D3', 'E3:K3']) expect(m.has(r)).toBe(true);
    expect(['A3', 'E3', 'L3', 'M3', 'N3'].map((c) => ws.getCell(c).value)).toEqual(['부서', '부 서 별 근 무 자 배 치', '인원', '계', '비고']);
    // 생산1팀: 남 BOX&운반(PE · PET) → 여 품질검사(PE · PET 2줄)
    expect(ws.getCell('A4').value).toBe('생산1팀');
    expect(['B4', 'C4', 'D4', 'D5'].map((c) => ws.getCell(c).value)).toEqual(['남', 'BOX&운반', 'PE', 'PET']);
    expect(['B6', 'C6', 'D6', 'D7'].map((c) => ws.getCell(c).value)).toEqual(['여', '품질검사', 'PE', 'PET']);
    for (const r of ['A4:A8', 'B4:B5', 'C4:C5', 'E4:K4', 'E5:K5', 'L4:L5', 'B6:B8', 'C6:C8', 'D7:D8', 'E6:K6', 'E7:K7', 'E8:K8', 'L6:L8', 'M4:M8', 'N4:N8']) {
      expect(m.has(r), r).toBe(true);
    }
    expect(ws.getCell('E4').value).toBe('남가1, 남가2');
    expect(String(ws.getCell('E7').value).split(', ').length + String(ws.getCell('E8').value).split(', ').length).toBe(14);
    expect([ws.getCell('L4').value, ws.getCell('L6').value]).toEqual([6, 17]);
    expect(ws.getCell('M4').value).toMatchObject({ formula: 'SUM(L4:L8)', result: 23 });
    // 생산2팀: PE · PET 이 없어 구분 칸을 가로로 합친다. 부족 인원은 비고에
    expect(ws.getCell('A9').value).toBe('생산2팀');
    expect(['B9', 'C9', 'B10', 'C10'].map((c) => ws.getCell(c).value)).toEqual(['남', 'BOX&운반', '여', '품질검사']);
    for (const r of ['A9:A11', 'C9:D9', 'E9:K9', 'B10:B11', 'C10:D11', 'L10:L11', 'M9:M11', 'N9:N11']) expect(m.has(r), r).toBe(true);
    expect(ws.getCell('N9').value).toBe('품질검사 2명 부족');
    // 기타 내용: 부서마다 한 줄(반장 · OP) + 기타
    expect(['A12', 'E12', 'L12'].map((c) => ws.getCell(c).value)).toEqual(['부서', '기타 내용', '비고']);
    expect(['A13', 'A14', 'A15', 'A16'].map((c) => ws.getCell(c).value)).toEqual(['생산1팀 PE', '생산1팀 PET', '생산2팀', '기타']);
    expect(ws.getCell('E14').value).toBe('반장 · OP: 반다1, 반다2');
    // 공지사항
    expect(ws.getCell('A17').value).toBe('공지사항');
    expect(String(ws.getCell('C17').value)).toContain('1. 개인적인 휴무시');
    expect(ws.pageSetup).toMatchObject({ orientation: 'portrait', paperSize: 9, fitToPage: true, printArea: 'A1:N18' });
  });

  it('모양(글꼴 · 바탕 · 테두리 · 줄 높이)이 양식과 같다', async () => {
    const ws = await sheet([block('2026-11-27', 'night')]);
    expect(ws.getRow(1).height).toBe(45);
    expect(ws.getRow(2).height).toBe(22.5);
    expect(ws.getRow(4).height).toBe(24.95);
    expect(ws.getColumn(1).width).toBe(7);
    expect(ws.getColumn(14).width).toBe(14.5);
    expect(ws.getCell('A1').font).toMatchObject({ name: 'HY견명조', size: 26, bold: true });
    expect(ws.getCell('A2').fill).toMatchObject({ fgColor: { argb: 'FFC5D9F1' } });
    expect(ws.getCell('A2').border).toMatchObject({ top: { style: 'medium' }, left: { style: 'medium' } });
    expect(ws.getCell('A3').border.bottom).toEqual({ style: 'double' });
    expect(ws.getCell('A4').alignment).toMatchObject({ textRotation: 'vertical' });
    expect(ws.getCell('E4').fill).toMatchObject({ fgColor: { argb: 'FFF2F2F2' } }); // 남 BOX&운반 줄은 회색 바탕
    expect(ws.getCell('E6').fill?.type === 'pattern' && (ws.getCell('E6').fill as ExcelJS.FillPattern).pattern).not.toBe('solid');
    expect(ws.getCell('E4').border.bottom).toEqual({ style: 'hair' });
    expect(ws.getCell('E5').border.bottom).toEqual({ style: 'thin' });
    expect(ws.getCell('A9').border.top).toEqual({ style: 'medium' }); // 팀 사이는 굵은 줄
    expect(ws.getCell('N4').border.right).toEqual({ style: 'medium' });
    expect(ws.getCell('L4').numFmt).toBe('#,##0"명"');
  });

  it('다음 교대를 함께 넣으면 아래에 한 묶음이 더 나오고, 공지사항은 맨 아래에 한 번만 나온다', async () => {
    const ws = await sheet([block('2026-11-27', 'night'), block('2026-11-28', 'day')], ['1. 첫째 줄', '2. 둘째 줄', '3. 연락처 줄']);
    expect(ws.getCell('A2').value).toBe('야간근무');
    expect(ws.getCell('A18').value).toBe('주간근무');
    expect(ws.getCell('E18').value).toEqual(new Date(Date.UTC(2026, 10, 28)));
    expect(ws.getCell('N18').value).toMatchObject({ formula: 'SUM(M20:M27)' });
    expect(ws.getCell('A33').value).toBe('공지사항');
    expect(['C33', 'C34', 'C35'].map((c) => ws.getCell(c).value)).toEqual(['1. 첫째 줄', '2. 둘째 줄', '3. 연락처 줄']);
    expect(ws.pageSetup.printArea).toBe('A1:N35');
  });

  it('주간은 노란색, 야간은 파란색 머리칸이다', async () => {
    const ws = await sheet([block('2026-11-27', 'night'), block('2026-11-28', 'day')]);
    const fill = (c: string) => (ws.getCell(c).fill as ExcelJS.FillPattern).fgColor?.argb;
    // 야간 묶음: 교대 · 총인원 · 머리칸 · 팀 이름 · 기타 내용 머리칸
    for (const c of ['A2', 'L2', 'A3', 'E3', 'N3', 'A4', 'A9', 'A12', 'E12', 'L12']) expect(fill(c), c).toBe('FFC5D9F1');
    // 주간 묶음(18번째 줄부터)
    for (const c of ['A18', 'L18', 'A19', 'E19', 'N19', 'A20', 'A25', 'A28', 'E28', 'L28']) expect(fill(c), c).toBe('FFFFFF00');
    // 남 BOX&운반 줄의 회색 바탕은 그대로다
    expect(fill('E20')).toBe('FFF2F2F2');
  });

  it('원래 근무날인데 휴무가 된 사람은 「기타 내용」에 부서별로 적는다', async () => {
    const b = block('2026-11-28', 'day');
    b.depts[0].rested = ['여나1', '여나2']; // 생산1팀 PET
    b.depts[2].rested = people('쉬는사람', 30); // 생산2팀: 많으면 줄을 나누고 줄 높이를 늘린다
    const ws = await sheet([b]);
    expect(['A13', 'A14', 'A15'].map((c) => ws.getCell(c).value)).toEqual(['생산1팀 PE', '생산1팀 PET', '생산2팀']);
    expect(ws.getCell('E13').value ?? '').toBe(''); // 쉬는 사람이 없는 부서는 빈칸
    expect(ws.getCell('E14').value).toBe('반장 · OP: 반다1, 반다2\n휴무: 여나1, 여나2');
    const long = String(ws.getCell('E15').value);
    expect(long.startsWith('반장 · OP: 반다1\n휴무: 쉬는사람1, ')).toBe(true);
    expect(long.replace(/^[^\n]*\n휴무: /, '').split(/, |\n/)).toHaveLength(30);
    expect(ws.getCell('E15').alignment).toMatchObject({ wrapText: true });
    expect(ws.getRow(15).height).toBeGreaterThan(22.5);
    expect(ws.getRow(13).height).toBe(22.5);
  });
});
