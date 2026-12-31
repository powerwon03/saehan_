// 현장 운영 방식 반영: 결원 충원 순서(이번 달 근무일수), 제품 → 자리 경험 배정, 아웃소싱 인원 요청, 주 단위 생산계획
import { describe, expect, it } from 'vitest';
import { addDays, dow, planWeekOf, planWeekShifts, seoulMs } from '@/lib/dates';
import { effectivePlan, isOut, ix, monthWorkDays, needs, owedRests, personName, recommend, scheduledShift, score, touch } from '@/lib/engine';
import { autoAssign, confirmBoard, FlowError, giveRest, reportAbsence, replaceAssignment, unassign } from '@/lib/flows';
import { seedDemo, virtualize } from '@/lib/seed';
import { pickDemoCast, stageDemoPlan } from '@/lib/demo';
import { adminAction } from '@/server/actions';
import { alertsView, attendanceView, boardView, defaultBoard, deptView, leavesView, planView } from '@/server/views';

// 2025-04-28(월): 1공장 A조 주간 · B조 야간 · C조 휴무
const D = '2025-04-28';
const NOW = seoulMs(D, '07:00');

describe('결원 충원 순서', () => {
  it('쉬는 사람 → 같은 공장 → 그 주에 이미 쉰 사람 → 이번 달 첫 휴무가 빠른 사람 → 이름 순이다', () => {
    const s = seedDemo();
    autoAssign(s, 'f1', D, 'day', NOW);
    const list = recommend(s, { factoryId: 'f1', date: D, shift: 'day', postId: 'f1-L4' });
    expect(list[0].type).toBe('off');
    const off = list.filter((c) => c.type === 'off');
    expect(list.slice(0, off.length)).toEqual(off); // 쉬는 사람이 모두 앞이다
    const here = (c: (typeof list)[number]) => ix(s).person.get(c.personId)!.factoryId === 'f1';
    for (let i = 1; i < off.length; i++) {
      const x = off[i - 1], y = off[i];
      expect(x.owed).toBeNull(); // 회사 사정으로 쉰 사람이 아직 없다
      if (here(x) !== here(y)) { expect(here(x)).toBe(true); continue; } // 같은 공장이 먼저
      if (x.weekRest !== y.weekRest) { expect(x.weekRest).toBe(true); continue; } // 그 주에 이미 쉰 사람이 먼저(덜 피로하다)
      if (x.firstRest !== y.firstRest) { expect(x.firstRest! < y.firstRest!).toBe(true); continue; } // 이번 달 첫 휴무가 빠른 사람
      expect(x.name.localeCompare(y.name, 'ko')).toBeLessThanOrEqual(0); // 모두 같으면 이름 순서
    }
    // 쉬는 사람은 모두 그날까지 이번 달에 한 번은 쉬었다(오늘이 쉬는 날이다)
    expect(off.every((c) => c.firstRest !== null && c.firstRest <= D)).toBe(true);
  });

  it('회사 사정으로 먼저 쉰 사람이 대체근무를 먼저 나오고, 쉰 횟수만큼 나오면 원래 순서로 돌아간다', () => {
    const s = seedDemo();
    autoAssign(s, 'f1', D, 'day', NOW);
    const slot4 = { factoryId: 'f1', date: D, shift: 'day' as const, postId: 'f1-L4' };
    const before = recommend(s, slot4).filter((c) => c.type === 'off' && ix(s).person.get(c.personId)!.factoryId === 'f1');
    // 맨 뒤 두 사람이 이달 초 근무일에 회사 사정으로 쉬었다(뒤 사람이 하루 먼저)
    const [p2, p1] = before.slice(-2).map((c) => ix(s).person.get(c.personId)!);
    const workDays = (p: typeof p1) => { const out: string[] = []; for (let d = '2025-04-01'; d < D && out.length < 3; d = addDays(d, 1)) if (scheduledShift(s, p, d)) out.push(d); return out; };
    const d1 = workDays(p1)[0], d2 = workDays(p2).find((d) => d > d1)!;
    giveRest(s, { personId: p1.id, date: d1, shift: scheduledShift(s, p1, d1)! }, NOW);
    giveRest(s, { personId: p2.id, date: d2, shift: scheduledShift(s, p2, d2)! }, NOW);
    expect(owedRests(s, p1.id, D)).toEqual([d1]);
    const after = recommend(s, slot4);
    expect(after.slice(0, 2).map((c) => c.personId)).toEqual([p1.id, p2.id]); // 먼저 쉰 사람부터
    expect(after[0]).toMatchObject({ owed: d1 });
    // p1 이 그 뒤에 대체근무를 한 번 나왔으면 갚은 것이다
    const any = s.assignments[0];
    s.assignments.push({ ...any, id: 'sub-test', personId: p1.id, date: addDays(d1, 1), source: 'sub' });
    touch(s);
    expect(owedRests(s, p1.id, D)).toEqual([]);
    const again = recommend(s, slot4);
    expect(again[0]).toMatchObject({ personId: p2.id, owed: d2 });
    expect(again.find((c) => c.personId === p1.id)!.owed).toBeNull();
  });

  it('「나올 수 있어요」를 눌러 둔 사람이 맨 앞이고, 그 가운데서는 이번 달 근무일이 적은 사람부터다', () => {
    const s = seedDemo();
    autoAssign(s, 'f1', D, 'day', NOW);
    const slot4 = { factoryId: 'f1', date: D, shift: 'day' as const, postId: 'f1-L4' };
    const off = recommend(s, slot4).filter((c) => c.type === 'off');
    const [a, b] = off.slice(-2);
    s.settings.avail = { [D]: [a.personId, b.personId] };
    touch(s);
    const top = recommend(s, slot4).slice(0, 2);
    expect(top.every((c) => c.avail)).toBe(true);
    expect(top[0].monthDays).toBeLessThanOrEqual(top[1].monthDays);
  });

  it('추천 목록에 전화번호가 함께 나온다(전화로 출근 가능 여부를 확인한다)', () => {
    const s = seedDemo();
    autoAssign(s, 'f1', D, 'day', NOW);
    const list = recommend(s, { factoryId: 'f1', date: D, shift: 'day', postId: 'f1-L4' });
    expect(list.every((c) => c.phone === ix(s).person.get(c.personId)!.phone)).toBe(true);
    expect(list[0].phone).toMatch(/^010-/);
  });
});

