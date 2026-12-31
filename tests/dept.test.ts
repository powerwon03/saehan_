// 현장 피드백 반영: 부서 단위 배치(관리자), 휴무 부여, 부서 단위 요청, 남자는 품질검사 제외, 교대별 필요 인원,
// 어려운 라인 돌아가며 배정, 쉬는 날 「나올 수 있어요」, 조 바로 바꾸기, 근태 평가, 아웃소싱 주간 현황과 업체 확인, 실제 명단 양식
import { describe, expect, it } from 'vitest';
import { addDays, seoulMs } from '@/lib/dates';
import {
  canDo, groupMembers, groupNeed, groupOfPerson, groupOfPost, grpId, isAvail, isGrp, isOut, ix, needSet, needs, placeOfCode, planAssign, recentOn, recommend, restRotation, scheduledShift,
} from '@/lib/engine';
import { autoAssign, confirmBoard, placeGroup, reportAbsence, requestExpiry, requestGroup, tidyGroups, giveRest } from '@/lib/flows';
import { seedDemo as seedRaw, virtualize } from '@/lib/seed';
import type { State } from '@/lib/types';
import { adminAction, workerAction } from '@/server/actions';
import { alertsView, boardView, deptView, evalView, leavesView, needView, peopleView, restView, workerView } from '@/server/views';
import { leaderCan } from '@/server/roles';
import { deptShort, md } from '@/lib/labels';

// 2025-04-28(월): 1공장 A조 주간 · B조 야간 · C조 휴무
const D = '2025-04-28';
/** 관리자가 앞뒤 며칠의 「자동 배치」를 이미 누른 상태(지원 이동 없이 표시만) */
function seedDemo() {
  const s = seedRaw();
  const done: Record<string, string> = {};
  for (let i = -10; i <= 20; i++) for (const sh of ['day', 'night']) done[`${addDays(D, i)}|${sh}`] = 'test';
  s.settings.deptDone = done;
  return s;
}
const NOW = seoulMs(D, '07:00');
/** 반장이 그날 주간 · 야간 모든 부서 · 구분에 「그 조 인원 그대로」 보낸 상태로 만든다(반장이 보낸 곳만 배치되므로) */
function sendAll(s: State) {
  const o = { ...(s.settings.needOverrides ?? {}) };
  for (const f of s.factories) for (const shift of ['day', 'night'] as const) for (const g of ['M', 'W'] as const) {
    o[`${D}|${shift}|${grpId(f.id, g)}`] = groupMembers(s, f.id, D, shift, g).count;
  }
  s.settings.needOverrides = o;
  return s;
}
const seedSent = () => sendAll(seedRaw());
const MIN = 60000;
const slot = { factoryId: 'f1', date: D, shift: 'day' as const };
const W = grpId('f1', 'W');

/** 1공장 주간 품질검사를 n명 모자라게 만든다(그 교대의 필요 인원을 지금 인원 + n 으로 정한다) */
function short(s: State, n: number) {
  const have = groupMembers(s, 'f1', D, 'day', 'W').count;
  adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: have + n });
  return have;
}
const offOf = (s: State, n: number) => recommend(s, { ...slot, postId: W }).filter((c) => c.type === 'off').slice(0, n).map((c) => c.personId);

describe('부서별 배치 화면(관리자는 부서까지만 정한다)', () => {
  it('라인을 정하지 않아도 그 교대의 정규 근무자가 부서 · 구분별로 나온다', () => {
    const s = seedDemo();
    const v = deptView(s, NOW, { date: D, shift: 'day' });
    expect(v.depts.map((d) => d.factoryId)).toEqual(['f1', 'f2']);
    const f1 = v.depts[0];
    expect(f1.groups.map((g) => g.group)).toEqual(['M', 'W']); // 반장 · OP 는 변동이 없어 배치에서 뺀다
    for (const g of f1.groups) {
      // 반장이 보내기 전에는 필요 인원이 없다(정원 · 라인 합계는 티오일 뿐이다). 부족 · 여유도 따지지 않는다
      expect(g).toMatchObject({ set: false, need: 0, diff: 0 });
      // 반장이 아직 안 보낸 곳은 자동 배치를 눌렀어도 비어 있다(티오 인원을 넣지 않는다)
      expect(g.count).toBe(0);
      expect(g.people).toEqual([]);
    }
    expect(v.summary).toMatchObject({ need: 0, present: 0, short: 0, spare: 0, unset: 4, groups: 4 });
    // 수를 정하면 그 구분에만 사람이 들어간다. 품질검사는 A조 검사원
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: groupMembers(s, 'f1', D, 'day', 'W').count });
    const v1 = deptView(s, NOW, { date: D, shift: 'day' });
    const w = v1.depts[0].groups.find((g) => g.group === 'W')!;
    expect(w.count).toBe(groupMembers(s, 'f1', D, 'day', 'W').count);
    expect(w.people.every((p) => !p.line && !p.tag)).toBe(true); // 아직 라인도 대체도 없다
    expect(v1.depts[0].groups.find((g) => g.group === 'M')!.people).toEqual([]);
    expect(v1.depts[1].groups.every((g) => g.people.length === 0)).toBe(true);
    expect(w.people.every((p) => ix(s).person.get(p.personId)!.role === '검사원' && p.crew === 'A')).toBe(true);
    expect(v1.summary.present).toBe(w.count);
    // 수를 정한 곳만 필요 · 부족 · 여유를 센다
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: w.count + 2 });
    const v2 = deptView(s, NOW, { date: D, shift: 'day' });
    expect(v2.depts[0].groups.find((g) => g.group === 'W')).toMatchObject({ set: true, need: w.count + 2, diff: -2 });
    expect(v2.summary).toMatchObject({ need: w.count + 2, short: 2, spare: 0, unset: 3 });
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: '' });
    expect(s.assignments).toHaveLength(0); // 화면을 봤다고 배치가 생기지는 않는다
  });

  it('필요 인원을 그 교대에만 바꿀 수 있고, 지우면 라인 기준 합계로 돌아간다', () => {
    const s = seedDemo();
    const base = groupNeed(s, 'f1', D, 'day', 'W');
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: base + 3 });
    expect(groupNeed(s, 'f1', D, 'day', 'W')).toBe(base + 3);
    expect(groupNeed(s, 'f1', addDays(D, 1), 'day', 'W')).toBe(groupNeed(seedDemo(), 'f1', addDays(D, 1), 'day', 'W')); // 다른 날은 그대로
    const g = deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((x) => x.group === 'W')!;
    expect(g).toMatchObject({ need: base + 3, base, overridden: true });
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: null });
    expect(groupNeed(s, 'f1', D, 'day', 'W')).toBe(base);
  });

  it('부서 정원(티오)은 자리 수일 뿐이고, 배치 화면의 필요 인원은 그 교대에 정한 값만 쓴다', () => {
    const s = seedDemo();
    const base = groupNeed(s, 'f1', D, 'day', 'W');
    adminAction(s, NOW, { type: 'groupQuota', factoryId: 'f1', group: 'W', need: base + 4 });
    for (const date of [D, addDays(D, 1), addDays(D, 30)]) {
      expect(groupNeed(s, 'f1', date, 'day', 'W')).toBe(base + 4);
      expect(groupNeed(s, 'f1', date, 'night', 'W')).toBe(base + 4);
    }
    expect(groupNeed(s, 'f2', D, 'day', 'W')).toBe(groupNeed(seedDemo(), 'f2', D, 'day', 'W')); // 다른 부서는 그대로
    expect(groupNeed(s, 'f1', D, 'day', 'M')).toBe(groupNeed(seedDemo(), 'f1', D, 'day', 'M')); // 다른 구분도 그대로
    // 라인별 필요 인원(반장의 라인 배치)은 정원과 따로다
    expect(needs(s, 'f1', D, 'day').map((r) => r.need)).toEqual(needs(seedDemo(), 'f1', D, 'day').map((r) => r.need));
    let g = deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((x) => x.group === 'W')!;
    expect(g).toMatchObject({ set: false, need: 0, diff: 0, base: base + 4, quota: true, overridden: false });
    // 그 교대에만 바꾼 값이 정원보다 먼저다
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: 1 });
    g = deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((x) => x.group === 'W')!;
    expect(g).toMatchObject({ set: true, need: 1, base: base + 4, quota: true, overridden: true });
    expect(groupNeed(s, 'f1', addDays(D, 1), 'day', 'W')).toBe(base + 4);
    // 0명도 정원이다. 비우면 라인 합계로 돌아간다
    adminAction(s, NOW, { type: 'groupQuota', factoryId: 'f1', group: 'F', need: 0 });
    expect(groupNeed(s, 'f1', addDays(D, 1), 'day', 'F')).toBe(0);
    adminAction(s, NOW, { type: 'groupQuota', factoryId: 'f1', group: 'W', need: '' });
    expect(groupNeed(s, 'f1', addDays(D, 1), 'day', 'W')).toBe(groupNeed(seedDemo(), 'f1', addDays(D, 1), 'day', 'W'));
    expect(() => adminAction(s, NOW, { type: 'groupQuota', factoryId: 'nope', group: 'W', need: 3 })).toThrow();
  });

  it('결근: 부서에 여유가 있으면 기록만, 모자라면 그 부서 · 구분에 사람이 필요하다고 뜬다', () => {
    const s = seedDemo();
    const m = groupMembers(s, 'f1', D, 'day', 'W');
    const spare = m.count - groupNeed(s, 'f1', D, 'day', 'W');
    expect(spare).toBeGreaterThan(0);
    const [a, b] = m.standby;
    const ab1 = reportAbsence(s, { personId: a.id, date: D, shift: 'day', kind: 'absent', reportedBy: 'self' }, NOW)!;
    expect(ab1).toMatchObject({ status: 'not-needed', postId: null });
    expect(alertsView(s, NOW).openReports).toBe(0);
    short(s, 0); // 지금 인원이 딱 필요 인원
    const ab2 = reportAbsence(s, { personId: b.id, date: D, shift: 'day', kind: 'sick', reportedBy: 'self' }, NOW)!;
    expect(ab2).toMatchObject({ status: 'decided', postId: W });
    expect(alertsView(s, NOW).openReports).toBe(1);
    const g = deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((x) => x.group === 'W')!;
    expect(g.diff).toBe(-1);
    expect(g.absent.map((x) => x.name).sort()).toEqual([a.name, b.name].sort());
    expect(g.people.some((p) => p.personId === a.id || p.personId === b.id)).toBe(false);
  });

  it('쉬는 사람을 부서에 넣으면 대체 근무로 적히고 결근이 해결된다', () => {
    const s = seedDemo();
    short(s, 0);
    const victim = groupMembers(s, 'f1', D, 'day', 'W').standby[0];
    const ab = reportAbsence(s, { personId: victim.id, date: D, shift: 'day', kind: 'absent', reportedBy: 'self' }, NOW)!;
    const [sub] = offOf(s, 1);
    adminAction(s, NOW + 5 * MIN, { type: 'placeGroup', ...slot, group: 'W', personId: sub });
    const a = s.assignments.find((x) => x.personId === sub)!;
    expect(a).toMatchObject({ postId: W, source: 'sub', date: D, shift: 'day' });
    expect(ab).toMatchObject({ status: 'resolved', resolvedPersonId: sub });
    const g = deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((x) => x.group === 'W')!;
    expect(g.diff).toBe(0);
    expect(g.people.find((p) => p.personId === sub)).toMatchObject({ tag: 'sub', line: '' });
    // 라인 배치(반장)에서 자동 배치를 누르면 그 사람도 라인에 들어가고, 대체 근무라는 표시는 남는다
    expect(boardView(s, NOW, slot).deptOnly.map((p) => p.personId)).toEqual([sub]);
    autoAssign(s, 'f1', D, 'day', NOW);
    const lined = s.assignments.find((x) => x.personId === sub)!;
    expect(isGrp(lined.postId)).toBe(false);
    expect(lined.source).toBe('sub');
    expect(boardView(s, NOW, slot).deptOnly).toHaveLength(0);
  });

  it('같은 교대의 다른 부서 · 구분으로 보낼 수 있다(지원)', () => {
    const s = seedDemo();
    const w = groupMembers(s, 'f1', D, 'day', 'W').standby[0]; // 여자는 BOX&운반도 할 수 있다
    adminAction(s, NOW, { type: 'placeGroup', ...slot, group: 'M', personId: w.id });
    const v = deptView(s, NOW, { date: D, shift: 'day' }).depts[0];
    expect(v.groups.find((g) => g.group === 'M')!.people.find((p) => p.personId === w.id)).toMatchObject({ tag: 'support' });
    expect(v.groups.find((g) => g.group === 'W')!.people.some((p) => p.personId === w.id)).toBe(false);
    // 다른 공장으로도 보낼 수 있다
    const w2 = groupMembers(s, 'f1', D, 'day', 'W').standby[0];
    adminAction(s, NOW, { type: 'placeGroup', factoryId: 'f2', date: D, shift: 'day', group: 'W', personId: w2.id });
    const f2 = deptView(s, NOW, { date: D, shift: 'day' }).depts[1].groups.find((g) => g.group === 'W')!;
    expect(f2.people.find((p) => p.personId === w2.id)).toMatchObject({ tag: 'support' });
  });

  it('빠진 사람 없이 모자랄 때도 요청할 수 있고, 인원이 찰 때까지 여러 명이 수락할 수 있다', () => {
    const s = seedDemo();
    short(s, 2);
    const eve = seoulMs(D, '06:30'); // 주간 교대 1시간 반 전
    const [a, b, c] = offOf(s, 3);
    expect(adminAction(s, eve, { type: 'requestGroup', ...slot, group: 'W', personIds: [a, b, c] })).toEqual({ sent: 3 });
    const rec = s.absences.find((x) => x.kind === 'short')!;
    expect(rec).toMatchObject({ postId: W, personId: '', status: 'in-progress' });
    const req = (pid: string) => s.requests.find((r) => r.personId === pid)!;
    expect(workerAction(s, eve + MIN, a, { type: 'respond', requestId: req(a).id, accept: true })).toEqual({ result: 'accepted' });
    expect(rec.status).toBe('in-progress'); // 아직 1명 부족 — 계속 받는다
    expect(req(b).status).toBe('sent');
    expect(workerAction(s, eve + 2 * MIN, b, { type: 'respond', requestId: req(b).id, accept: true })).toEqual({ result: 'accepted' });
    expect(rec.status).toBe('resolved');
    expect(req(c).status).toBe('cancelled'); // 다 찼으므로 남은 요청은 취소
    expect(s.assignments.filter((x) => x.postId === W && x.source === 'sub').map((x) => x.personId).sort()).toEqual([a, b].sort());
    expect(groupMembers(s, 'f1', D, 'day', 'W').count).toBe(groupNeed(s, 'f1', D, 'day', 'W'));
    // 모자라지 않은 부서에는 요청을 걸 수 없다
    expect(() => adminAction(s, eve, { type: 'requestGroup', ...slot, group: 'W', personIds: [c] })).toThrow('모자라지 않습니다');
  });

  it('다른 방법으로 인원이 차면 걸어 둔 요청은 취소되고 「인원 부족」 기록은 지워진다', () => {
    const s = seedDemo();
    const have = short(s, 1);
    const [a] = offOf(s, 1);
    requestGroup(s, { ...slot, group: 'W' }, [a], seoulMs(D, '06:30'));
    expect(s.absences.filter((x) => x.kind === 'short')).toHaveLength(1);
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: have }); // 필요 인원을 다시 줄였다
    expect(s.absences.filter((x) => x.kind === 'short')).toHaveLength(0);
    expect(s.requests).toHaveLength(0);
    expect(s.messages.some((m) => m.personId === a && m.body === '요청이 취소되었습니다')).toBe(true);
    expect(tidyGroups(s, NOW)).toBe(false);
  });
});

