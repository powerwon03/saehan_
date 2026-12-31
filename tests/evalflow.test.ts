// 근태 평가 칸 바꾸기 · 저장, 휴무 순번 반영 스위치, 배치 확정과 근무자 알림, 근무자 화면의 소속 · 부서 · 조
import { describe, expect, it } from 'vitest';
import type { State } from '@/lib/types';
import { seedDemo } from '@/lib/seed';
import { addDays, seoulMs } from '@/lib/dates';
import { dayMark, groupMembers, groupOfPerson, grpId, ix, restRotation, scheduledShift, touch } from '@/lib/engine';
import { dutyRoster, syncConfirm } from '@/lib/flows';
import { adminAction, workerAction } from '@/server/actions';
import { deptView, evalView, workerView } from '@/server/views';

const D = '2025-04-28';
const NOW = seoulMs(D, '07:00');
const slot = { date: D, shift: 'day' as const };
/** 1공장 A조 검사원(여): 4/28 은 주간 근무일 */
const women = (s: State) => s.people.filter((p) => p.active && p.factoryId === 'f1' && p.crew === 'A' && groupOfPerson(p) === 'W');
/** 반장이 그날 주간 모든 부서 · 구분에 「그 조 인원 그대로」 보낸 상태(보낸 곳만 배치 · 확정된다) */
function sent(s: State) {
  const o = { ...(s.settings.needOverrides ?? {}) };
  for (const f of s.factories) for (const g of ['M', 'W'] as const) o[`${D}|day|${grpId(f.id, g)}`] = groupMembers(s, f.id, D, 'day', g).count;
  s.settings.needOverrides = o;
  return s;
}
const mark = (s: State, id: string, date: string) => dayMark(s, ix(s).person.get(id)!, date);
const edit = (s: State, changes: { personId: string; date: string; mark: string }[], now = NOW) => adminAction(s, now, { type: 'evalMarks', changes });
const notices = (s: State, id: string) => (s.settings.notices ?? []).filter((n) => n.personId === id);
/** 그 사람이 쉬는 날(앞으로) 하나 */
const restDay = (s: State, id: string, from = addDays(D, 1)) => {
  const p = ix(s).person.get(id)!;
  for (let i = 0; i < 20; i++) if (!scheduledShift(s, p, addDays(from, i))) return addDays(from, i);
  throw new Error('no rest day');
};

