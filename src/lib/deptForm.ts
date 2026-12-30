// 「부서별 근무자 배치」 엑셀 양식(부서별인원배치현황 VER.01)과 같은 모양으로 내보낸다.
// 양식의 병합 · 테두리 · 글꼴 · 줄 높이 · 인쇄 설정을 그대로 따른다. 사람 이름은 넘겨받은 것만 쓴다(여기에는 실제 이름이 없다).
//  · 교대마다 한 묶음: 「주간/야간근무 · 날짜 · 총인원」 → 부서 × (남 BOX&운반 / 여 품질검사) → 「기타 내용」
//  · 부서 이름이 「생산1팀 PE」「생산1팀 PET」처럼 같은 팀으로 시작하면 한 팀으로 묶고 PE · PET 을 나눠 적는다
//  · 이름이 많으면 줄을 늘린다(양식은 줄 수가 정해져 있지만 내용이 넘치지 않게)
//  · 머리칸 바탕색: 주간은 노란색, 야간은 파란색
//  · 「기타 내용」에는 부서마다 원래 근무날인데 휴무가 된 사람을 적는다
import type { Borders, Cell, Style, Workbook, Worksheet } from 'exceljs';

export interface FormGroup { group: string; gender: string; label: string; count: number; diff: number; names: string[] }
/** rested = 그 교대가 원래 근무인데 휴무가 된 사람(회사가 준 휴무 · 승인된 휴무) */
export interface FormBlock { date: string; shift: 'day' | 'night'; depts: { name: string; groups: FormGroup[]; rested?: string[] }[] }

export const DEFAULT_NOTICE = [
  '1. 개인적인 휴무시 해당부서 팀장&반장님께 선보고 후 최소 근무투입 하루 전에 연락해주시기 바랍니다. (중요)',
  '2. 인원배치 조정 및 인원 조정은 17시 이후에는 불가능합니다.(통근버스 운행 등의 사유)',
];

const TITLE = '부 서 별 근 무 자 배 치';
const HY = 'HY견명조';
const MG = '맑은 고딕';
const NAVY = 'FF1F497D'; // 양식의 글자색(테마 「텍스트 2」)
const BLUE = 'FFC5D9F1'; // 머리칸 바탕(야간)
const YELLOW = 'FFFFFF00'; // 머리칸 바탕(주간)
const GRAY = 'FFF2F2F2'; // 남 BOX&운반 줄 바탕
const SUBHEAD = 'FF366092';
const COUNT_FMT = '#,##0"명"';
const DATE_FMT = '[$-F800]dddd\\,\\ mmmm\\ dd\\,\\ yyyy';
const WIDTHS = [7, 4.375, 4.625, 5.125, 10.625, 10.625, 10.625, 10.625, 9.625, 9.625, 9.625, 9.25, 7.625, 14.5];
const LINE_WIDTH = 64; // 이름 칸(E~K) 한 줄에 들어가는 글자 폭(양식 글꼴 10.5 기준)

type Line = 'thin' | 'medium' | 'hair' | 'double';
type Edge = { top?: Line; bottom?: Line; left?: Line; right?: Line };
type Look = { font: string; size: number; bold?: boolean; color?: string; fill?: string; align?: 'center' | 'left'; vertical?: boolean; wrap?: boolean; numFmt?: string };

const textWidth = (t: string) => [...t].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 2 : ch === ' ' ? 0.6 : 1.1), 0);

/** 이름들을 이름 칸 폭에 맞춰 줄로 나눈다 */
export function nameLines(names: string[], width = LINE_WIDTH): string[] {
  const lines: string[] = [];
  let cur: string[] = [];
  let w = 0;
  for (const n of names) {
    const tw = textWidth(n);
    if (cur.length && w + 1.7 + tw > width) { lines.push(cur.join(', ')); cur = []; w = 0; }
    w += tw + (cur.length ? 1.7 : 0);
    cur.push(n);
  }
  if (cur.length) lines.push(cur.join(', '));
  return lines.length ? lines : [''];
}

/** 부서를 팀으로 묶는다: 「생산1팀 PE」「생산1팀 PET」 → 생산1팀(PE, PET). 양식처럼 PE 가 PET 앞에 온다 */
export function teamsOf<T extends { name: string }>(depts: T[]) {
  const teams: { name: string; subs: { sub: string; dept: T }[] }[] = [];
  for (const dept of depts) {
    const [team, ...rest] = dept.name.trim().split(/\s+/);
    let t = teams.find((x) => x.name === team);
    if (!t) teams.push(t = { name: team, subs: [] });
    t.subs.push({ sub: rest.join(' '), dept });
  }
  for (const t of teams) t.subs.sort((a, b) => a.sub.localeCompare(b.sub));
  return teams;
}