describe('라인 배정은 생산 제품 → 자리 경험 순', () => {
  it('그 제품을 해 본 사람이 그 라인에 많이 서 본 사람보다 앞선다', () => {
    const s = seedDemo();
    const row = needs(s, 'f1', D, 'day').find((r) => r.post.id === 'f1-L4')!;
    expect(row.productId).toBeTruthy();
    const [a, b] = s.people.filter((p) => p.factoryId === 'f1' && p.crew === 'A' && p.role === '검사원');
    for (const p of [a, b]) { p.experience = {}; p.productExperience = {}; p.lastPostId = null; }
    a.experience = { 'f1-L4': 1 };
    a.productExperience = { [row.productId!]: 3 };
    b.experience = { 'f1-L4': 30 };
    expect(score(s, a, row, D, false)).toBeGreaterThan(score(s, b, row, D, false));
    // 제품 경험이 같으면 그 라인에 많이 서 본 사람
    b.productExperience = { [row.productId!]: 3 };
    expect(score(s, b, row, D, false)).toBeGreaterThan(score(s, a, row, D, false));
  });
});

describe('주 단위 생산계획 (금요일 야간 ~ 다음 금요일 주간)', () => {
  const FRI = '2025-05-02';

  it('한 주는 금요일 야간에 시작해 다음 금요일 주간에 끝나는 교대 14개다', () => {
    expect(dow(FRI)).toBe(5);
    const shifts = planWeekShifts(FRI);
    expect(shifts).toHaveLength(14);
    expect(shifts[0]).toEqual({ date: FRI, shift: 'night' });
    expect(shifts[13]).toEqual({ date: addDays(FRI, 7), shift: 'day' });
    for (const c of shifts) expect(planWeekOf(c.date, c.shift)).toBe(FRI);
    // 금요일 주간은 앞 주, 그 다음 금요일 야간은 다음 주
    expect(planWeekOf(FRI, 'day')).toBe(addDays(FRI, -7));
    expect(planWeekOf(addDays(FRI, 7), 'night')).toBe(addDays(FRI, 7));
  });

  it('칸을 정하면 그 교대부터 주 끝까지 적히고, 필요 인원은 그 라인·제품의 기준으로 기억된다', () => {
    const s = seedDemo();
    const shifts = planWeekShifts(FRI);
    adminAction(s, NOW, { type: 'planCells', postId: 'f1-L1', cells: shifts.slice(2), productId: 'pr-mak750', status: 'run', need: 3 });
    const post = ix(s).post.get('f1-L1')!;
    expect(effectivePlan(s, post, shifts[1].date, shifts[1].shift).productId).not.toBe('pr-mak750');
    for (const c of shifts.slice(2)) expect(effectivePlan(s, post, c.date, c.shift)).toMatchObject({ productId: 'pr-mak750', status: 'run', inherited: false });
    const v = planView(s, NOW, { factoryId: 'f1', week: FRI });
    const line = v.lines.find((l) => l.postId === 'f1-L1')!;
    expect(line.cells[1].set).toBe(false);
    expect(line.cells[2]).toMatchObject({ set: true, product: '막걸리 750ml', need: 3 });
    expect(v.standards['f1-L1|pr-mak750']).toBe(3);
    // 한 교대만 쉼으로 바꾸면 그 교대만 바뀐다
    adminAction(s, NOW, { type: 'planCells', postId: 'f1-L1', cells: [shifts[5]], productId: 'pr-mak750', status: 'off' });
    const v2 = planView(s, NOW, { factoryId: 'f1', week: FRI }).lines.find((l) => l.postId === 'f1-L1')!;
    expect(v2.cells[5]).toMatchObject({ status: 'off', need: 0 });
    expect(v2.cells[6]).toMatchObject({ status: 'run', need: 3 });
  });

  it('목요일에는 임시, 금요일에 확정하면 배치 화면에도 확정으로 보인다', () => {
    const s = seedDemo();
    const board = { factoryId: 'f1', date: addDays(FRI, 1), shift: 'day' as const };
    expect(planView(s, NOW, { factoryId: 'f1', week: FRI }).final).toBe(false);
    expect(boardView(s, NOW, board)).toMatchObject({ planWeek: FRI, planFinal: false });
    adminAction(s, NOW, { type: 'planWeek', factoryId: 'f1', week: FRI, final: true });
    expect(planView(s, NOW, { factoryId: 'f1', week: FRI }).final).toBe(true);
    expect(boardView(s, NOW, board).planFinal).toBe(true);
    // 다른 공장·다른 주는 그대로 임시
    expect(planView(s, NOW, { factoryId: 'f2', week: FRI }).final).toBe(false);
    expect(planView(s, NOW, { factoryId: 'f1', week: addDays(FRI, 7) }).final).toBe(false);
    adminAction(s, NOW, { type: 'planWeek', factoryId: 'f1', week: FRI, final: false });
    expect(planView(s, NOW, { factoryId: 'f1', week: FRI }).final).toBe(false);
    expect(() => adminAction(s, NOW, { type: 'planWeek', factoryId: 'f1', week: addDays(FRI, 1), final: true })).toThrow('금요일');
  });

  it('「지난주와 같게」는 지난주의 같은 요일·교대 계획을 그대로 적는다', () => {
    const s = seedDemo();
    const prev = planWeekShifts(addDays(FRI, -7));
    adminAction(s, NOW, { type: 'planCells', postId: 'f1-L3', cells: [prev[4]], productId: 'pr-det1l', status: 'run' });
    adminAction(s, NOW, { type: 'planCells', postId: 'f1-L3', cells: [prev[6]], productId: 'pr-det1l', status: 'off' });
    adminAction(s, NOW, { type: 'planCopy', factoryId: 'f1', week: FRI });
    const line = planView(s, NOW, { factoryId: 'f1', week: FRI }).lines.find((l) => l.postId === 'f1-L3')!;
    expect(line.cells.every((c) => c.set)).toBe(true);
    expect(line.cells[4]).toMatchObject({ productId: 'pr-det1l', status: 'run' });
    expect(line.cells[6].status).toBe('off');
  });
});