describe('근태 평가 칸 바꾸기(관리자)', () => {
  it('근무일을 휴 · 개 · 경으로 바꾸고 다시 주로 되돌린다. 저장하면 근무자 화면도 같이 바뀐다', () => {
    const s = seedDemo();
    const [a] = women(s);
    const day = addDays(D, 1);
    expect(scheduledShift(s, a, day)).toBe('day');
    const cal = () => workerView(s, NOW, a.id)!.cal.find((x) => x.date === day)!;

    expect(edit(s, [{ personId: a.id, date: day, mark: '휴' }])).toMatchObject({ changed: 1 });
    expect(mark(s, a.id, day)).toBe('휴');
    expect(s.absences.find((x) => x.personId === a.id && x.date === day)).toMatchObject({ kind: 'rest', shift: 'day' });
    expect(cal()).toMatchObject({ status: 'leave', companyRest: true, mark: '휴', shift: null });
    expect(notices(s, a.id).map((n) => n.kind)).toEqual(['rest']); // 회사 사정 휴무는 근무자에게 알린다

    edit(s, [{ personId: a.id, date: day, mark: '개' }]);
    expect(mark(s, a.id, day)).toBe('개');
    expect(cal()).toMatchObject({ status: 'absent', companyRest: false, mark: '개' });

    edit(s, [{ personId: a.id, date: day, mark: '경' }]);
    expect(mark(s, a.id, day)).toBe('경');
    expect(s.leaves.filter((l) => l.personId === a.id && l.date === day)).toMatchObject([{ kind: '경조사', status: 'approved' }]);
    expect(evalView(s, NOW, { month: '2025-04' }).rows.find((r) => r.id === a.id)!.cells[+day.slice(8) - 1]).toBe('경');

    edit(s, [{ personId: a.id, date: day, mark: 'D' }]);
    expect(mark(s, a.id, day)).toBe('D');
    expect(s.absences.some((x) => x.personId === a.id && x.date === day)).toBe(false);
    expect(s.leaves.some((l) => l.personId === a.id && l.date === day)).toBe(false);
    expect(cal()).toMatchObject({ status: 'work', shift: 'day', mark: 'D' });
    // 같은 값으로는 바뀌지 않는다
    expect(edit(s, [{ personId: a.id, date: day, mark: 'D' }])).toMatchObject({ changed: 0 });
  });

  it('쉬는 날을 주 · 야로 바꾸면 대체 근무로 들어가고, 빈칸으로 되돌리면 빠진다', () => {
    const s = seedDemo();
    const [a] = women(s);
    const off = restDay(s, a.id);
    expect(mark(s, a.id, off)).toBe('');
    edit(s, [{ personId: a.id, date: off, mark: 'N' }]);
    expect(mark(s, a.id, off)).toBe('+N');
    expect(s.assignments.find((x) => x.personId === a.id && x.date === off)).toMatchObject({ shift: 'night', source: 'sub', factoryId: 'f1' });
    expect(workerView(s, NOW, a.id)!.cal.find((x) => x.date === off)).toMatchObject({ status: 'work', shift: 'night', sub: true });
    expect(notices(s, a.id).map((n) => n.kind)).toEqual(['work']);
    // 야 → 주(다른 교대로)
    edit(s, [{ personId: a.id, date: off, mark: 'D' }]);
    expect(mark(s, a.id, off)).toBe('+D');
    edit(s, [{ personId: a.id, date: off, mark: '' }]);
    expect(mark(s, a.id, off)).toBe('');
    expect(s.assignments.some((x) => x.personId === a.id && x.date === off)).toBe(false);
  });

  it('쉬는 날은 휴 · 경 · 개로, 근무일은 빈칸으로 바꿀 수 없다. 여러 칸은 한 번에 저장된다', () => {
    const s = seedDemo();
    const [a, b] = women(s);
    const off = restDay(s, a.id);
    expect(() => edit(s, [{ personId: a.id, date: off, mark: '휴' }])).toThrow('쉬는 날');
    expect(() => edit(s, [{ personId: a.id, date: addDays(D, 1), mark: '' }])).toThrow('근무일');
    expect(() => edit(s, [{ personId: a.id, date: D, mark: '병' }])).toThrow('골라');
    expect(() => edit(s, [])).toThrow('바꾼 칸');
    expect(edit(s, [{ personId: a.id, date: addDays(D, 1), mark: '개' }, { personId: b.id, date: addDays(D, 1), mark: '경' }, { personId: b.id, date: D, mark: 'D' }])).toMatchObject({ changed: 2 });
    // 지난 날도 고칠 수 있다(기록 정정)
    edit(s, [{ personId: b.id, date: addDays(D, -1), mark: '개' }]);
    expect(mark(s, b.id, addDays(D, -1))).toBe('개');
    // 지난 날을 회사 휴무로 고쳐도 근무자에게 알림은 가지 않는다
    edit(s, [{ personId: a.id, date: addDays(D, -1), mark: '휴' }]);
    expect(mark(s, a.id, addDays(D, -1))).toBe('휴');
    expect(notices(s, a.id).filter((n) => n.date === addDays(D, -1))).toEqual([]);
  });
});