describe('인원이 남는 날: 휴무 부여', () => {
  it('쉬게 한 사람은 그 교대에서 빠지고, 근무자 화면에 쉬는 날로 보이며, 출근율에서 빠진다', () => {
    const s = seedDemo();
    // 관리자가 필요 인원을 그 조 인원보다 2명 적게 고쳤다(자동 배치를 다시 누르기 전)
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: groupMembers(s, 'f1', D, 'day', 'W').count - 2 });
    const g0 = deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((x) => x.group === 'W')!;
    expect(g0.diff).toBe(2);
    // 이번 달에 많이 일한 사람부터 보여 줄 수 있게 근무일수가 함께 온다
    expect(g0.people.every((p) => typeof p.monthDays === 'number')).toBe(true);
    const p = g0.people[0];
    adminAction(s, NOW, { type: 'giveRest', personId: p.personId, ...slot });
    const ab = s.absences.find((x) => x.personId === p.personId)!;
    expect(ab).toMatchObject({ kind: 'rest', status: 'not-needed', reportedBy: 'support' });
    expect(s.messages.some((m) => m.personId === p.personId && m.body.includes('쉬는 날로 바뀌었습니다'))).toBe(true);
    const g1 = deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((x) => x.group === 'W')!;
    expect(g1.diff).toBe(g0.diff - 1);
    expect(g1.absent.find((x) => x.personId === p.personId)?.kind).toBe('rest');
    expect(workerView(s, NOW, p.personId)!.today.status).toBe('leave');
    const row = evalView(s, seoulMs(D, '21:00'), { month: '2025-04' }).rows.find((r) => r.id === p.personId)!;
    expect(row).toMatchObject({ rest: 1, absent: 0, rate: 100 });
    expect(() => giveRest(s, { personId: p.personId, ...slot }, NOW)).toThrow('이미');
  });
});

describe('휴무 순번: 같은 부서 · 조 · 구분 안에서 양식 순서(직무코드 번호 순)대로 쉰다', () => {
  it('직무코드가 있으면 번호 순서(1, 2 … 9, 10)로 세우고, 근태 평가 표도 같은 순서로 나온다', () => {
    const s = seedRaw();
    const list = restRotation(s, 'f1', 'A', 'W').map((x) => x.person);
    expect(list.length).toBeGreaterThan(10);
    // 이름 순서의 거꾸로 번호를 준다: 이름 순서 맨 끝 사람이 1번
    list.forEach((p, i) => { p.empNo = `PET1-AW${list.length - i}`; });
    const after = restRotation(s, 'f1', 'A', 'W');
    expect(after.map((x) => x.person.empNo)).toEqual(list.map((_, i) => `PET1-AW${i + 1}`)); // 10 이 2 앞에 오지 않는다
    expect(after[0]).toMatchObject({ person: { id: list.at(-1)!.id }, turn: 0, last: false });
    const ev = evalView(s, NOW, {}).rows.filter((r) => r.factory === '1공장' && r.crew === 'A' && r.group === 'W');
    expect(ev.map((r) => r.empNo)).toEqual(list.map((_, i) => `PET1-AW${i + 1}`));
    expect(ev.map((r) => [r.turn!.last, r.turn!.next])).toEqual(list.map((_, i) => [false, i === 0]));
    // 남자가 여자보다 먼저 나온다(AM … → AW …). 반장 · OP 는 근태 평가에 나오지 않는다
    const men = s.people.filter((p) => p.active && p.factoryId === 'f1' && p.crew === 'A' && groupOfPerson(p) === 'M').slice(0, 1);
    const lead = s.people.filter((p) => p.active && p.factoryId === 'f1' && p.crew === 'A' && groupOfPerson(p) === 'F').slice(0, 1);
    lead[0].empNo = 'PET1-AM1';
    men[0].empNo = 'PET1-AM4';
    const top = evalView(s, NOW, {}).rows.filter((r) => r.factory === '1공장' && r.crew === 'A' && /^PET1-A/.test(r.empNo)).slice(0, 2);
    expect(top.map((r) => [r.empNo, r.group])).toEqual([['PET1-AM4', 'M'], ['PET1-AW1', 'W']]);
    expect(evalView(s, NOW, {}).rows.some((r) => r.id === lead[0].id)).toBe(false);
    // 순번대로 1번이 쉬면 1번이 「지난번」, 바로 아래 2번이 「다음」
    adminAction(s, NOW, { type: 'sendNeed', factoryId: 'f1', date: D, shifts: { day: { W: list.length - 1 } } });
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    const ev2 = evalView(s, NOW, {}).rows.filter((r) => r.factory === '1공장' && r.crew === 'A' && r.group === 'W');
    expect(ev2.slice(0, 3).map((r) => [r.empNo, r.turn!.last, r.turn!.next])).toEqual([['PET1-AW1', true, false], ['PET1-AW2', false, true], ['PET1-AW3', false, false]]);
  });


  it('지난번에 누구까지 쉬었는지와 다음 차례가 표시되고, 끝까지 가면 처음으로 돌아온다', () => {
    const s = seedRaw();
    const names = restRotation(s, 'f1', 'A', 'W').map((x) => x.person.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'ko'))); // 이름 순서
    const unit = () => restView(s, NOW).units.find((u) => u.factoryId === 'f1' && u.crew === 'A' && u.group === 'W')!;
    // 아직 아무도 안 쉬었으면 첫 사람이 다음 차례다
    expect(unit().people.map((p) => [p.last, p.next])).toEqual(names.map((_, i) => [false, i === 0]));
    // 반장이 2명 적게 보내면 자동 배치가 순번대로 첫 두 사람을 쉬게 한다 → 둘째가 「지난번」, 셋째가 「다음」
    adminAction(s, NOW, { type: 'sendNeed', factoryId: 'f1', date: D, shifts: { day: { W: names.length - 2 } } });
    expect(adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' })).toMatchObject({ rested: 2, short: 0 });
    const g = () => deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((x) => x.group === 'W')!;
    const order = () => g().people.filter((p) => !p.tag).sort((a, b) => a.turn - b.turn).map((p) => p.name);
    // 반장이 보낸 수만큼만 배치된다
    expect(g()).toMatchObject({ count: names.length - 2, need: names.length - 2, diff: 0 });
    const id = (name: string) => restRotation(s, 'f1', 'A', 'W').find((x) => x.person.name === name)!.person.id;
    expect(s.absences.filter((x) => x.kind === 'rest').map((x) => x.personId).sort()).toEqual([id(names[0]), id(names[1])].sort());
    // 뽑히지 않아 쉬는 사람(티오 중 남는 사람)은 배치 화면에 보이지 않는다. 엑셀 양식의 「기타 내용」에 적을 이름으로는 온다
    expect(g().absent).toEqual([]);
    expect(deptView(s, NOW, { date: D, shift: 'day' }).depts[0].rested).toEqual([names[0], names[1]]);
    expect(deptView(s, NOW, { date: D, shift: 'day' }).depts[1].rested).toEqual([]);
    expect(g().people.some((p) => p.name === names[0] || p.name === names[1])).toBe(false);
    expect(s.messages.filter((m) => m.body.includes('쉬는 날로 바뀌었습니다')).map((m) => m.personId).sort()).toEqual([id(names[0]), id(names[1])].sort());
    const u = unit().people;
    expect(u[1]).toMatchObject({ name: names[1], last: true, next: false, lastRest: D, rests: 1 });
    expect(u[0]).toMatchObject({ last: false, lastRest: D });
    expect(u[2]).toMatchObject({ name: names[2], next: true, lastRest: null });
    expect(u.filter((p) => p.last).length).toBe(1);
    expect(order()[0]).toBe(names[2]);
    // 근태 평가 표에서 한눈에 보인다: 같은 조 · 구분끼리 순번 순서로 붙어 있고(직무코드가 없으면 이름 순서), 지난번 · 다음이 함께 온다
    const ev = evalView(s, NOW, {}).rows.filter((r) => r.factory === '1공장' && r.crew === 'A' && r.group === 'W');
    expect(ev.map((r) => r.name)).toEqual(names);
    expect(ev.map((r) => r.turn!.no)).toEqual(names.map((_, i) => i + 1));
    expect(ev[1].turn).toMatchObject({ last: true, next: false, lastRest: D, owed: 1 });
    expect(ev[2].turn).toMatchObject({ last: false, next: true, lastRest: null, owed: 0 });
    // 반장 · OP 는 근태 평가에 나오지 않는다
    expect(s.people.some((p) => p.active && groupOfPerson(p) === 'F')).toBe(true);
    expect(evalView(s, NOW, {}).rows.every((r) => r.group !== 'F' && r.turn !== null)).toBe(true);
    // 다른 조 · 다른 구분의 순번은 그대로다
    expect(restView(s, NOW).units.find((x) => x.factoryId === 'f1' && x.crew === 'B' && x.group === 'W')!.people.every((p) => !p.last)).toBe(true);
    // 마지막 사람까지 쉬었으면 처음으로 돌아온다
    const lastName = names[names.length - 1];
    adminAction(s, NOW + 120000, { type: 'giveRest', personId: id(lastName), ...slot });
    expect(unit().people.at(-1)).toMatchObject({ last: true });
    expect(unit().people[0]).toMatchObject({ next: true });
    // 휴무를 취소하면 순번도 되돌아간다
    const ab = s.absences.find((a) => a.personId === id(lastName) && a.kind === 'rest')!;
    adminAction(s, NOW + 180000, { type: 'cancelAbsence', absenceId: ab.id });
    expect(unit().people[1]).toMatchObject({ last: true });
    // 회사 사정으로 쉰 사람은 「대체 먼저」로 표시된다(오늘 쉰 것까지 센다)
    expect(unit().people.slice(0, 3).map((p) => p.owed)).toEqual([1, 1, 0]);
    // 다시 자동 배치해도 같은 사람이 쉬고(겹쳐 쌓이지 않는다), 알림도 다시 가지 않는다
    const msgs = s.messages.length;
    expect(adminAction(s, NOW + 240000, { type: 'autoDept', date: D, shift: 'day' })).toMatchObject({ rested: 2 });
    expect(s.absences.filter((x) => x.kind === 'rest').map((x) => x.personId).sort()).toEqual([id(names[0]), id(names[1])].sort());
    expect(s.messages.length).toBe(msgs);
    // 반장이 수를 1명 늘려 다시 보내면 한 사람은 다시 나온다(순번이 앞선 첫 사람만 쉰다)
    adminAction(s, NOW + 300000, { type: 'sendNeed', factoryId: 'f1', date: D, shifts: { day: { W: names.length - 1 } } });
    expect(s.absences.filter((x) => x.kind === 'rest').map((x) => x.personId)).toEqual([id(names[0])]);
    expect(g()).toMatchObject({ count: names.length - 1, diff: 0 });
    expect(s.messages.some((m) => m.personId === id(names[1]) && m.body.includes('다시 나오는 날로 바뀌었습니다'))).toBe(true);
    expect(unit().people[0]).toMatchObject({ last: true });
    expect(unit().people[1]).toMatchObject({ next: true });
    // 수를 조 인원만큼 보내면 아무도 쉬지 않는다
    adminAction(s, NOW + 360000, { type: 'sendNeed', factoryId: 'f1', date: D, shifts: { day: { W: names.length } } });
    expect(s.absences.filter((x) => x.kind === 'rest')).toHaveLength(0);
    expect(g()).toMatchObject({ count: names.length, diff: 0 });
  });
});