function paint(cell: Cell, look: Look, edge: Edge) {
  const style: Partial<Style> = {
    font: { name: look.font, size: look.size, bold: !!look.bold, color: { argb: look.color ?? 'FF000000' } },
    alignment: { horizontal: look.align ?? 'center', vertical: 'middle', wrapText: !!look.wrap, ...(look.vertical ? { textRotation: 'vertical' as const } : {}) },
    border: Object.fromEntries(Object.entries(edge).filter(([, v]) => v).map(([k, v]) => [k, { style: v }])) as Partial<Borders>,
  };
  if (look.fill) style.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: look.fill } };
  if (look.numFmt) style.numFmt = look.numFmt;
  cell.style = style as Style;
}

/** 칸 묶음 하나를 그린다: 병합하고, 바깥 테두리만 긋는다. 값은 왼쪽 위 칸에 넣는다 */
function box(ws: Worksheet, r1: number, c1: number, r2: number, c2: number, value: unknown, look: Look, edge: Edge) {
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      paint(ws.getCell(r, c), look, {
        top: r === r1 ? edge.top : undefined, bottom: r === r2 ? edge.bottom : undefined,
        left: c === c1 ? edge.left : undefined, right: c === c2 ? edge.right : undefined,
      });
    }
  }
  if (r1 !== r2 || c1 !== c2) ws.mergeCells(r1, c1, r2, c2);
  if (value !== undefined && value !== '') ws.getCell(r1, c1).value = value as never;
}

const col = (c: number) => String.fromCharCode(64 + c);