describe('근태 평가를 다음 달 휴무 순번에 반영(스위치)', () => {
  it('끄면 원래 순서, 켜면 지난달에 개인 사정으로 빠진 사람은 뒤로, 대체 근무를 나온 사람은 앞으로 간다', () => {
    const s = seedDemo();
    const base = restRotation(s, 'f1', 'A', 'W', '2025-05-10').map((x) => x.person.id);
    const [first, second, third] = base;
    // 4월: first 는 개인 사정으로 하루 빠지고, third 는 쉬는 날에 대체 근무를 나왔다
    edit(s, [{ personId: first, date: addDays(D, -1), mark: '개' }]);
    edit(s, [{ personId: third, date: restDay(s, third, '2025-04-10'), mark: 'D' }]);
    expect(restRotation(s, 'f1', 'A', 'W', '2025-05-10').map((x) => x.person.id)).toEqual(base); // 꺼져 있으면 그대로

    adminAction(s, NOW, { type: 'evalRotation', on: true });
    expect(evalView(s, NOW, {}).evalRotation).toBe(true);
    const on = restRotation(s, 'f1', 'A', 'W', '2025-05-10');
    expect(on[0].person.id).toBe(third); // 대체 근무를 나온 사람이 먼저 쉰다
    expect(on[1].person.id).toBe(second);
    expect(on.at(-1)!.person.id).toBe(first); // 근태가 나쁜 사람은 나중에 쉰다
    expect(on.at(-1)!.score).toEqual({ personal: 1, subs: 0 });
    expect(on[0].score).toEqual({ personal: 0, subs: 1 });
    expect(on.map((x) => x.turn)).toEqual(on.map((_, i) => i)); // 달이 바뀌면 맨 앞부터
    // 4월 순번은 3월 근태로 매기므로 4월에 빠진 것은 아직 영향을 주지 않는다
    expect(restRotation(s, 'f1', 'A', 'W', D).map((x) => x.person.id)).toEqual(base);
    // 5월 안에서는 마지막으로 쉰 사람 다음으로 이어진다(4월에 쉰 것은 5월 차례에 넣지 않는다)
    const may = '2025-05-10';
    const p3 = ix(s).person.get(third)!;
    const workDay = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(may, i)).find((d) => scheduledShift(s, p3, d))!;
    adminAction(s, NOW, { type: 'giveRest', personId: third, date: workDay, shift: scheduledShift(s, p3, workDay) });
    const after = restRotation(s, 'f1', 'A', 'W', workDay);
    expect(after.find((x) => x.person.id === third)).toMatchObject({ last: true });
    expect(after.find((x) => x.turn === 0)!.person.id).toBe(second);

    adminAction(s, NOW, { type: 'evalRotation', on: false });
    expect(restRotation(s, 'f1', 'A', 'W', '2025-05-10').map((x) => x.person.id)).toEqual(base);
  });
});