describe('근로자 관리: 목록에서 근무부서 · 근무조 · 직무코드를 바로 고친다', () => {
  it('준 것만 바뀌고, 같은 직무코드는 받지 않으며, 부서를 옮기면 그 부서의 그 조로 나온다', () => {
    const s = seedRaw();
    const p = groupMembers(s, 'f1', D, 'day', 'W').standby[0];
    const other = s.people.find((x) => x.id !== p.id)!;
    const was = { ...p };
    adminAction(s, NOW, { type: 'personPlace', id: p.id, empNo: 'PET1-AW9' });
    expect(ix(s).person.get(p.id)).toMatchObject({ empNo: 'PET1-AW9', crew: was.crew, factoryId: 'f1', name: was.name });
    expect(() => adminAction(s, NOW, { type: 'personPlace', id: p.id, empNo: other.empNo })).toThrow('이미 있는 직무코드');
    expect(() => adminAction(s, NOW, { type: 'personPlace', id: p.id, empNo: ' ' })).toThrow('직무코드를 입력');
    expect(() => adminAction(s, NOW, { type: 'personPlace', id: p.id, factoryId: 'nope' })).toThrow('부서를 확인');
    expect(() => adminAction(s, NOW, { type: 'personPlace', id: p.id, crew: 'Z' })).toThrow('조를 확인');
    // 부서를 옮기면 1공장 명단에서 빠진다
    adminAction(s, NOW, { type: 'personPlace', id: p.id, factoryId: 'f2' });
    expect(ix(s).person.get(p.id)).toMatchObject({ factoryId: 'f2', empNo: 'PET1-AW9' });
    expect(groupMembers(s, 'f1', D, 'day', 'W').standby.some((x) => x.id === p.id)).toBe(false);
    // 조를 그 교대에 나오는 2공장 조로 바꾸면 2공장에 나온다
    const crew2 = groupMembers(s, 'f2', D, 'day', 'W').standby[0].crew;
    adminAction(s, NOW, { type: 'personPlace', id: p.id, crew: crew2 });
    expect(groupMembers(s, 'f2', D, 'day', 'W').standby.some((x) => x.id === p.id)).toBe(true);
    expect(leaderCan({ type: 'personPlace', id: p.id, crew: 'A' })).toBe(false);
  });

  it('직무코드를 고치면 코드가 말하는 근무부서 · 근무조 · 남녀도 따라 바뀐다(PET1-AW3 = PET1 · A조 · 여자)', () => {
    const s = seedRaw();
    // 부서마다 코드 앞머리를 쓰는 사람이 있다: 1공장 = PET1, 2공장 = PET2
    const women = (f: string, crew: string) => s.people.filter((x) => x.factoryId === f && x.crew === crew && groupOfPerson(x) === 'W');
    const men = (f: string, crew: string) => s.people.filter((x) => x.factoryId === f && x.crew === crew && groupOfPerson(x) === 'M');
    let n = 1;
    for (const f of ['f1', 'f2']) for (const crew of ['A', 'B', 'C']) {
      for (const x of women(f, crew).slice(0, 3)) x.empNo = `PET${f === 'f1' ? 1 : 2}-${crew}W${n++}`;
      for (const x of men(f, crew).slice(0, 1)) x.empNo = `PET${f === 'f1' ? 1 : 2}-${crew}M${n++}`;
    }
    expect(placeOfCode(s, 'PET2-BW99')).toEqual({ factoryId: 'f2', crew: 'B', gender: 'F' });
    expect(placeOfCode(s, 'pet1-cm7')).toEqual({ factoryId: 'f1', crew: 'C', gender: 'M' });
    expect(placeOfCode(s, 'XYZ-AW1')).toEqual({ factoryId: null, crew: 'A', gender: 'F' }); // 모르는 부서
    expect(placeOfCode(s, '240001')).toBeNull(); // 모양이 다르면 아무것도 정하지 않는다
    // 1공장 A조 여자 → 코드를 2공장 B조 여자로
    const p = women('f1', 'A')[0];
    adminAction(s, NOW, { type: 'personPlace', id: p.id, empNo: 'PET2-BW99' });
    expect(ix(s).person.get(p.id)).toMatchObject({ empNo: 'PET2-BW99', factoryId: 'f2', crew: 'B', gender: 'F', role: '검사원' });
    // 남자 코드로 바꾸면 남자 · BOX&운반 쪽이 된다. 조도 따라 바뀐다
    adminAction(s, NOW, { type: 'personPlace', id: p.id, empNo: 'PET1-CM98' });
    expect(ix(s).person.get(p.id)).toMatchObject({ factoryId: 'f1', crew: 'C', gender: 'M', role: '운반' });
    expect(groupOfPerson(ix(s).person.get(p.id)!)).toBe('M');
    // 다시 여자 코드로
    adminAction(s, NOW, { type: 'personPlace', id: p.id, empNo: 'PET1-AW97' });
    expect(ix(s).person.get(p.id)).toMatchObject({ factoryId: 'f1', crew: 'A', gender: 'F', role: '검사원' });
    // 모르는 부서 앞머리면 부서는 그대로 두고 조 · 남녀만 맞춘다
    adminAction(s, NOW, { type: 'personPlace', id: p.id, empNo: 'XYZ-BW1' });
    expect(ix(s).person.get(p.id)).toMatchObject({ factoryId: 'f1', crew: 'B', gender: 'F' });
    // 모양이 다른 코드는 코드만 바뀐다
    adminAction(s, NOW, { type: 'personPlace', id: p.id, empNo: '999001' });
    expect(ix(s).person.get(p.id)).toMatchObject({ empNo: '999001', factoryId: 'f1', crew: 'B' });
    // 고를 수 있는 직무코드: 아직 아무도 쓰지 않는 번호(빈 번호 + 다음 번호)만, 부서 · 조 · 남녀가 함께 온다
    const codes = peopleView(s, [], NOW).codes;
    const taken = new Set(s.people.map((x) => x.empNo.toLowerCase()));
    expect(codes.length).toBeGreaterThan(0);
    expect(codes.every((c) => !taken.has(c.code.toLowerCase()))).toBe(true);
    expect(codes.find((c) => c.code.startsWith('PET2-BW'))).toMatchObject({ factoryId: 'f2', crew: 'B', gender: 'F' });
    expect(codes.find((c) => c.code.startsWith('PET1-CM'))).toMatchObject({ factoryId: 'f1', crew: 'C', gender: 'M' });
    // 고른 코드로 바꾸면 그 코드는 목록에서 빠진다
    const pick = codes.find((c) => c.factoryId === 'f2' && c.crew === 'C' && c.gender === 'F')!;
    adminAction(s, NOW, { type: 'personPlace', id: p.id, empNo: pick.code });
    expect(ix(s).person.get(p.id)).toMatchObject({ empNo: pick.code, factoryId: 'f2', crew: 'C', gender: 'F', role: '검사원' });
    expect(peopleView(s, [], NOW).codes.some((c) => c.code === pick.code)).toBe(false);
    // 직무코드 모양을 쓰지 않는 회사는 고르는 목록이 없다(직접 적는다)
    expect(peopleView(seedRaw(), [], NOW).codes).toEqual([]);
    // 반장 · OP 처럼 남자 역할인 사람은 남자 코드로 바꿔도 역할이 그대로다
    const op = s.people.find((x) => x.role === 'OP' && x.factoryId === 'f1')!;
    adminAction(s, NOW, { type: 'personPlace', id: op.id, empNo: 'PET2-AM96' });
    expect(ix(s).person.get(op.id)).toMatchObject({ factoryId: 'f2', crew: 'A', gender: 'M', role: 'OP' });
  });
});

describe('규칙', () => {
  it('남자는 품질검사(라인)에 서지 않고, 여자는 BOX&운반도 할 수 있다', () => {
    const s = seedDemo();
    const line = s.posts.find((p) => p.id === 'f1-L3')!;
    const carry = s.posts.find((p) => p.id === 'f1-MV')!;
    const man = s.people.find((p) => p.factoryId === 'f1' && p.crew === 'A' && p.role === '운반')!;
    const woman = s.people.find((p) => p.factoryId === 'f1' && p.crew === 'A' && p.role === '검사원')!;
    expect([canDo(man, line), canDo(man, carry), canDo(woman, line), canDo(woman, carry)]).toEqual([false, true, true, true]);
    // 검사원으로 등록돼 있어도 남자면 라인에 자동 배치하지 않는다
    const odd = s.people.filter((p) => p.factoryId === 'f1' && p.crew === 'A' && p.role === '검사원')[3];
    odd.gender = 'M';
    const plan = planAssign(s, 'f1', D, 'day', NOW);
    expect(plan.add.some((a) => a.personId === odd.id && ix(s).post.get(a.postId)!.kind === 'line')).toBe(false);
    // 쉬는 남자는 품질검사 추천에 나오지 않는다
    const offMan = s.people.find((p) => p.factoryId === 'f1' && p.crew === 'C' && p.role === '운반')!;
    expect(recommend(s, { ...slot, postId: W }).some((c) => c.personId === offMan.id)).toBe(false);
    expect(recommend(s, { ...slot, postId: grpId('f1', 'M') }).some((c) => c.personId === offMan.id)).toBe(true);
  });

  it('라인 필요 인원은 그 교대에만 바꿀 수 있다(같은 제품이어도 현장 상황에 따라 다르다)', () => {
    const s = seedDemo();
    const before = needs(s, 'f1', D, 'day').find((r) => r.post.id === 'f1-L4')!.need;
    adminAction(s, NOW, { type: 'needSet', ...slot, postId: 'f1-L4', need: before + 1 });
    expect(needs(s, 'f1', D, 'day').find((r) => r.post.id === 'f1-L4')!.need).toBe(before + 1);
    expect(needs(s, 'f1', D, 'night').find((r) => r.post.id === 'f1-L4')!.need).toBe(needs(seedDemo(), 'f1', D, 'night').find((r) => r.post.id === 'f1-L4')!.need);
    expect(needs(s, 'f1', addDays(D, 12), 'day').find((r) => r.post.id === 'f1-L4')!.need).toBe(before);
    expect(s.standards.some((x) => x.postId === 'f1-L4' && x.need === before + 1)).toBe(false); // 기준은 그대로
    // 부서 필요 인원(라인 합계)에도 반영된다
    expect(groupNeed(s, 'f1', D, 'day', 'W')).toBe(groupNeed(seedDemo(), 'f1', D, 'day', 'W') + 1);
  });

  it('어려운 라인은 최근에 선 사람을 뒤로 돌려 같은 사람이 계속 서지 않게 한다', () => {
    const make = (hard: boolean) => {
      const s = seedDemo();
      const crew = s.people.filter((p) => p.factoryId === 'f1' && p.crew === 'A' && p.role === '검사원');
      const [a, b] = crew;
      // L-1 은 a 와 b 만 익숙하고(30번), 다른 라인 경험은 그대로 둔다
      for (const p of crew) { p.experience = { ...p.experience, 'f1-L1': p === a || p === b ? 30 : 0 }; p.productExperience = {}; p.lastPostId = null; }
      // a 는 지난 며칠 동안 L-1 에 섰다
      for (const d of [-1, -2, -3]) {
        s.assignments.push({ id: `old${d}`, date: addDays(D, d), shift: 'day', factoryId: 'f1', postId: 'f1-L1', personId: a.id, source: 'auto', locked: false, reason: '', flags: [], counted: true, createdAt: '' });
      }
      adminAction(s, NOW, { type: 'needSet', ...slot, postId: 'f1-L1', need: 1 });
      if (hard) adminAction(s, NOW, { type: 'hardPost', postId: 'f1-L1', on: true });
      const plan = planAssign(s, 'f1', D, 'day', NOW);
      return { s, a, b, who: plan.add.find((x) => x.postId === 'f1-L1')!.personId };
    };
    const normal = make(false);
    expect(recentOn(normal.s, normal.a, 'f1-L1', D)).toBe(3);
    expect(normal.who).toBe(normal.a.id); // 보통 라인이면 조건이 같을 때 그대로
    const hard = make(true);
    expect(hard.who).toBe(hard.b.id); // 어려운 라인이면 최근에 서지 않은 사람
    expect(boardView(hard.s, NOW, slot).hardPosts).toEqual(['f1-L1']);
  });

  it('당일 요청은 20분, 미리 보낸 요청은 하루(늦어도 교대 3시간 전)까지 기다린다', () => {
    const s = seedDemo();
    const start = seoulMs(D, '20:00');
    expect(requestExpiry(s, D, 'night', seoulMs(D, '18:00')) - seoulMs(D, '18:00')).toBe(20 * MIN);
    expect(requestExpiry(s, D, 'night', seoulMs(D, '07:00'))).toBe(start - 3 * 3600000); // 아침에 보낸 야간 요청은 17시까지
    const wed = seoulMs(addDays(D, -3), '10:00'); // 사흘 전에 보낸 요청은 하루 동안
    expect(requestExpiry(s, D, 'night', wed) - wed).toBe(24 * 3600000);
  });
});