describe('「오늘 못 나와요」 신고 알림 (휴무 승인 메뉴)', () => {
  it('근무자가 누른 신고가 목록과 배지에 뜨고, 대신 설 사람이 정해지면 배지에서 빠진다', () => {
    const s = seedDemo();
    autoAssign(s, 'f1', D, 'night', NOW);
    confirmBoard(s, 'f1', D, 'night', NOW);
    expect(alertsView(s, NOW)).toMatchObject({ total: 0, openReports: 0, reports: [] });
    const mine = s.assignments.find((a) => a.postId === 'f1-L2')!;
    const name = personName(s, mine.personId);
    const ab = reportAbsence(s, { personId: mine.personId, date: D, shift: 'night', kind: 'absent', reportedBy: 'self' }, NOW)!;
    expect(alertsView(s, NOW)).toMatchObject({ total: 1, openReports: 1, reports: [{ id: ab.id, name, factory: '1공장', shift: 'night' }] });
    expect(leavesView(s, NOW).reports[0]).toMatchObject({ name, status: 'decided', open: true, postCode: 'L-2', factoryId: 'f1', date: D, shift: 'night' });
    expect(boardView(s, NOW, { factoryId: 'f1', date: D, shift: 'night' }).pendingLeaves).toBe(1);
    // 관리자가 직접 등록한 결근은 알림 대상이 아니다
    const other = s.assignments.find((a) => a.postId === 'f1-L3')!;
    reportAbsence(s, { personId: other.personId, date: D, shift: 'night', kind: 'sick', reportedBy: 'support' }, NOW);
    expect(alertsView(s, NOW).openReports).toBe(1);
    // 휴무 신청 대기와 합쳐서 배지에 보인다
    const off = recommend(s, { factoryId: 'f1', date: D, shift: 'night', postId: 'f1-L2' }).find((c) => c.type === 'off')!;
    adminAction(s, NOW, { type: 'placeAbsence', absenceId: ab.id, personId: off.personId });
    expect(alertsView(s, NOW)).toMatchObject({ total: 0, openReports: 0 });
    expect(leavesView(s, NOW).reports[0]).toMatchObject({ status: 'resolved', open: false, resolvedName: off.name });
  });

  it('이틀 넘게 지난 신고는 목록에서 빠진다', () => {
    const s = seedDemo();
    autoAssign(s, 'f1', D, 'night', NOW);
    const mine = s.assignments.find((a) => a.postId === 'f1-L2')!;
    reportAbsence(s, { personId: mine.personId, date: D, shift: 'night', kind: 'absent', reportedBy: 'self' }, NOW);
    expect(leavesView(s, seoulMs(addDays(D, 1), '09:00')).reports).toHaveLength(1);
    expect(leavesView(s, seoulMs(addDays(D, 2), '09:00')).reports).toHaveLength(0);
  });
});