describe('배치 확정과 근무자 알림', () => {
  it('자동 배치 전에는 확정할 수 없고, 확정하면 나오는 사람 모두에게 알린다', () => {
    // 반장이 인원수를 안 보낸 교대는 자동 배치를 해도 정해진 사람이 없어 확정할 수 없다
    const none = seedDemo();
    adminAction(none, NOW, { type: 'autoDept', ...slot });
    expect(() => adminAction(none, NOW, { type: 'deptConfirm', ...slot })).toThrow('인원수');
    expect(none.settings.notices ?? []).toEqual([]);

    const s = sent(seedDemo());
    expect(() => adminAction(s, NOW, { type: 'deptConfirm', ...slot })).toThrow('자동 배치');
    adminAction(s, NOW, { type: 'autoDept', ...slot });
    expect(deptView(s, NOW, slot)).toMatchObject({ confirmedAt: null, confirmedCount: 0 });
    adminAction(s, NOW, { type: 'deptConfirm', ...slot });
    const roster = dutyRoster(s, D, 'day');
    const got = (s.settings.notices ?? []).filter((n) => n.kind === 'confirm' && n.date === D && n.shift === 'day');
    expect(Object.keys(roster).length).toBeGreaterThan(10);
    expect(got.map((n) => n.personId).sort()).toEqual(Object.keys(roster).sort());
    expect(got.every((n) => n.factoryId === roster[n.personId])).toBe(true);
    expect(deptView(s, NOW, slot)).toMatchObject({ confirmedCount: Object.keys(roster).length });
    expect(deptView(s, NOW, slot).confirmedAt).toBeTruthy();
    // 근무자 화면: 「근무가 확정되었습니다」 알림에 나갈 부서가 붙는다
    const [a] = women(s);
    expect(workerView(s, NOW, a.id)!.notices).toMatchObject([{ kind: 'confirm', date: D, shift: 'day', factoryId: 'f1', factory: '1공장' }]);
    // 다시 눌러도 달라진 사람이 없으면 또 보내지 않는다
    const before = JSON.stringify(s.settings.notices);
    adminAction(s, NOW + 60000, { type: 'deptConfirm', ...slot });
    expect(JSON.stringify(s.settings.notices)).toBe(before);
  });

  it('확정한 뒤에도 고칠 수 있고, 달라진 사람에게만 다시 알린다', () => {
    const s = sent(seedDemo());
    adminAction(s, NOW, { type: 'autoDept', ...slot });
    adminAction(s, NOW, { type: 'deptConfirm', ...slot });
    const [a, b] = women(s);
    const others = () => JSON.stringify((s.settings.notices ?? []).filter((n) => n.personId !== a.id).map((n) => [n.personId, n.kind, n.at]));
    const untouched = others();
    let t = NOW + 60000;
    // 쉬게 하면 그 사람만 「쉬는 날로 바뀜」
    adminAction(s, t, { type: 'giveRest', personId: a.id, ...slot });
    expect(notices(s, a.id).map((n) => n.kind)).toEqual(['rest']);
    expect(s.settings.deptConfirm![`${D}|day`].placed[a.id]).toBeUndefined();
    expect(others()).toBe(untouched);
    // 다시 나오게 하면 그 사람에게 다시 「근무 확정」
    t += 60000;
    adminAction(s, t, { type: 'cancelAbsence', absenceId: s.absences.find((x) => x.personId === a.id && x.date === D)!.id });
    expect(notices(s, a.id)).toMatchObject([{ kind: 'confirm', factoryId: 'f1' }]);
    expect(others()).toBe(untouched);

    // 쉬는 날인 사람을 새로 넣으면 그 사람에게 「근무 확정」, 다시 빼면 「대체 근무 취소」
    const off = s.people.find((p) => p.active && p.factoryId === 'f1' && groupOfPerson(p) === 'W' && !scheduledShift(s, p, D))!;
    t += 60000;
    adminAction(s, t, { type: 'placeGroup', factoryId: 'f1', ...slot, group: 'W', personId: off.id });
    expect(notices(s, off.id)).toMatchObject([{ kind: 'confirm', factoryId: 'f1' }]);
    t += 60000;
    adminAction(s, t, { type: 'unassign', assignmentId: s.assignments.find((x) => x.personId === off.id && x.date === D)!.id });
    expect(notices(s, off.id).map((n) => n.kind)).toEqual(['cancel']);

    // 근무표에서 빠지게 된 사람(쉬는 것도, 스스로 빠진 것도 아님)에게는 「확정된 근무에서 빠짐」
    const other = (['B', 'C'] as const).find((c) => scheduledShift(s, { ...b, crew: c }, D) !== 'day')!;
    b.crew = other;
    touch(s);
    expect(syncConfirm(s, t + 60000)).toBe(1);
    expect(notices(s, b.id).map((n) => n.kind)).toEqual(['unset']);
    expect(syncConfirm(s, t + 120000)).toBe(0);
  });

  it('근태 평가에서 칸을 바꿔도 확정한 교대면 달라진 사람에게 알린다', () => {
    const s = sent(seedDemo());
    adminAction(s, NOW, { type: 'autoDept', ...slot });
    adminAction(s, NOW, { type: 'deptConfirm', ...slot });
    const [a] = women(s);
    edit(s, [{ personId: a.id, date: D, mark: '개' }], NOW + 60000);
    expect(s.settings.deptConfirm![`${D}|day`].placed[a.id]).toBeUndefined();
    expect(notices(s, a.id).map((n) => n.kind)).toEqual(['confirm']); // 개인 사정으로 뺀 것은 따로 알리지 않는다(앞의 알림 그대로)
    edit(s, [{ personId: a.id, date: D, mark: 'D' }], NOW + 120000);
    expect(notices(s, a.id)).toMatchObject([{ kind: 'confirm' }]);
    expect(notices(s, a.id)[0].at > new Date(NOW).toISOString()).toBe(true); // 다시 나오게 되어 새로 알렸다
  });
});

describe('근무자 화면', () => {
  it('이름 옆에 소속 회사 · 근무 부서 · 조가 나온다', () => {
    const s = seedDemo();
    const [a] = women(s);
    expect(workerView(s, NOW, a.id)!.me).toMatchObject({ name: a.name, company: a.affiliation, factoryId: 'f1', factory: '1공장', crew: 'A' });
    // 근무자가 보낸 「오늘 못 나와요」(report)는 화면에서 뺐지만, 이미 등록된 결근은 개인 사정으로 보인다
    workerAction(s, seoulMs(D, '06:00'), a.id, { type: 'report' });
    expect(workerView(s, NOW, a.id)!.today).toMatchObject({ status: 'absent', mark: '개' });
  });
});