describe('근로자에게 가는 일정 변동 알림(화면 안 알림)', () => {
  const notices = (s: State, id: string) => workerView(s, NOW, id)!.notices;
  const dept = (s: State) => deptView(s, NOW, { date: D, shift: 'day' });

  it('회사 사정으로 쉬게 되면 휴무 공지가 가고, 확인하면 없어지며 관리자에게 확인 여부가 보인다', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    const p = dept(s).depts[0].groups.find((g) => g.group === 'W')!.people[0];
    adminAction(s, NOW, { type: 'giveRest', personId: p.personId, date: D, shift: 'day' });
    expect(notices(s, p.personId).map((n) => [n.kind, n.date, n.shift])).toEqual([['rest', D, 'day']]);
    expect(dept(s).restNotices).toEqual([expect.objectContaining({ personId: p.personId, seen: false })]);
    // 달력에는 회사 휴무로 나온다
    expect(workerView(s, NOW, p.personId)!.cal[0]).toMatchObject({ status: 'leave', companyRest: true, canLeave: false, canAvail: false });
    // 다른 사람의 알림은 확인할 수 없다
    const other = s.people.find((x) => x.id !== p.personId)!;
    workerAction(s, NOW, other.id, { type: 'noticeSeen', id: notices(s, p.personId)[0].id });
    expect(notices(s, p.personId)).toHaveLength(1);
    workerAction(s, NOW, p.personId, { type: 'noticeSeen', id: notices(s, p.personId)[0].id });
    expect(notices(s, p.personId)).toEqual([]);
    expect(dept(s).restNotices[0].seen).toBe(true);
    // 휴무를 취소하면 「다시 나오는 날」 알림이 간다
    adminAction(s, NOW, { type: 'cancelAbsence', absenceId: s.absences.find((a) => a.personId === p.personId && a.date === D)!.id });
    expect(notices(s, p.personId).map((n) => n.kind)).toEqual(['back']);
    expect(dept(s).restNotices).toEqual([]);
  });

  it('아직 안 본 휴무 공지는 휴무가 취소되면 함께 없어진다(볼 것이 없다)', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    const p = dept(s).depts[0].groups.find((g) => g.group === 'W')!.people[0];
    adminAction(s, NOW, { type: 'giveRest', personId: p.personId, date: D, shift: 'day' });
    adminAction(s, NOW, { type: 'cancelAbsence', absenceId: s.absences.find((a) => a.personId === p.personId && a.date === D)!.id });
    expect(notices(s, p.personId)).toEqual([]);
  });

  it('쉬는 사람을 관리자가 바로 넣으면 「근무하게 되었습니다」, 빼면 「취소」 알림이 간다. 요청을 수락한 사람에게는 가지 않는다', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: dept(s).depts[0].groups.find((g) => g.group === 'W')!.count + 2 });
    const [a, b] = offOf(s, 2);
    // a: 바로 배치
    adminAction(s, NOW, { type: 'placeGroup', ...slot, group: 'W', personId: a });
    expect(notices(s, a).map((n) => n.kind)).toEqual(['work']);
    workerAction(s, NOW, a, { type: 'noticeSeen', id: notices(s, a)[0].id });
    const asg = s.assignments.find((x) => x.personId === a && x.date === D)!;
    adminAction(s, NOW, { type: 'unassign', assignmentId: asg.id });
    expect(notices(s, a).map((n) => n.kind)).toEqual(['cancel']);
    // b: 요청을 받고 스스로 수락 → 알림 없음
    adminAction(s, NOW, { type: 'requestGroup', ...slot, group: 'W', personIds: [b] });
    workerAction(s, NOW + MIN, b, { type: 'respond', requestId: s.requests.find((r) => r.personId === b)!.id, accept: true });
    expect(notices(s, b)).toEqual([]);
  });

  it('자동 배치로 쉬게 된 사람에게도 휴무 공지가 간다', () => {
    const s = seedRaw();
    adminAction(s, NOW, { type: 'sendNeed', factoryId: 'f1', date: D, shifts: { day: { W: 3 } } });
    adminAction(s, NOW, { type: 'sendNeed', factoryId: 'f2', date: D, shifts: { day: { W: 99, M: 99 } } });
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    const rested = s.absences.filter((x) => x.date === D && x.kind === 'rest');
    if (rested.length) {
      expect(notices(s, rested[0].personId).map((n) => n.kind)).toEqual(['rest']);
      expect(dept(s).restNotices.length).toBe(rested.length);
    }
    expect((s.settings.notices ?? []).filter((n) => n.kind === 'rest').length).toBe(rested.length);
  });
});

describe('한 달 근무표에서 근무일을 눌러 휴무를 신청한다', () => {
  it('내일부터 한 달 안의 근무일만 신청할 수 있고, 신청하면 달력에 승인 대기로 나온다', () => {
    const s = seedDemo();
    const p = s.people.find((x) => x.factoryId === 'f1' && x.crew === 'A' && x.active)!;
    const cal = () => workerView(s, NOW, p.id)!.cal;
    expect(cal()[0]).toMatchObject({ date: D, status: 'work', canLeave: false }); // 오늘은 「오늘 못 나와요」로 알린다
    const far = cal().filter((x) => x.canLeave).at(-1)!;
    expect(far.date > addDays(D, 14)).toBe(true); // 14일 뒤의 근무일도 된다
    workerAction(s, NOW, p.id, { type: 'leave', date: far.date, kind: '병원' });
    expect(cal().find((x) => x.date === far.date)).toMatchObject({ leaveStatus: 'pending', canLeave: false, status: 'work' });
    expect(() => workerAction(s, NOW, p.id, { type: 'leave', date: addDays(D, 31), kind: '병원' })).toThrow('한 달');
    expect(() => workerAction(s, NOW, p.id, { type: 'leave', date: D, kind: '병원' })).toThrow('한 달');
  });
});

describe('대체 근무 신청(쉬는 날에 주간 · 야간 나올 수 있다고 알린다)', () => {
  it('주간 · 야간을 따로 신청하고, 신청한 교대의 사람 찾기에서만 맨 앞에 나온다', () => {
    const s = seedDemo();
    short(s, 1);
    const list = recommend(s, { ...slot, postId: W }).filter((c) => c.type === 'off');
    const last = list[list.length - 1].personId;
    // 야간만 신청: 주간 사람 찾기에서는 앞에 오지 않는다
    workerAction(s, NOW, last, { type: 'avail', date: D, shift: 'night', on: true });
    expect([isAvail(s, last, D, 'day'), isAvail(s, last, D, 'night'), isAvail(s, last, D)]).toEqual([false, true, true]);
    expect(recommend(s, { ...slot, postId: W }).find((c) => c.personId === last)!.avail).toBe(false);
    // 주간도 신청하면 주간 사람 찾기 맨 앞에 나온다
    workerAction(s, NOW, last, { type: 'avail', date: D, shift: 'day', on: true });
    expect(recommend(s, { ...slot, postId: W })[0]).toMatchObject({ personId: last, avail: true });
    // 근무자 화면: 1주 근무표에 교대별로 표시되고, 신청 창에는 앞으로 한 달의 쉬는 날만 나온다
    const v = workerView(s, NOW, last)!;
    expect(v.week).toHaveLength(7);
    expect(v.week[0]).toMatchObject({ date: D, avail: true, availDay: true, availNight: true });
    // 신청 창 달력: 오늘부터 한 달, 근무일과 쉬는 날이 모두 나오고 쉬는 날만 누를 수 있다
    expect(v.cal).toHaveLength(31);
    expect([v.cal[0].date, v.cal[30].date]).toEqual([D, addDays(D, 30)]);
    expect(v.cal[0]).toMatchObject({ status: 'off', canAvail: true, availDay: true, availNight: true });
    const me = s.people.find((p) => p.id === last)!;
    expect(v.cal.every((x) => x.canAvail === !scheduledShift(s, me, x.date))).toBe(true);
    expect(v.cal.some((x) => x.status === 'work' && x.shift === 'day') && v.cal.some((x) => x.status === 'work' && x.shift === 'night')).toBe(true);
    // 관리자 배치 화면: 그 교대에 신청한 사람으로 보인다
    expect(deptView(s, NOW, { date: D, shift: 'day' }).availPeople.map((p) => p.personId)).toEqual([last]);
    // 다시 누르면 그 교대만 취소된다
    workerAction(s, NOW, last, { type: 'avail', date: D, shift: 'day', on: false });
    expect([isAvail(s, last, D, 'day'), isAvail(s, last, D, 'night')]).toEqual([false, true]);
    expect(deptView(s, NOW, { date: D, shift: 'day' }).availPeople).toEqual([]);
    expect(deptView(s, NOW, { date: D, shift: 'night' }).availPeople.map((p) => p.personId)).toEqual([last]);
    // 지난 날짜는 고칠 수 없고, 한 달이 넘는 날짜는 받지 않는다
    expect(() => workerAction(s, NOW, last, { type: 'avail', date: addDays(D, -1), shift: 'day', on: false })).toThrow('지난 날짜');
    expect(() => workerAction(s, NOW, last, { type: 'avail', date: addDays(D, 31), shift: 'day', on: true })).toThrow('한 달');
  });

  it('예전에 교대 구분 없이 남긴 표시는 주간 · 야간 모두 신청한 것으로 보고, 한 교대만 끌 수 있다', () => {
    const s = seedDemo();
    const [z] = offOf(s, 1);
    s.settings.avail = { [D]: [z] };
    expect([isAvail(s, z, D, 'day'), isAvail(s, z, D, 'night')]).toEqual([true, true]);
    workerAction(s, NOW, z, { type: 'avail', date: D, shift: 'night', on: false });
    expect([isAvail(s, z, D, 'day'), isAvail(s, z, D, 'night')]).toEqual([true, false]);
    expect(s.settings.avail).toEqual({ [`${D}|day`]: [z] });
  });

  it('근무자가 눌러 두면 추천 맨 앞에 나오고, 근무일에는 누를 수 없다', () => {
    const s = seedDemo();
    short(s, 1);
    const list = recommend(s, { ...slot, postId: W }).filter((c) => c.type === 'off');
    const last = list[list.length - 1];
    workerAction(s, NOW, last.personId, { type: 'avail', date: D, on: true });
    expect(isAvail(s, last.personId, D)).toBe(true);
    const after = recommend(s, { ...slot, postId: W });
    expect(after[0]).toMatchObject({ personId: last.personId, avail: true });
    expect(after[0].reasons).toContain('avail');
    expect(workerView(s, NOW, last.personId)!.week[0]).toMatchObject({ date: D, status: 'off', avail: true, canAvail: true });
    workerAction(s, NOW, last.personId, { type: 'avail', date: D, on: false });
    expect(isAvail(s, last.personId, D)).toBe(false);
    const working = s.people.find((p) => p.factoryId === 'f1' && p.crew === 'A')!;
    expect(() => workerAction(s, NOW, working.id, { type: 'avail', date: D, on: true })).toThrow('근무일');
  });
});

describe('근무자 화면: 반장의 확정이 없어도 나온 날을 센다', () => {
  it('이번 달 근무 기록은 조 편성대로 나온 날이고, 결근한 날은 빠진다', () => {
    const s = seedDemo();
    const p = s.people.find((x) => x.factoryId === 'f1' && x.crew === 'A' && x.role === '검사원')!;
    const days = (st: State) => workerView(st, NOW, p.id)!.months[0];
    const before = days(s);
    expect(s.boards.every((b) => b.status !== 'confirmed')).toBe(true);
    expect(before.days).toBeGreaterThan(0);
    expect(before.days).toBe(before.day + before.night);
    reportAbsence(s, { personId: p.id, date: D, shift: 'day', kind: 'absent', reportedBy: 'support' }, NOW);
    expect(days(s).days).toBe(before.days - 1);
  });
});