/** 교대 하나의 묶음을 row 부터 그리고, 다음 줄 번호를 돌려준다 */
function drawBlock(ws: Worksheet, row: number, b: FormBlock): number {
  // 주간은 노란색, 야간은 파란색
  const TONE = b.shift === 'day' ? YELLOW : BLUE;
  const head: Look = { font: HY, size: 14, color: NAVY, fill: TONE, wrap: true };
  const teams = teamsOf(b.depts);
  const [y, m, d] = b.date.split('-').map(Number);

  // 줄 계획: 팀 → 구분(남 BOX&운반 / 여 품질검사) → PE · PET → 이름 줄
  const plan = teams.map((t) => {
    const hasSub = t.subs.some((s) => s.sub);
    const order = [...new Set(t.subs.flatMap((s) => s.dept.groups.map((g) => g.group)))].filter((g) => g !== 'F');
    const sections = order.map((group) => {
      const first = t.subs.map((s) => s.dept.groups.find((g) => g.group === group)).find(Boolean)!;
      const subs = t.subs.map((s) => {
        const g = s.dept.groups.find((x) => x.group === group);
        return { sub: s.sub, lines: nameLines(g?.names ?? []), count: g?.count ?? 0, diff: g?.diff ?? 0 };
      });
      return { group, gender: first.gender, label: first.label, subs, count: subs.reduce((n, s) => n + s.count, 0) };
    });
    return { name: t.name, hasSub, sections, rows: sections.reduce((n, s) => n + s.subs.reduce((k, x) => k + x.lines.length, 0), 0), subs: t.subs };
  }).filter((t) => t.rows > 0);

  const first = row + 2;
  const last = first + plan.reduce((n, t) => n + t.rows, 0) - 1;

  // ① 교대 · 날짜 · 총인원
  ws.getRow(row).height = 22.5;
  box(ws, row, 1, row, 4, b.shift === 'day' ? '주간근무' : '야간근무', { font: HY, size: 16, bold: true, color: NAVY, fill: TONE }, { top: 'medium', bottom: 'thin', left: 'medium', right: 'thin' });
  box(ws, row, 5, row, 11, new Date(Date.UTC(y, m - 1, d)), { font: HY, size: 16, bold: true, color: NAVY, numFmt: DATE_FMT }, { top: 'medium', bottom: 'thin', left: 'thin', right: 'thin' });
  box(ws, row, 12, row, 13, '총인원', { font: HY, size: 16, bold: true, color: NAVY, fill: TONE }, { top: 'medium', bottom: 'thin', left: 'thin', right: 'thin' });
  const total = plan.reduce((n, t) => n + t.sections.reduce((k, s) => k + s.count, 0), 0);
  box(ws, row, 14, row, 14, last >= first ? { formula: `SUM(M${first}:M${last})`, result: total } : 0,
    { font: HY, size: 16, color: NAVY, numFmt: COUNT_FMT }, { top: 'medium', bottom: 'thin', left: 'thin', right: 'medium' });

  // ② 머리칸
  ws.getRow(row + 1).height = 22.5;
  box(ws, row + 1, 1, row + 1, 4, '부서', head, { top: 'thin', bottom: 'double', left: 'medium', right: 'thin' });
  box(ws, row + 1, 5, row + 1, 11, TITLE, head, { top: 'thin', bottom: 'double', left: 'thin', right: 'thin' });
  box(ws, row + 1, 12, row + 1, 12, '인원', head, { top: 'thin', bottom: 'double', left: 'thin', right: 'thin' });
  box(ws, row + 1, 13, row + 1, 13, '계', head, { top: 'thin', bottom: 'double', left: 'thin', right: 'thin' });
  box(ws, row + 1, 14, row + 1, 14, '비고', head, { top: 'thin', bottom: 'double', left: 'thin', right: 'medium' });

  // ③ 부서별 이름
  let r = first;
  plan.forEach((t, ti) => {
    const t1 = r;
    const t2 = r + t.rows - 1;
    const teamTop: Line | undefined = ti === 0 ? undefined : 'medium';
    const teamBottom: Line = 'medium';
    t.sections.forEach((sec, si) => {
      const s1 = r;
      const s2 = r + sec.subs.reduce((n, x) => n + x.lines.length, 0) - 1;
      const top: Line | undefined = si === 0 ? teamTop : 'thin';
      const bottom: Line = si === t.sections.length - 1 ? teamBottom : 'thin';
      const fill = sec.group === 'M' ? GRAY : undefined;
      box(ws, s1, 2, s2, 2, sec.gender, { font: HY, size: 12, fill, wrap: true }, { top, bottom, left: 'thin', right: 'thin' });
      if (t.hasSub) box(ws, s1, 3, s2, 3, sec.label, { font: HY, size: 8, fill, vertical: true, wrap: true }, { top, bottom, left: 'thin', right: 'thin' });
      else box(ws, s1, 3, s2, 4, sec.label, { font: HY, size: 8, fill, wrap: true }, { top, bottom, left: 'thin', right: 'thin' });
      sec.subs.forEach((sub, bi) => {
        const b1 = r;
        const b2 = r + sub.lines.length - 1;
        const subTop: Line | undefined = bi === 0 ? top : 'hair';
        const subBottom: Line = bi === sec.subs.length - 1 ? bottom : 'hair';
        if (t.hasSub) box(ws, b1, 4, b2, 4, sub.sub, { font: HY, size: 8, fill }, { top: subTop, bottom: subBottom, left: 'thin', right: 'thin' });
        sub.lines.forEach((text, li) => {
          ws.getRow(r).height = 24.95;
          box(ws, r, 5, r, 11, text, { font: MG, size: 10.5, bold: sec.group === 'M', fill, align: 'left' },
            { top: li === 0 ? subTop : 'hair', bottom: li === sub.lines.length - 1 ? subBottom : 'hair', left: 'thin', right: 'thin' });
          r++;
        });
      });
      box(ws, s1, 12, s2, 12, sec.count, { font: HY, size: 14, fill, numFmt: COUNT_FMT }, { top, bottom, left: 'thin', right: 'thin' });
    });
    const sum = t.sections.reduce((n, s) => n + s.count, 0);
    const note = t.sections.flatMap((sec) => sec.subs.filter((s) => s.diff < 0).map((s) => `${[s.sub, sec.label].filter(Boolean).join(' ')} ${-s.diff}명 부족`)).join('\n');
    box(ws, t1, 1, t2, 1, t.name, { font: HY, size: 12, bold: true, fill: TONE, vertical: true, wrap: true }, { top: teamTop, bottom: teamBottom, left: 'medium', right: 'thin' });
    box(ws, t1, 13, t2, 13, { formula: `SUM(L${t1}:L${t2})`, result: sum }, { font: HY, size: 10.5, numFmt: COUNT_FMT }, { top: teamTop, bottom: teamBottom, left: 'thin', right: 'thin' });
    box(ws, t1, 14, t2, 14, note, { font: HY, size: 11, wrap: true }, { top: teamTop, bottom: teamBottom, left: 'thin', right: 'medium' });
  });

  // ④ 기타 내용: 부서마다 한 줄(원래 근무날인데 휴무가 된 사람을 적는다) + 「기타」
  ws.getRow(r).height = 22.5;
  const head2: Look = { font: HY, size: 14, color: NAVY, fill: TONE, wrap: true };
  box(ws, r, 1, r, 4, '부서', head2, { top: 'medium', bottom: 'thin', left: 'medium', right: 'thin' });
  box(ws, r, 5, r, 11, '기타 내용', head2, { top: 'medium', bottom: 'thin', left: 'thin', right: 'thin' });
  box(ws, r, 12, r, 14, '비고', head2, { top: 'medium', bottom: 'thin', left: 'thin', right: 'medium' });
  r++;
  const etc = [...teams.flatMap((t) => t.subs.map((s) => ({
    name: s.dept.name,
    // 이름이 많으면 칸 폭에 맞춰 줄을 나눈다
    text: [
      ...s.dept.groups.filter((g) => g.group === 'F' && g.names.length).map((g) => `${g.label}: ${g.names.join(', ')}`),
      ...(s.dept.rested?.length ? [nameLines(s.dept.rested.map((n, i) => (i === 0 ? `휴무: ${n}` : n)), 84).join('\n')] : []),
    ].join('\n'),
    bold: true,
  }))), { name: '기타', text: '', bold: false }];
  etc.forEach((e, i) => {
    const end = i === etc.length - 1;
    const top: Line | undefined = i === 0 ? undefined : 'hair';
    const bottom: Line = end ? 'medium' : 'hair';
    const lines = e.text ? e.text.split('\n').length : 1;
    ws.getRow(r).height = lines > 1 ? 16.5 * lines + 6 : 22.5;
    box(ws, r, 1, r, 4, e.name, e.bold ? { font: MG, size: 10, bold: true, color: SUBHEAD, wrap: true } : { font: MG, size: 11 }, { top, bottom, left: 'medium', right: 'thin' });
    box(ws, r, 5, r, 13, e.text, { font: MG, size: 10.5, align: 'left', wrap: lines > 1 }, { top, bottom, left: 'thin', right: 'thin' });
    box(ws, r, 14, r, 14, '', { font: MG, size: 11, align: 'left' }, { top, bottom, left: 'thin', right: 'medium' });
    r++;
  });
  return r;
}