describe('시연 준비(체험 회사)', () => {
  it('이번 주 생산계획은 직접 적고 확정한 상태, 다음 주는 임시로 남는다', () => {
    const s = seedDemo('2025-05-06');
    const before = planView(s, seoulMs('2025-05-06', '07:00'), { factoryId: 'f1' });
    expect(before.week).toBe('2025-05-02');
    stageDemoPlan(s, '2025-05-06');
    const now = seoulMs('2025-05-06', '07:00');
    const week = planView(s, now, { factoryId: 'f1' });
    expect(week.final).toBe(true);
    expect(week.lines.every((l) => l.cells.every((c) => c.set))).toBe(true);
    // 값은 준비 전과 같다(이어받던 계획을 그대로 적었을 뿐)
    expect(week.lines.map((l) => l.cells.map((c) => [c.productId, c.status]))).toEqual(before.lines.map((l) => l.cells.map((c) => [c.productId, c.status])));
    expect(planView(s, now, { factoryId: 'f2' }).final).toBe(true);
    const next = planView(s, now, { factoryId: 'f1', week: '2025-05-09' });
    expect(next.final).toBe(false);
    expect(next.lines.some((l) => l.cells.some((c) => c.set))).toBe(false);
    // 두 번 해도 칸이 겹치지 않는다
    const n = s.plan.length;
    stageDemoPlan(s, '2025-05-06');
    expect(s.plan).toHaveLength(n);
    expect(new Set(s.plan.map((c) => c.id)).size).toBe(n);
  });

  it('금요일에는 주간이 속한 주와 야간이 속한 주를 모두 준비한다', () => {
    const s = seedDemo('2025-05-09');
    stageDemoPlan(s, '2025-05-09');
    expect(Object.keys(s.settings.planWeeks).sort()).toEqual(['f1|2025-05-02', 'f1|2025-05-09', 'f2|2025-05-02', 'f2|2025-05-09']);
  });

  it('체험 근무자 일부는 네팔어 화면을 쓰고, 쉬는 사람 배역은 네팔어 사용자를 먼저 고른다', () => {
    const demo = virtualize(seedDemo());
    const ne = demo.people.filter((p) => p.lang === 'ne');
    expect(ne.length).toBeGreaterThanOrEqual(4);
    expect(ne.every((p) => p.role === '검사원')).toBe(true);
    expect(new Set(demo.people.map((p) => p.name)).size).toBe(demo.people.length);
    const cast = pickDemoCast(demo, NOW);
    expect(cast.worker1).toBeTruthy();
    expect(cast.offWorkers.length).toBeGreaterThanOrEqual(1);
  });

  it('실제 회사에서 켜 두면 체험 회사도 실제 이름을 쓰되, 전화번호와 사번은 가상으로 바꾼다', () => {
    const real = seedDemo();
    const off = virtualize(real);
    expect(off.people.filter((p, i) => p.name === real.people.filter((x) => x.active)[i]?.name).length).toBeLessThan(real.people.length);
    real.settings.demoRealNames = true;
    const on = virtualize(real);
    expect(on.people.map((p) => p.name).sort()).toEqual(real.people.filter((p) => p.active).map((p) => p.name).sort());
    const byName = new Map(real.people.map((p) => [p.name, p]));
    for (const p of on.people) {
      const r = byName.get(p.name)!;
      expect([p.crew, p.role, p.factoryId, p.lang]).toEqual([r.crew, r.role, r.factoryId, r.lang]);
      expect(p.phone).toMatch(/^010-0000-\d{4}$/);
      expect(p.phone).not.toBe(r.phone);
      expect(p.empNo).not.toBe(r.empNo);
    }
    expect(on.settings.demoRealNames).toBeUndefined(); // 체험 회사 설정에는 남기지 않는다
  });

});