describe('근무자 화면', () => {
  it('앞으로 7일의 주간 · 야간 · 쉬는 날과 출근할 공장이 나온다', () => {
    const s = seedDemo();
    const p = s.people.find((x) => x.factoryId === 'f1' && x.crew === 'A' && x.role === '검사원')!;
    const week = workerView(s, NOW, p.id)!.week;
    expect(week).toHaveLength(7);
    for (const [i, d] of week.entries()) {
      expect(d.date).toBe(addDays(D, i));
      expect(d.shift).toBe(scheduledShift(s, p, d.date));
      expect(d.status).toBe(d.shift ? 'work' : 'off');
      expect(d).toMatchObject({ factoryId: 'f1', factory: '1공장', canAvail: !d.shift });
    }
    expect(new Set(week.map((d) => d.status))).toEqual(new Set(['work', 'off']));
    // 다른 공장에 대체로 들어가면 그 공장으로 보인다
    const off = week.find((d) => !d.shift)!;
    const sh = (['day', 'night'] as const).find((x) => !recommend(s, { factoryId: 'f2', date: off.date, shift: x, postId: grpId('f2', 'W') }).every((c) => c.personId !== p.id))!;
    placeGroup(s, { factoryId: 'f2', date: off.date, shift: sh, group: 'W', personId: p.id }, NOW);
    expect(workerView(s, NOW, p.id)!.week.find((d) => d.date === off.date)).toMatchObject({ shift: sh, status: 'work', factoryId: 'f2', factory: '2공장', sub: true });
  });

  it('휴무 신청은 사유를 고른다(병원 · 경조사 · 개인 사정 · 기타)', () => {
    const s = seedDemo();
    const p = s.people.find((x) => x.factoryId === 'f1' && x.crew === 'A')!;
    workerAction(s, NOW, p.id, { type: 'leave', date: addDays(D, 1), kind: '경조사' });
    workerAction(s, NOW, p.id, { type: 'leave', date: addDays(D, 2), kind: '아무 글' });
    expect(s.leaves.map((l) => l.kind)).toEqual(['경조사', '기타']);
    expect(leavesView(s, NOW).leaves.map((l) => l.kind).sort()).toEqual(['경조사', '기타'].sort());
    expect(workerView(s, NOW, p.id)!.leaves.map((l) => l.kind)).toEqual(['경조사', '기타']);
  });
});

describe('근로자 관리', () => {
  it('조를 바꾸면 그 교대 배치에서 바로 빠지고 새 조의 교대에 들어간다', () => {
    const s = sendAll(seedDemo());
    autoAssign(s, 'f1', D, 'day', NOW);
    const a = s.assignments.find((x) => x.postId === 'f1-L5')!;
    const p = ix(s).person.get(a.personId)!;
    adminAction(s, NOW, { type: 'personCrew', id: p.id, crew: 'B' });
    expect(p.crew).toBe('B');
    expect(s.assignments.some((x) => x.personId === p.id)).toBe(false);
    const day = deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((g) => g.group === 'W')!;
    const night = deptView(s, NOW, { date: D, shift: 'night' }).depts[0].groups.find((g) => g.group === 'W')!;
    expect(day.people.some((x) => x.personId === p.id)).toBe(false);
    expect(night.people.some((x) => x.personId === p.id)).toBe(true);
    expect(() => adminAction(s, NOW, { type: 'personCrew', id: p.id, crew: 'Z' })).toThrow('조');
  });

  it('근태 평가: 결근 · 경조사 휴무 · 대체 근무 · 요청 응답을 사람별로 센다(출근율에서 빼는 것은 경조사와 회사 휴무뿐)', () => {
    const s = seedDemo();
    const crew = s.people.filter((p) => p.factoryId === 'f1' && p.crew === 'A' && p.role === '검사원');
    const [x, y, , , , , h] = crew;
    // x: 4/27(주간 근무일) 결근, y: 4/27 경조사 휴무(승인), h: 4/27 병원 휴무(승인)
    reportAbsence(s, { personId: x.id, date: '2025-04-27', shift: 'day', kind: 'absent', reportedBy: 'self' }, NOW);
    workerAction(s, seoulMs('2025-04-25', '10:00'), y.id, { type: 'leave', date: '2025-04-27', kind: '경조사' });
    adminAction(s, seoulMs('2025-04-25', '11:00'), { type: 'leaveDecide', id: s.leaves[0].id, approve: true });
    workerAction(s, seoulMs('2025-04-25', '10:10'), h.id, { type: 'leave', date: '2025-04-27', kind: '병원' });
    adminAction(s, seoulMs('2025-04-25', '11:10'), { type: 'leaveDecide', id: s.leaves.find((l) => l.personId === h.id)!.id, approve: true });
    // z: 쉬는 날 대체 근무 요청을 수락
    short(s, 1);
    const [z] = offOf(s, 1);
    const eve = seoulMs(D, '06:30');
    adminAction(s, eve, { type: 'requestGroup', ...slot, group: 'W', personIds: [z] });
    workerAction(s, eve + MIN, z, { type: 'respond', requestId: s.requests[0].id, accept: true });

    const v = evalView(s, seoulMs(D, '21:00'), { month: '2025-04' });
    const row = (id: string) => v.rows.find((r) => r.id === id)!;
    // 날짜 칸(「교대 근무표」 양식 모양): 한 달 30칸, 근무일은 D · N, 쉬는 것은 개(개인 사정: 결근 · 병가 · 개인 휴무) · 휴(회사 사정) · 경(경조사) 세 가지, 쉬는 날 대체 근무는 +D · +N
    expect(v.days.map((x) => x.day)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect(v.days[26]).toEqual({ date: '2025-04-27', day: 27, dow: 0 });
    const cell = (id: string, date: string) => row(id).cells[+date.slice(8) - 1];
    expect(v.rows.every((r) => r.cells.length === 30)).toBe(true);
    expect([cell(x.id, '2025-04-27'), cell(y.id, '2025-04-27'), cell(h.id, '2025-04-27'), cell(z, D)]).toEqual(['개', '경', '개', '+D']);
    expect(row(crew[5].id).cells).toEqual(v.days.map((d) => ({ day: 'D', night: 'N', off: '' })[scheduledShift(s, crew[5], d.date) ?? 'off']));
    reportAbsence(s, { personId: crew[3].id, date: D, shift: 'day', kind: 'sick', reportedBy: 'self' }, NOW);
    expect(evalView(s, NOW, { month: '2025-04' }).rows.find((r) => r.id === crew[3].id)!.cells[27]).toBe('개');
    giveRest(s, { personId: crew[4].id, date: D, shift: 'day' }, NOW);
    expect(evalView(s, NOW, { month: '2025-04' }).rows.find((r) => r.id === crew[4].id)!.cells[27]).toBe('휴');
    const base = row(crew[5].id);
    expect(base).toMatchObject({ absent: 0, excused: 0, extra: 0, asked: 0, rate: 100 });
    expect(base.worked).toBe(base.scheduled);
    expect(row(x.id)).toMatchObject({ absent: 1, worked: base.worked - 1 });
    expect(row(x.id).rate).toBe(Math.round(((base.scheduled - 1) / base.scheduled) * 100));
    expect(row(y.id)).toMatchObject({ excused: 1, leave: 0, rate: 100 }); // 경조사는 출근율에서 뺀다
    // 병원 휴무는 빼지 않는다: 개인 휴무로 세고 출근율이 내려간다
    expect(row(h.id)).toMatchObject({ excused: 0, leave: 1 });
    expect(row(h.id).rate).toBe(Math.round(((base.scheduled - 1) / base.scheduled) * 100));
    expect('early' in base || 'late' in base).toBe(false); // 조퇴 · 지각은 보여 주지 않는다
    expect(row(z)).toMatchObject({ extra: 1, asked: 1, accepted: 1, refused: 0, silent: 0 });
    expect(v.rows.every((r) => r.name && r.factory)).toBe(true);
  });

  it('실제 「직원 신상 관리」 양식: 이름으로 맞춰 고치고, 새 사람은 등록하고, 명단에 없는 사람은 퇴사 처리할 수 있다', () => {
    const s = seedDemo();
    s.factories[0].name = '생산1팀PET';
    s.factories[1].name = '생산2팀';
    const old = s.people.find((p) => p.factoryId === 'f1' && p.crew === 'A' && p.role === '검사원')!;
    const total = s.people.length;
    const rows = [
      { 성명: old.name, 소속회사: '세영', 근무부서: '생산2팀', 근무조: 'B', 직무코드: 'PET2-BW3', 구분: '검사원', 입사일: '2025-05-06', 연락처: '010-1111-2222' },
      { 성명: '새 사람', 소속회사: '다연', 근무부서: '생산1팀PET', 근무조: 'C', 직무코드: 'PET1-CM4', 구분: '운반포장', 입사일: '', 연락처: '' },
      { 성명: '반장님', 소속회사: '새한', 근무부서: '생산1팀PET', 근무조: 'A', 직무코드: 'PET1-AM1', 구분: '반장', 입사일: '', 연락처: '' },
      { 성명: '식당분', 소속회사: '세영', 근무부서: '업무지원팀', 근무조: '주전반', 직무코드: 'Caf-DW1', 구분: '식당', 입사일: '', 연락처: '' },
      { 성명: '조가없음', 소속회사: '세영', 근무부서: '생산2팀', 근무조: '', 직무코드: '', 구분: '', 입사일: '', 연락처: '' },
    ];
    const r = adminAction(s, NOW, { type: 'importRoster', rows, retireMissing: true }) as { created: number; updated: number; retired: number; skipped: number; errors: string[] };
    expect(r).toMatchObject({ created: 2, updated: 1, skipped: 1, retired: total - 1 });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('근무조');
    expect(old).toMatchObject({ affiliation: '세영', factoryId: 'f2', crew: 'B', role: '검사원', gender: 'F', phone: '010-1111-2222', hiredAt: '2025-05-06', active: true });
    expect(s.people.find((p) => p.name === '새 사람')).toMatchObject({ affiliation: '다연', factoryId: 'f1', crew: 'C', role: '운반', gender: 'M', active: true });
    expect(s.people.find((p) => p.name === '반장님')).toMatchObject({ role: '반장', gender: 'M' });
    expect(s.people.some((p) => p.name === '식당분')).toBe(false); // 생산 부서가 아니면 배치 대상이 아니다
    expect(s.people.filter((p) => p.active)).toHaveLength(3);
    expect(new Set(s.people.map((p) => p.empNo)).size).toBe(s.people.length);

    // 직무코드가 사번 자리(로그인 아이디)에 들어간다
    const fresh = s.people.find((p) => p.name === '새 사람')!;
    const boss = s.people.find((p) => p.name === '반장님')!;
    expect([old.empNo, fresh.empNo, boss.empNo]).toEqual(['PET2-BW3', 'PET1-CM4', 'PET1-AM1']);
    // 자리를 서로 바꿔도, 퇴사자가 쓰던 코드를 다른 사람이 받아도 겹치지 않는다
    const gone = s.people.find((p) => !p.active)!;
    gone.empNo = 'PET1-CW9';
    const again = adminAction(s, NOW, {
      type: 'importRoster', retireMissing: false,
      rows: [
        { 성명: old.name, 근무부서: '생산1팀PET', 근무조: 'C', 직무코드: 'PET1-CM4', 구분: '검사원' },
        { 성명: '새 사람', 근무부서: '생산2팀', 근무조: 'B', 직무코드: 'PET2-BW3', 구분: '운반포장' },
        { 성명: '반장님', 근무부서: '생산1팀PET', 근무조: 'C', 직무코드: 'PET1-CW9', 구분: '반장' },
        { 성명: '또 새 사람', 근무부서: '생산1팀PET', 근무조: 'C', 직무코드: 'PET1-CW9', 구분: '검사원' },
      ],
    }) as { created: number; updated: number; errors: string[] };
    expect(again).toMatchObject({ created: 0, updated: 3 });
    expect(again.errors).toEqual([expect.stringContaining('같은 직무코드가 두 번')]);
    expect([old.empNo, fresh.empNo, boss.empNo, gone.empNo]).toEqual(['PET1-CM4', 'PET2-BW3', 'PET1-CW9', 'PET1-CW9-이전']);
    expect(new Set(s.people.map((p) => p.empNo.toLowerCase())).size).toBe(s.people.length);
    // 수정 창에서 겹치는 직무코드는 막는다
    expect(() => adminAction(s, NOW, { type: 'personSave', id: fresh.id, empNo: 'pet1-cm4', name: fresh.name, factoryId: fresh.factoryId })).toThrow('이미 있는 직무코드');
    // 체험 회사로 옮겨도 직무코드는 그대로(숫자 사번만 가상으로 바꾼다)
    const demo = virtualize(s);
    expect(demo.people.map((p) => p.empNo).sort()).toEqual(['PET1-CM4', 'PET1-CW9', 'PET2-BW3']);
  });
});

describe('관리자 자동 배치: 엑셀 없이 부서별로 사람을 넣는다', () => {
  const need = (s: State, factoryId: string, group: 'M' | 'W', n: number) =>
    adminAction(s, NOW, { type: 'groupNeed', factoryId, date: D, shift: 'day', group, need: n });
  const cnt = (s: State, factoryId: string, group: 'M' | 'W') => groupMembers(s, factoryId, D, 'day', group).count;

  it('누르기 전에는 부서 명단이 비어 있고 반장도 시작할 수 없다. 누르면 부서별로 들어간다', () => {
    // 반장이 아무것도 안 보냈으면 눌러도 아무도 배치되지 않는다
    const none = seedRaw();
    expect(adminAction(none, NOW, { type: 'autoDept', date: D, shift: 'day' })).toMatchObject({ present: 0, moved: 0, rested: 0, short: 0 });
    expect(deptView(none, NOW, { date: D, shift: 'day' }).depts.flatMap((d) => d.groups).every((g) => g.people.length === 0)).toBe(true);
    const s = seedSent();
    const before = deptView(s, NOW, { date: D, shift: 'day' });
    expect(before.placed).toBe(false);
    expect(before.expected).toBeGreaterThan(0);
    expect(before.depts.flatMap((d) => d.groups).every((g) => g.people.length === 0 && g.expected >= 0)).toBe(true);
    const lb = boardView(s, NOW, { factoryId: 'f1', date: D, shift: 'day' });
    expect(lb).toMatchObject({ deptPlaced: false, roster: [] });
    const someone = groupMembers(s, 'f1', D, 'day', 'W').standby[0];
    expect(() => adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: someone.id })).toThrow('아직 이 교대의 부서 배치를 하지 않았습니다');

    const r = adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' }) as { present: number; moved: number; short: number };
    expect(r.present).toBe(before.expected);
    const after = deptView(s, NOW, { date: D, shift: 'day' });
    expect(after.placed).toBe(true);
    expect(after.summary.present).toBe(before.expected);
    expect(boardView(s, NOW, { factoryId: 'f1', date: D, shift: 'day' }).roster.length).toBeGreaterThan(0);
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: someone.id });
    // 다른 교대는 따로 눌러야 한다
    expect(deptView(s, NOW, { date: D, shift: 'night' }).placed).toBe(false);
    expect(leaderCan({ type: 'autoDept', date: D, shift: 'day' })).toBe(false);
    // 체험 회사로 옮길 때는 눌러 둔 표시를 가져가지 않는다
    expect(virtualize(s).settings.deptDone).toEqual({});
  });

  it('남는 부서에서 모자라는 부서로 보낸다. 남자는 품질검사에 넣지 않고, 다시 눌러도 겹치지 않는다', () => {
    const s = seedRaw();
    const w1 = cnt(s, 'f1', 'W'), w2 = cnt(s, 'f2', 'W'), m1 = cnt(s, 'f1', 'M'), m2 = cnt(s, 'f2', 'M');
    need(s, 'f1', 'W', w1 + 2); // 1공장 품질검사 2명 부족
    need(s, 'f2', 'W', w2 - 3); // 2공장 품질검사 3명 여유
    need(s, 'f1', 'M', m1); need(s, 'f2', 'M', m2);
    const r = adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' }) as { moved: number; short: number };
    // 3명이 남아 2명은 모자라는 1공장으로 가고, 남은 1명은 쉰다(필요 인원만 배치)
    expect(r).toMatchObject({ moved: 2, short: 0, rested: 1 });
    expect([cnt(s, 'f1', 'W'), cnt(s, 'f2', 'W')]).toEqual([w1 + 2, w2 - 3]);
    const sent = s.assignments.filter((a) => a.postId === W);
    expect(sent).toHaveLength(2);
    for (const a of sent) {
      const p = s.people.find((x) => x.id === a.personId)!;
      expect(p).toMatchObject({ factoryId: 'f2', gender: 'F' });
      expect(a).toMatchObject({ source: 'move', factoryId: 'f1' });
    }
    const g = deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((x) => x.group === 'W')!;
    expect(g.people.filter((p) => p.tag === 'support')).toHaveLength(2);
    expect(g.diff).toBe(0);
    // 다시 눌러도 같은 결과
    expect(adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' })).toMatchObject({ moved: 2, short: 0, rested: 1 });
    expect(s.assignments.filter((a) => a.postId === W)).toHaveLength(2);
    expect(s.absences.filter((a) => a.kind === 'rest')).toHaveLength(1);
    // 필요 인원을 되돌리고 다시 누르면 보냈던 사람이 제자리로 돌아간다
    need(s, 'f1', 'W', w1); need(s, 'f2', 'W', w2);
    expect(adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' })).toMatchObject({ moved: 0, rested: 0 });
    expect(s.assignments.filter((a) => a.postId === W)).toHaveLength(0);
    expect(s.absences.filter((a) => a.kind === 'rest')).toHaveLength(0);
    expect([cnt(s, 'f1', 'W'), cnt(s, 'f2', 'W')]).toEqual([w1, w2]);

    // 품질검사가 모자라도 남는 남자는 보내지 않는다. BOX&운반이 모자라면 남는 여자를 보낸다
    const t = seedRaw();
    need(t, 'f1', 'W', cnt(t, 'f1', 'W') + 1); need(t, 'f2', 'W', cnt(t, 'f2', 'W'));
    need(t, 'f1', 'M', cnt(t, 'f1', 'M')); need(t, 'f2', 'M', cnt(t, 'f2', 'M') - 1);
    const men = groupMembers(t, 'f2', D, 'day', 'M').standby.every((p) => p.gender === 'M');
    const r2 = adminAction(t, NOW, { type: 'autoDept', date: D, shift: 'day' }) as { moved: number; short: number };
    if (men) expect(r2).toMatchObject({ moved: 0, short: 1 });
    const u = seedRaw();
    need(u, 'f1', 'M', cnt(u, 'f1', 'M') + 1); need(u, 'f2', 'M', cnt(u, 'f2', 'M'));
    need(u, 'f1', 'W', cnt(u, 'f1', 'W') - 1); need(u, 'f2', 'W', cnt(u, 'f2', 'W'));
    expect(adminAction(u, NOW, { type: 'autoDept', date: D, shift: 'day' })).toMatchObject({ moved: 1, short: 0 });
    const helper = u.assignments.find((a) => a.postId === grpId('f1', 'M'))!;
    expect(u.people.find((p) => p.id === helper.personId)).toMatchObject({ factoryId: 'f1', role: expect.any(String) });
    expect(groupMembers(u, 'f1', D, 'day', 'W').count).toBe(cnt(u, 'f1', 'W'));
  });
});