/** 양식 한 장을 통합 문서에 그린다(교대 묶음 여러 개 + 공지사항) */
export function drawDeptForm(wb: Workbook, blocks: FormBlock[], notice: string[] = DEFAULT_NOTICE, sheetName = '근무배치표') {
  const ws = wb.addWorksheet(sheetName, {
    properties: { defaultRowHeight: 24.95, tabColor: { argb: 'FFF79646' } },
    pageSetup: {
      paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true,
      margins: { left: 0.2362, right: 0.2362, top: 0.748, bottom: 0.748, header: 0.315, footer: 0.315 },
    },
  });
  WIDTHS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  ws.getRow(1).height = 45;
  box(ws, 1, 1, 1, 14, TITLE, { font: HY, size: 26, bold: true }, { bottom: 'medium' });

  let r = 2;
  blocks.forEach((b, i) => {
    if (i > 0) { ws.getRow(r).height = 12.75; r++; }
    r = drawBlock(ws, r, b);
  });

  // 공지사항
  const lines = notice.length ? notice : DEFAULT_NOTICE;
  const n1 = r;
  const n2 = r + lines.length - 1;
  box(ws, n1, 1, n2, 2, '공지사항', { font: MG, size: 10 }, { bottom: 'medium', left: 'medium', right: 'thin' });
  lines.forEach((text, i) => {
    ws.getRow(r).height = 24.95;
    box(ws, r, 3, r, 14, text, { font: MG, size: 10, align: 'left' }, { bottom: i === lines.length - 1 ? 'medium' : undefined, left: 'thin', right: 'medium' });
    r++;
  });
  ws.pageSetup.printArea = `A1:${col(14)}${r - 1}`;
  return ws;
}

/** 양식 엑셀 파일(xlsx)을 만든다 */
export async function buildDeptForm(blocks: FormBlock[], notice?: string[]): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  drawDeptForm(wb, blocks, notice);
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