describe('배치 화면', () => {
  it('필요 인원을 바꾸면 라인은 그 제품의 기준으로, 고정 자리는 기본 인원으로 기억한다', () => {
    const s = seedDemo();
    const row = () => needs(s, 'f1', D, 'day');
    const l4 = row().find((r) => r.post.id === 'f1-L4')!;
    adminAction(s, NOW, { type: 'needSet', postId: 'f1-L4', productId: l4.productId, need: 0 });
    expect(row().find((r) => r.post.id === 'f1-L4')!.need).toBe(0); // 옆 라인 담당자가 함께 본다
    adminAction(s, NOW, { type: 'needSet', postId: 'f1-L4', productId: l4.productId, need: 3 });
    expect(row().find((r) => r.post.id === 'f1-L4')!.need).toBe(3);
    expect(s.standards.filter((x) => x.postId === 'f1-L4' && x.productId === l4.productId)).toHaveLength(1);
    adminAction(s, NOW, { type: 'needSet', postId: 'f1-MV', need: 3 });
    expect(ix(s).post.get('f1-MV')!.defaultNeed).toBe(3);
  });

  it('근무시간은 주간 08:00~20:00 · 야간 20:00~08:00, 화면을 열면 야간이 기본으로 보인다', () => {
    const s = seedDemo();
    expect(boardView(s, NOW, { factoryId: 'f1', date: D, shift: 'day' }).times).toEqual({ start: '08:00', end: '20:00' });
    expect(boardView(s, NOW, { factoryId: 'f1', date: D, shift: 'night' }).times).toEqual({ start: '20:00', end: '08:00' });
    expect(defaultBoard(s, seoulMs(D, '04:59'))).toEqual({ date: addDays(D, -1), shift: 'night' });
    // 새벽에는 진행 중인 전날 야간, 그 뒤로는 하루 종일 그날 야간(주간은 버튼으로 고른다)
    expect(defaultBoard(s, seoulMs(D, '05:00'))).toEqual({ date: D, shift: 'night' });
    expect(defaultBoard(s, seoulMs(D, '12:00'))).toEqual({ date: D, shift: 'night' });
    expect(defaultBoard(s, seoulMs(D, '23:59'))).toEqual({ date: D, shift: 'night' });
    expect(deptView(s, seoulMs(D, '09:00'), {})).toMatchObject({ date: D, shift: 'night' });
  });
});