describe('자동 배치 뒤 고치기', () => {
  it('관리자가 손으로 옮긴 사람은 다시 자동 배치해도 그대로이고, 뺀 사람은 원래 자리로 돌아간다', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    const dept = () => deptView(s, NOW, { date: D, shift: 'day' });
    const from = dept().depts[1].groups.find((g) => g.group === 'W')!;
    const who = from.people.find((p) => !p.out && !p.tag)!;
    expect(who.gender).toBe('F');
    // 다른 부서 사람을 1공장 품질검사로 옮겨 온다
    adminAction(s, NOW, { type: 'placeGroup', ...slot, group: 'W', personId: who.personId });
    const moved = () => dept().depts[0].groups.find((g) => g.group === 'W')!.people.find((p) => p.personId === who.personId);
    expect(moved()).toMatchObject({ tag: 'support' });
    expect(dept().depts[1].groups.find((g) => g.group === 'W')!.people.some((p) => p.personId === who.personId)).toBe(false);
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    expect(moved()).toMatchObject({ tag: 'support' }); // 손으로 옮긴 것은 지우지 않는다
    // 반장 명단에도 나온다
    expect(boardView(s, NOW, { factoryId: 'f1', date: D, shift: 'day' }).roster.find((p) => p.personId === who.personId)).toMatchObject({ tag: 'support' });
    // 빼면 원래 부서로 돌아간다
    adminAction(s, NOW, { type: 'unassign', assignmentId: moved()!.assignmentId });
    expect(moved()).toBeUndefined();
    expect(dept().depts[1].groups.find((g) => g.group === 'W')!.people.some((p) => p.personId === who.personId)).toBe(true);
    // 쉬는 사람을 넣으면 대체 근무로 들어간다
    const off = offOf(s, 1)[0];
    adminAction(s, NOW, { type: 'placeGroup', ...slot, group: 'W', personId: off });
    expect(dept().depts[0].groups.find((g) => g.group === 'W')!.people.find((p) => p.personId === off)).toMatchObject({ tag: 'sub' });
  });
});

describe('자동 배치 뒤 고치기: 이름을 눌러 다른 사람으로 바꾼다', () => {
  const groupOf = (s: State, dep: number, group: string) => deptView(s, NOW, { date: D, shift: 'day' }).depts[dep].groups.find((g) => g.group === group)!;
  const has = (s: State, dep: number, group: string, id: string) => groupOf(s, dep, group).people.find((p) => p.personId === id);

  it('다른 부서 사람을 고르면 두 사람의 부서를 맞바꾸고, 다시 바꾸면 제자리로 돌아간다', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    const a = groupOf(s, 0, 'W').people.find((p) => !p.tag && !p.out)!;
    const b = groupOf(s, 1, 'W').people.find((p) => !p.tag && !p.out)!;
    const n0 = [groupOf(s, 0, 'W').count, groupOf(s, 1, 'W').count];
    expect(adminAction(s, NOW, { type: 'swapPerson', date: D, shift: 'day', personId: a.personId, withId: b.personId })).toEqual({ swapped: true });
    expect(has(s, 0, 'W', b.personId)).toMatchObject({ tag: 'support' });
    expect(has(s, 1, 'W', a.personId)).toMatchObject({ tag: 'support' });
    expect(has(s, 0, 'W', a.personId)).toBeUndefined();
    expect([groupOf(s, 0, 'W').count, groupOf(s, 1, 'W').count]).toEqual(n0); // 인원수는 그대로
    // 다시 자동 배치해도 손으로 바꾼 것은 남는다
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    expect(has(s, 0, 'W', b.personId)).toMatchObject({ tag: 'support' });
    // 되돌리면 두 사람 모두 자기 부서(표시 없음)로 돌아간다
    adminAction(s, NOW, { type: 'swapPerson', date: D, shift: 'day', personId: b.personId, withId: a.personId });
    expect(has(s, 0, 'W', a.personId)).toMatchObject({ tag: '' });
    expect(has(s, 1, 'W', b.personId)).toMatchObject({ tag: '' });
    expect(s.assignments.filter((x) => x.personId === a.personId || x.personId === b.personId)).toHaveLength(0);
    // 같은 부서 사람끼리는 바꿀 것이 없다. 반장은 못 한다
    const c = groupOf(s, 0, 'W').people.find((p) => p.personId !== a.personId)!;
    expect(() => adminAction(s, NOW, { type: 'swapPerson', date: D, shift: 'day', personId: a.personId, withId: c.personId })).toThrow('이미 같은 부서');
    expect(leaderCan({ type: 'swapPerson', date: D, shift: 'day' })).toBe(false);
  });

  it('쉬는 사람을 고르면 그 사람이 대신 나오고 원래 사람은 그날 쉰다. 반장이 라인에 세운 사람도 바꿀 수 있다', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    const a = groupOf(s, 0, 'W').people.find((p) => !p.tag && !p.out)!;
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: a.personId }); // 반장이 이미 라인에 세웠다
    const n0 = groupOf(s, 0, 'W').count;
    const off = offOf(s, 1)[0];
    expect(adminAction(s, NOW, { type: 'swapPerson', date: D, shift: 'day', personId: a.personId, withId: off })).toEqual({ swapped: false });
    expect(has(s, 0, 'W', off)).toMatchObject({ tag: 'sub' });
    expect(has(s, 0, 'W', a.personId)).toBeUndefined();
    expect(groupOf(s, 0, 'W').count).toBe(n0);
    expect(s.absences.find((x) => x.personId === a.personId)).toMatchObject({ kind: 'rest' });
    expect(s.assignments.some((x) => x.personId === a.personId)).toBe(false);
    // 대체로 온 사람을 다시 다른 쉬는 사람으로 바꾸면, 먼저 온 사람은 원래대로(쉬는 날) 돌아간다
    const off2 = offOf(s, 3).find((id) => id !== off)!;
    adminAction(s, NOW, { type: 'swapPerson', date: D, shift: 'day', personId: off, withId: off2 });
    expect(has(s, 0, 'W', off2)).toMatchObject({ tag: 'sub' });
    expect(s.assignments.some((x) => x.personId === off)).toBe(false);
    expect(s.absences.some((x) => x.personId === off)).toBe(false);
  });

  it('남자는 품질검사로 바꿔 넣지 않는다', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    const woman = groupOf(s, 0, 'W').people.find((p) => !p.out)!;
    const man = deptView(s, NOW, { date: D, shift: 'day' }).depts.flatMap((d) => d.groups).flatMap((g) => g.people).find((p) => p.gender === 'M');
    if (!man) return;
    expect(() => adminAction(s, NOW, { type: 'swapPerson', date: D, shift: 'day', personId: woman.personId, withId: man.personId })).toThrow('남자는 품질검사에 넣지 않습니다');
  });
});

describe('필요 인원이 줄어 사람이 남을 때: 휴무 부여 말고 모자라는 곳으로 옮긴다', () => {
  const cell = (s: State, dep: number, group: string) => deptView(s, NOW, { date: D, shift: 'day' }).depts[dep].groups.find((g) => g.group === group)!;

  it('대체 근무를 요청하면 빈자리에 응답 대기로 걸리고, 수락하면 그 칸 맨 끝(「+」 자리)에 「대체」로 들어간다', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    const n0 = cell(s, 0, 'W').count;
    adminAction(s, NOW, { type: 'groupNeed', ...slot, group: 'W', need: n0 + 2 });
    adminAction(s, NOW, { type: 'placeGroup', ...slot, group: 'W', personId: cell(s, 1, 'W').people[0].personId }); // 다른 부서에서 한 명 지원
    const [z] = offOf(s, 1);
    adminAction(s, NOW, { type: 'requestGroup', ...slot, group: 'W', personIds: [z] });
    // 요청 중: 아직 인원에 들어가지 않고(1명 부족 그대로) 응답 대기로만 보인다
    expect(cell(s, 0, 'W')).toMatchObject({ count: n0 + 1, diff: -1 });
    expect(cell(s, 0, 'W').requests.map((r) => [r.personId, r.status])).toEqual([[z, 'sent']]);
    workerAction(s, NOW + MIN, z, { type: 'respond', requestId: s.requests[0].id, accept: true });
    // 수락: 부족이 없어지고, 원래 조 → 지원 → 대체 순서라 맨 끝에 들어간다
    const after = cell(s, 0, 'W');
    expect(after).toMatchObject({ count: n0 + 2, diff: 0 });
    expect(after.requests.filter((r) => r.status === 'sent')).toEqual([]);
    expect(after.people.slice(-2).map((p) => p.tag)).toEqual(['support', 'sub']);
    expect(after.people.at(-1)!.personId).toBe(z);
  });

  it('남는 부서의 사람을 모자라는 부서로 옮기면 여유와 부족이 한 명씩 줄고 「지원」으로 표시된다', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    // 1공장 품질검사는 필요 인원을 줄여 남게, 2공장 품질검사는 늘려 모자라게 만든다
    adminAction(s, NOW, { type: 'groupNeed', factoryId: 'f1', date: D, shift: 'day', group: 'W', need: cell(s, 0, 'W').count - 2 });
    adminAction(s, NOW, { type: 'groupNeed', factoryId: 'f2', date: D, shift: 'day', group: 'W', need: cell(s, 1, 'W').count + 2 });
    expect([cell(s, 0, 'W').diff, cell(s, 1, 'W').diff]).toEqual([2, -2]);
    const p = cell(s, 0, 'W').people.find((x) => !x.tag && !x.out)!;
    adminAction(s, NOW, { type: 'placeGroup', factoryId: 'f2', date: D, shift: 'day', group: 'W', personId: p.personId });
    expect([cell(s, 0, 'W').diff, cell(s, 1, 'W').diff]).toEqual([1, -1]);
    expect(cell(s, 1, 'W').people.find((x) => x.personId === p.personId)).toMatchObject({ tag: 'support' });
    expect(s.absences.some((x) => x.personId === p.personId)).toBe(false); // 휴무가 아니라 그대로 근무한다
    // 반장 명단에도 옮겨 간 부서 쪽에 나온다
    expect(boardView(s, NOW, { factoryId: 'f2', date: D, shift: 'day' }).roster.find((x) => x.personId === p.personId)).toMatchObject({ tag: 'support', group: 'W' });
    expect(boardView(s, NOW, { factoryId: 'f1', date: D, shift: 'day' }).roster.some((x) => x.personId === p.personId)).toBe(false);
  });
});

describe('반장이 먼저 인원수를 보낸다: 보낸 수가 관리자 「배치」의 필요 인원이 된다', () => {
  const cell = (s: State, dep: number, group: string) => deptView(s, NOW, { date: D, shift: 'day' }).depts[dep].groups.find((g) => g.group === group)!;
  const form = (s: State, date = D) => needView(s, NOW, { factoryId: 'f1', date });
  /** 입력 창의 한 짝은 그날 야간 → 다음 날 주간이다. 그 날짜의 주간은 전날 짝의 두 번째 칸에 있다 */
  const dayOf = (s: State, date = D) => form(s, addDays(date, -1)).shifts[1];
  const sentOf = (s: State, dep = 0) => deptView(s, NOW, { date: D, shift: 'day' }).sent[dep];
  const send = (s: State, shifts: Record<string, Record<string, number>>, date = D) => adminAction(s, NOW, { type: 'sendNeed', factoryId: 'f1', date, shifts }) as { changed: number; replaced: boolean };

  it('보낸 시각은 실제로 보낸 시점이고(체험 회사의 당겨 둔 시계가 아니다), 다시 보내면 그 시점으로 바뀐다', () => {
    const s = seedRaw();
    s.settings.clockOffsetMin = -300; // 체험 회사: 시계를 5시간 당겨 두었다. NOW 는 당겨진 시계, 실제 시각은 5시간 뒤다
    send(s, { day: { W: 5 } });
    expect(dayOf(s).sentAt).toBe(new Date(NOW + 300 * MIN).toISOString());
    // 같은 수를 다시 보내도 보낸 시각은 그 시점으로 바뀐다
    adminAction(s, NOW + 7 * MIN, { type: 'sendNeed', factoryId: 'f1', date: D, shifts: { day: { W: 5 } } });
    expect(dayOf(s).sentAt).toBe(new Date(NOW + 307 * MIN).toISOString());
    expect(sentOf(s).at).toBe(dayOf(s).sentAt);
  });

  it('입력 창은 보내기 전에는 비어 있고, 보낸 뒤에는 보낸 값으로 채워져 나온다', () => {
    const s = seedRaw();
    const v = form(s);
    expect(v).toMatchObject({ factoryId: 'f1', factory: '1공장', date: D });
    expect(v.shifts.map((x) => x.shift)).toEqual(['night', 'day']); // 야간이 먼저 나온다
    for (const x of v.shifts) {
      expect(x).toMatchObject({ sentAt: null, placed: false });
      expect(x.groups.map((g) => g.group)).toEqual(['M', 'W']); // 반장 · OP 는 적지 않는다
      for (const g of x.groups) expect(g.need).toBeNull(); // 정원(티오)을 채워 보여 주지 않는다
    }
    // 반장 계정으로 볼 수 있고 보낼 수 있다
    expect(leaderCan({ type: 'sendNeed', factoryId: 'f1', date: D, shifts: {} })).toBe(true);
    expect(leaderCan({ type: 'groupNeed', ...slot, group: 'W', need: 1 })).toBe(false);
  });

  it('보내기 전에는 관리자 화면이 그대로이고, 보내면 필요 인원이 바뀌며 보낸 기록이 남는다', () => {
    const s = seedRaw();
    const w0 = groupMembers(s, 'f1', D, 'day', 'W').count, m0 = groupMembers(s, 'f1', D, 'day', 'M').count; // 그 조 인원을 기준으로 보낸다
    expect(cell(s, 0, 'W')).toMatchObject({ set: false, need: 0 });
    const f0 = groupNeed(s, 'f1', D, 'day', 'F');
    const night0 = groupNeed(s, 'f1', D, 'night', 'W');
    expect(sentOf(s)).toMatchObject({ factory: '1공장', at: null, fresh: false });
    const r = send(s, { day: { M: m0 + 1, W: w0 - 2, F: f0 + 5 }, night: { W: night0 } });
    expect(r).toEqual({ changed: 3, replaced: false }); // 처음 보내는 수는 모두 새 수다(주간 2 + 야간 1)
    expect([cell(s, 0, 'M').need, cell(s, 0, 'W').need]).toEqual([m0 + 1, w0 - 2]);
    expect(groupNeed(s, 'f1', D, 'day', 'F')).toBe(f0); // 반장 · OP 수는 보내도 받지 않는다
    expect(cell(s, 0, 'W').overridden).toBe(true);
    // 다른 부서 · 다른 교대는 그대로다
    expect(groupNeed(s, 'f1', D, 'night', 'W')).toBe(night0);
    expect(sentOf(s, 1).at).toBeNull();
    // 관리자 화면에는 보낸 시각과 「새로 왔다」는 표시만 나온다(과정은 적지 않는다)
    const sent = sentOf(s);
    expect(sent.at).toBeTruthy();
    expect(sent.fresh).toBe(true);
    expect(Object.keys(sent).sort()).toEqual(['at', 'factory', 'factoryId', 'fresh', 'needs']);
    expect(sent.needs.map((n) => [n.label, n.need])).toEqual([['BOX&운반', m0 + 1], ['품질검사', w0 - 2]]);
    expect([cell(s, 0, 'M').fresh, cell(s, 0, 'W').fresh]).toEqual([true, true]);
    expect(cell(s, 1, 'W').fresh).toBe(false); // 다른 부서는 그대로
    expect(s.messages.some((m) => /^1공장 \S+ 주간 반장이 필요 인원을 보냈습니다\.$/.test(m.body))).toBe(true);
    // 관리자가 표시를 누르면 없어지고, 수는 그대로다
    expect(leaderCan({ type: 'seenNeed', date: D, shift: 'day' })).toBe(false);
    adminAction(s, NOW, { type: 'seenNeed', date: D, shift: 'day' });
    expect(sentOf(s)).toMatchObject({ fresh: false });
    expect(sentOf(s).at).toBe(sent.at);
    expect([cell(s, 0, 'M').fresh, cell(s, 0, 'W').fresh, cell(s, 0, 'W').need]).toEqual([false, false, w0 - 2]);
    // 입력 창에도 보낸 값과 보낸 시각이 나온다
    // 화면에는 야간 → 주간 순서로 나온다
    expect(form(s).shifts.map((x) => x.shift)).toEqual(['night', 'day']);
    const night = form(s).shifts[0], day = dayOf(s);
    expect([night.date, night.shift, day.date, day.shift]).toEqual([D, 'night', D, 'day']);
    expect(day.sentAt).toBeTruthy();
    expect(day.groups.find((g) => g.group === 'W')!.need).toBe(w0 - 2);
    expect(night.sentAt).toBeTruthy(); // 수가 같아도 보냈다는 기록은 남는다
    // 그 수에 맞춰 관리자가 자동 배치한다
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    expect(cell(s, 0, 'W').diff).toBe(cell(s, 0, 'W').count - (w0 - 2));
  });

  it('같은 수를 다시 보내면 보낸 시각만 새로 적고, 이미 본 표시는 다시 뜨지 않는다', () => {
    const s = seedRaw();
    const w0 = cell(s, 0, 'W').need;
    send(s, { day: { W: w0 - 1 } });
    adminAction(s, NOW, { type: 'seenNeed', date: D, shift: 'day' });
    const first = sentOf(s);
    const msgs = s.messages.length;
    const r = adminAction(s, NOW + 5 * MIN, { type: 'sendNeed', factoryId: 'f1', date: D, shifts: { day: { W: w0 - 1 } } }) as { changed: number };
    expect(r.changed).toBe(0);
    expect(sentOf(s).fresh).toBe(false);
    expect(cell(s, 0, 'W').fresh).toBe(false);
    expect(sentOf(s).at).not.toBe(first.at);
    expect(s.messages.length).toBe(msgs); // 바뀐 것이 없으면 알림도 없다
  });

  it('관리자가 이미 배치한 뒤에 수가 바뀌면 다시 자동 배치하고, 바뀐 수에 표시가 붙는다', () => {
    const s = seedSent();
    adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' });
    // 1공장 품질검사를 2명 줄여 보내고, 2공장 품질검사는 관리자가 2명 늘려 둔 상태
    adminAction(s, NOW, { type: 'groupNeed', factoryId: 'f2', date: D, shift: 'day', group: 'W', need: cell(s, 1, 'W').count + 2 });
    const have = cell(s, 0, 'W').count, short0 = cell(s, 1, 'W').diff;
    expect(short0).toBe(-2);
    const r = send(s, { day: { W: have - 2 } });
    expect(r.replaced).toBe(true);
    // 남게 된 1공장 사람이 모자라는 2공장으로 자동으로 간다
    expect(cell(s, 1, 'W').diff).toBe(0);
    expect(cell(s, 0, 'W').diff).toBe(0);
    const moved = cell(s, 1, 'W').people.filter((p) => p.tag === 'support');
    expect(moved).toHaveLength(2);
    expect(sentOf(s).fresh).toBe(true);
    expect([cell(s, 0, 'W').fresh, cell(s, 0, 'M').fresh]).toEqual([true, false]); // 바뀐 구분에만
    expect(s.messages.at(-1)!.body).not.toContain(moved[0].name); // 알림에 과정(누가 어디로)을 적지 않는다
    adminAction(s, NOW, { type: 'seenNeed', date: D, shift: 'day' });
    // 다시 늘려 보내면 보냈던 지원이 돌아온다
    const back = send(s, { day: { W: have } });
    expect(back.replaced).toBe(true);
    expect(cell(s, 0, 'W').count).toBe(have);
    expect(cell(s, 1, 'W').diff).toBe(-2);
    expect(cell(s, 0, 'W').fresh).toBe(true); // 다시 바뀌면 표시도 다시 붙는다
    expect(s.messages.at(-1)!.body).toContain('반장이 필요 인원을 바꿨습니다');
  });

  it('반장이 안 보낸 곳은 모자란다고 보지 않는다: 결근해도 사람을 찾지 않고, 자동 배치도 건드리지 않는다', () => {
    const s = seedRaw();
    const who = groupMembers(s, 'f1', D, 'day', 'W').standby[0];
    reportAbsence(s, { personId: who.id, date: D, shift: 'day', kind: 'absent', reportedBy: 'support' }, NOW);
    expect(s.absences.some((a) => a.kind === 'short')).toBe(false);
    expect(() => adminAction(s, NOW, { type: 'requestGroup', ...slot, group: 'W', personIds: ['x'] })).toThrow('모자라지 않습니다');
    // 2공장만 보냈고 그 조 인원보다 2명 많다. 1공장은 안 보냈으니 남는 곳이 아니다
    const have2 = groupMembers(s, 'f2', D, 'day', 'W').count;
    adminAction(s, NOW, { type: 'sendNeed', factoryId: 'f2', date: D, shifts: { day: { W: have2 + 2 } } });
    const r = adminAction(s, NOW, { type: 'autoDept', date: D, shift: 'day' }) as { moved: number; short: number };
    expect(r).toMatchObject({ moved: 0, short: 2 });
    expect(cell(s, 0, 'W')).toMatchObject({ set: false, diff: 0 });
    expect(cell(s, 1, 'W')).toMatchObject({ set: true, diff: -2 });
    // 1공장도 보내면(1명 남게) 남는 사람이 2공장으로 지원 가고, 이름 뒤에 어느 부서 사람인지 붙는다
    const have1 = groupMembers(s, 'f1', D, 'day', 'W').count;
    adminAction(s, NOW, { type: 'sendNeed', factoryId: 'f1', date: D, shifts: { day: { W: have1 - 1 } } });
    const moved = cell(s, 1, 'W').people.filter((p) => p.tag === 'support');
    expect(moved).toHaveLength(1);
    expect(moved[0].from).toBe('1'); // 1공장 → (1)
    expect(cell(s, 1, 'W').people.filter((p) => !p.tag).every((p) => p.from === '')).toBe(true);
    expect([deptShort('생산2팀'), deptShort('생산1팀 PET'), deptShort('생산1팀 PE'), deptShort('2공장'), deptShort('지원팀')]).toEqual(['2', 'PET', 'PE', '2', '지원팀']);
  });

  it('한 짝은 그날 야간 → 다음 날 주간이고, 교대마다 그 날짜로 보낸다', () => {
    const s = seedRaw();
    const v = form(s);
    expect(v.shifts.map((x) => [x.date, x.shift])).toEqual([[D, 'night'], [addDays(D, 1), 'day']]);
    adminAction(s, NOW, {
      type: 'sendNeed', factoryId: 'f1', date: D, shifts: { night: { W: 4 }, day: { W: 6 } },
      dates: Object.fromEntries(v.shifts.map((x) => [x.shift, x.date])),
    });
    expect(groupNeed(s, 'f1', D, 'night', 'W')).toBe(4);
    expect(groupNeed(s, 'f1', addDays(D, 1), 'day', 'W')).toBe(6);
    expect(needSet(s, 'f1', D, 'day', 'W')).toBe(false); // 그날 주간은 건드리지 않는다
    expect(form(s).shifts.map((x) => [x.groups.find((g) => g.group === 'W')!.need, !!x.sentAt])).toEqual([[4, true], [6, true]]);
    // 전날 짝으로 보면 오늘 주간은 아직 안 보낸 것이다
    expect(dayOf(s).sentAt).toBeNull();
  });

  it('지난 날짜와 빈 값은 받지 않는다', () => {
    const s = seedRaw();
    expect(() => send(s, { day: { W: 5 } }, addDays(D, -2))).toThrow('지난 날짜');
    expect(() => send(s, {})).toThrow('보낼 인원수를 입력하세요');
    send(s, { day: { W: 5 } }, addDays(D, 3)); // 앞날은 미리 보낼 수 있다
    expect(groupNeed(s, 'f1', addDays(D, 3), 'day', 'W')).toBe(5);
    expect(dayOf(s, addDays(D, 3)).sentAt).toBeTruthy();
  });
});

describe('반장 라인 배치: 관리자가 준 명단 안에서 손으로', () => {
  const board = (s: State) => boardView(s, NOW, { factoryId: 'f1', date: D, shift: 'day' });
  const line = (s: State, postId: string) => board(s).rows.find((r) => r.postId === postId)!;

  it('명단에는 그 교대 정규 근무자와 관리자가 부서에 넣은 사람이 나오고, 라인에 넣으면 명단에서 빠진다', () => {
    const s = seedDemo();
    const before = board(s);
    expect(before.hasAssignments).toBe(false);
    expect(before.roster.length).toBe(before.summary.present);
    const w = before.roster.find((p) => p.group === 'W')!;
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: w.personId });
    expect(line(s, 'f1-L1').assigned.map((a) => a.personId)).toEqual([w.personId]);
    expect(board(s).roster.some((p) => p.personId === w.personId)).toBe(false);
    expect(board(s).roster.length).toBe(before.roster.length - 1);
    // 다른 라인으로 옮긴다
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L2', personId: w.personId });
    expect(line(s, 'f1-L1').assigned).toHaveLength(0);
    expect(line(s, 'f1-L2').assigned.map((a) => a.personId)).toEqual([w.personId]);
    // 빼면 명단으로 돌아온다
    adminAction(s, NOW, { type: 'offLine', assignmentId: line(s, 'f1-L2').assigned[0].id });
    expect(board(s).roster.some((p) => p.personId === w.personId)).toBe(true);
    expect(s.assignments).toHaveLength(0);
  });

  it('BOX&운반은 남녀 모두, 품질검사 라인은 여자만 선다', () => {
    const s = seedDemo();
    const r = board(s).roster;
    const man = r.find((p) => p.male)!;
    const woman = r.find((p) => !p.male && p.group === 'W')!;
    expect(man).toBeTruthy();
    const box = s.posts.find((p) => p.factoryId === 'f1' && p.kind === 'fixed' && groupOfPost(p) === 'M')!;
    // 남자는 품질검사 라인에 못 서고, BOX&운반에는 선다
    expect(() => adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: man.personId })).toThrow('남자는 품질검사에 넣지 않습니다');
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: box.id, personId: man.personId });
    expect(line(s, box.id).assigned.map((x) => x.personId)).toContain(man.personId);
    // 여자는 품질검사 라인에도, BOX&운반에도 선다
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: woman.personId });
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: box.id, personId: woman.personId });
    expect(line(s, box.id).assigned.map((x) => x.personId)).toContain(woman.personId);
    // 관리자가 부서를 옮길 때도 같다
    expect(() => adminAction(s, NOW, { type: 'placeGroup', ...slot, group: 'W', personId: man.personId })).toThrow('남자는 품질검사에 넣지 않습니다');
    adminAction(s, NOW, { type: 'placeGroup', ...slot, group: 'M', personId: woman.personId });
    expect(deptView(s, NOW, { date: D, shift: 'day' }).depts[0].groups.find((g) => g.group === 'M')!.people.some((p) => p.personId === woman.personId)).toBe(true);
  });

  it('안 쓰는 라인은 접어 두고, 필요해지면 다시 펼친다', () => {
    const s = seedDemo();
    const w = board(s).roster.find((p) => p.group === 'W')!;
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: w.personId });
    const before = line(s, 'f1-L1');
    const need0 = board(s).summary.need;
    expect(before.status).toBe('run');
    expect(before.need).toBeGreaterThan(0);
    // 접으면 쉬는 라인이 되어 필요 인원에서 빠지고, 서 있던 사람은 명단으로 돌아간다
    expect(leaderCan({ type: 'foldLine', date: D, shift: 'day', postId: 'f1-L1' })).toBe(false); // 반장 화면에서 라인 배치를 뺐다
    adminAction(s, NOW, { type: 'foldLine', date: D, shift: 'day', postId: 'f1-L1' });
    expect(line(s, 'f1-L1')).toMatchObject({ status: 'off', need: 0, assigned: [], productId: before.productId });
    expect(board(s).roster.some((p) => p.personId === w.personId)).toBe(true);
    expect(board(s).summary.need).toBeLessThan(need0);
    expect(() => adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: w.personId })).toThrow('접어 둔 라인');
    // 다른 교대(야간)는 그대로다
    expect(boardView(s, NOW, { factoryId: 'f1', date: D, shift: 'night' }).rows.find((r) => r.postId === 'f1-L1')!.status).toBe('run');
    // 펼치면 제품 · 필요 인원이 그대로 돌아오고 다시 사람을 넣을 수 있다
    adminAction(s, NOW, { type: 'foldLine', date: D, shift: 'day', postId: 'f1-L1', fold: false });
    expect(line(s, 'f1-L1')).toMatchObject({ status: 'run', need: before.need, productId: before.productId });
    expect(board(s).summary.need).toBe(need0);
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: w.personId });
    expect(line(s, 'f1-L1').assigned.map((x) => x.personId)).toEqual([w.personId]);
    // 라인이 아닌 자리(운반 · 반장 등)는 접지 못한다
    const fixed = s.posts.find((p) => p.factoryId === 'f1' && p.kind === 'fixed')!;
    expect(() => adminAction(s, NOW, { type: 'foldLine', date: D, shift: 'day', postId: fixed.id })).toThrow('라인만 접을 수 있습니다');
  });

  it('접어 둔 라인은 같은 교대의 다음 날에도 접힌 채로 이어진다', () => {
    const s = seedDemo();
    s.plan = s.plan.filter((c) => c.postId !== 'f1-L1'); // 그 라인에 따로 넣어 둔 계획이 없을 때
    adminAction(s, NOW, { type: 'foldLine', date: D, shift: 'day', postId: 'f1-L1' });
    const on = (date: string) => boardView(s, NOW, { factoryId: 'f1', date, shift: 'day' }).rows.find((r) => r.postId === 'f1-L1')!.status;
    expect(on(addDays(D, 1))).toBe('off');
    expect(on(addDays(D, -1))).toBe('run'); // 지난 날은 바뀌지 않는다
    adminAction(s, NOW, { type: 'foldLine', date: addDays(D, 1), shift: 'day', postId: 'f1-L1', fold: false });
    expect(on(D)).toBe('off');
    expect(on(addDays(D, 1))).toBe('run');
    expect(on(addDays(D, 2))).toBe('run');
  });

  it('명단에 없는 사람(쉬는 사람 · 다른 부서 사람)은 넣지 못한다', () => {
    const s = seedDemo();
    const off = offOf(s, 1)[0];
    expect(() => adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: off })).toThrow('관리자가 준 명단에 없는 사람');
    const other = s.people.find((p) => p.active && p.factoryId !== 'f1')!;
    expect(() => adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: other.id })).toThrow('관리자가 준 명단에 없는 사람');
    expect(() => adminAction(s, NOW, { type: 'toLine', ...slot, postId: W, personId: board(s).roster[0].personId })).toThrow('라인을 골라');
    // 관리자가 쉬는 사람을 부서에 넣으면(대체 근무) 명단에 나오고, 반장이 라인에 넣을 수 있다
    placeGroup(s, { ...slot, group: 'W', personId: off }, NOW);
    expect(board(s).roster.find((p) => p.personId === off)).toMatchObject({ tag: 'sub', group: 'W' });
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: off });
    expect(s.assignments.find((a) => a.personId === off)).toMatchObject({ postId: 'f1-L1', source: 'sub' });
    // 라인에서 빼도 관리자가 넣어 준 사람은 부서에 그대로 남는다
    adminAction(s, NOW, { type: 'offLine', assignmentId: s.assignments.find((a) => a.personId === off)!.id });
    expect(s.assignments.find((a) => a.personId === off)).toMatchObject({ postId: W, source: 'sub' });
    expect(board(s).roster.find((p) => p.personId === off)).toMatchObject({ tag: 'sub' });
  });

  it('라인에서 빠진 사람의 자리는 반장이 명단에서 채우면 닫힌다', () => {
    const s = seedDemo();
    const need = line(s, 'f1-L1').need;
    const ws = board(s).roster.filter((p) => p.group === 'W');
    for (const p of ws.slice(0, need)) adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: p.personId });
    adminAction(s, NOW, { type: 'absence', personId: ws[0].personId, date: D, shift: 'day', kind: 'absent' });
    const ab = s.absences.find((a) => a.personId === ws[0].personId)!;
    expect(ab).toMatchObject({ status: 'decided', postId: 'f1-L1' });
    expect(board(s).roster.some((p) => p.personId === ws[0].personId)).toBe(false); // 빠진 사람은 명단에도 없다
    adminAction(s, NOW, { type: 'toLine', ...slot, postId: 'f1-L1', personId: ws[need].personId });
    expect(ab).toMatchObject({ status: 'resolved', resolvedPersonId: ws[need].personId });
  });
});

describe('확정 뒤에도', () => {
  it('부서 배치만으로 확정하고 근무자에게 알릴 수 있다', () => {
    const s = seedDemo();
    autoAssign(s, 'f1', D, 'day', NOW);
    confirmBoard(s, 'f1', D, 'day', NOW);
    const v = deptView(s, NOW, { date: D, shift: 'day' }).depts[0];
    expect(v.status).toBe('confirmed');
    expect(v.groups.find((g) => g.group === 'W')!.people.some((p) => p.line)).toBe(true); // 라인이 정해지면 이름 옆에 보인다
  });
});
