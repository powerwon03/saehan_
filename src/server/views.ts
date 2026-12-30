// 화면에 내려 주는 데이터(읽기 전용). 근무자에게는 본인 데이터만 준다.
import type { Person, Shift, State } from '@/lib/types';
import {
  boardId, deptPlaced, dutyOn, effectivePlan, groupMembers, groupNeed, groupOfPerson, groupOfPost, groupQuota, GROUPS, PLACE_GROUPS, isAvail, isGrp, isOut, ix, monthWorkDays,
  needOverride, needs, grpId, outInfo, personName, recommend, recommendAgency, scheduledShift, standardFor, standbyPeople, weekHours, type Group,
} from '@/lib/engine';
import { crewsOn } from '@/lib/calendar';
import { addDays, addMonths, daysInMonth, dow, isDate, monthOf, planWeekOf, planWeekShifts, seoul, seoulMs } from '@/lib/dates';
import { COMPANY_NAME, EXCUSED_LEAVE, GROUP_GENDER, GROUP_LABEL, KIND_SHORT, OUT_JOB, SHIFT_LABEL, WEEKDAY, md } from '@/lib/labels';
import { pickDemoCast } from '@/lib/demo';

const asShift = (v: unknown): Shift | null => (v === 'day' || v === 'night' ? v : null);

function shiftTimes(s: State, shift: Shift) {
  return shift === 'day'
    ? { start: s.settings.dayStart, end: s.settings.nightStart }
    : { start: s.settings.nightStart, end: s.settings.dayStart };
}

export const shiftStartMs = (s: State, date: string, shift: Shift) =>
  seoulMs(date, shift === 'day' ? s.settings.dayStart : s.settings.nightStart);

/** 관리자가 지금 볼 교대: 곧 시작하거나 진행 중인 교대 */
export function defaultBoard(s: State, now: number): { date: string; shift: Shift } {
  const { date } = seoul(now);
  // 배치표는 교대 3시간쯤 전(야간이면 17시경)에 나가므로 그때부터 다음 교대를 보여 준다
  const prep = 3 * 3600000;
  if (now < shiftStartMs(s, date, 'day') - prep) return { date: addDays(date, -1), shift: 'night' };
  if (now < shiftStartMs(s, date, 'night') - prep) return { date, shift: 'day' };
  return { date, shift: 'night' };
}

// ───────────── 관리자: 배치 화면 ─────────────

export function boardView(s: State, now: number, q: { factoryId?: string; date?: string; shift?: string }) {
  const I = ix(s);
  const def = defaultBoard(s, now);
  const factoryId = q.factoryId && I.factory.has(q.factoryId) ? q.factoryId : s.factories[0]?.id ?? '';
  const date = isDate(q.date) ? q.date : def.date;
  const shift = asShift(q.shift) ?? def.shift;
  const factory = I.factory.get(factoryId);
  const bid = boardId(date, shift, factoryId);
  const asg = I.asgBoard.get(bid) ?? [];
  const name = (id: string | null) => personName(s, id);
  const times = shiftTimes(s, shift);

  const rows = needs(s, factoryId, date, shift).map((r) => {
    const here = asg.filter((a) => a.postId === r.post.id).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    return {
      postId: r.post.id, code: r.post.code, name: r.post.name, kind: r.post.kind, role: r.post.role, group: groupOfPost(r.post),
      unmanned: r.post.unmanned, productId: r.productId, status: r.status, inherited: r.inherited, need: r.need,
      assigned: here.map((a) => {
        if (isOut(a.personId)) {
          return {
            id: a.id, personId: a.personId, name: outInfo(s, a.personId).name, empNo: '', crew: '', role: '아웃소싱',
            source: a.source, locked: a.locked, flags: a.flags, reason: a.reason, guest: '', out: true,
            male: outInfo(s, a.personId).gender === 'M',
          };
        }
        const p = I.person.get(a.personId);
        return {
          out: false,
          id: a.id, personId: a.personId, name: p?.name ?? '(삭제됨)', empNo: p?.empNo ?? '', crew: p?.crew ?? '',
          role: p?.role ?? '', source: a.source, locked: a.locked, flags: a.flags, reason: a.reason,
          guest: p && p.factoryId !== factoryId ? I.factory.get(p.factoryId)?.name ?? '' : '',
          male: p?.gender === 'M',
        };
      }),
      vacancies: Math.max(0, r.need - here.length),
    };
  });
  const standby = standbyPeople(s, factoryId, date, shift).map((p) => ({ personId: p.id, name: p.name, empNo: p.empNo, role: p.role, crew: p.crew }));
  const need = rows.reduce((n, r) => n + r.need, 0);
  const present = asg.length + standby.length;
  // 관리자가 준 명단 가운데 아직 라인이 없는 사람:
  // 그 교대 정규 근무자(자리 없음) + 관리자가 부서에 넣어 둔 대체 · 지원 · 아웃소싱 인원
  // male: 남자인지. 남자는 품질검사 라인에 서지 않는다(BOX&운반은 남녀 모두)
  const rosterOf = (group: Group, x: { personId: string; assignmentId: string | null; name: string; role: string; out: boolean; tag: string }) =>
    ({ ...x, group, groupLabel: GROUP_LABEL[group], gender: GROUP_GENDER[group], male: (isOut(x.personId) ? outInfo(s, x.personId).gender : I.person.get(x.personId)?.gender) === 'M' });
  const placed = deptPlaced(s, date, shift);
  const roster = !placed ? [] : [
    ...standbyPeople(s, factoryId, date, shift).map((p) => rosterOf(groupOfPerson(p), { personId: p.id, assignmentId: null, name: p.name, role: p.role, out: false, tag: '' })),
    ...asg.filter((a) => isGrp(a.postId)).map((a) => {
      const p = I.person.get(a.personId);
      const group = groupOfPost(I.post.get(a.postId)!);
      const out = isOut(a.personId);
      const tag = out ? 'out' : a.source === 'sub' ? 'sub' : p && (p.factoryId !== factoryId || groupOfPerson(p) !== group) ? 'support' : '';
      return rosterOf(group, { personId: a.personId, assignmentId: a.id, name: name(a.personId), role: p?.role ?? '아웃소싱', out, tag });
    }),
  ].sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || Number(a.out) - Number(b.out) || a.name.localeCompare(b.name, 'ko'));

  // 아웃소싱 요청: 업체별 · 직무별 인원수와 업체에 보낼 문자 내용
  const outsourcing = s.settings.agencies.map((ag) => {
    const mine = asg.filter((a) => isOut(a.personId) && outInfo(s, a.personId).agencyId === ag.id);
    const male = mine.filter((a) => outInfo(s, a.personId).gender === 'M').length;
    const female = mine.length - male;
    const lines = [
      `[${COMPANY_NAME}] 인원 요청드립니다.`,
      `${md(date)}(${WEEKDAY[dow(date)]}) ${SHIFT_LABEL[shift]} ${times.start}~${times.end} · ${factory?.name ?? ''}`,
      ...(male ? [`${OUT_JOB.M} ${male}명`] : []),
      ...(female ? [`${OUT_JOB.F} ${female}명`] : []),
      `합계 ${mine.length}명`,
    ];
    return { agencyId: ag.id, name: ag.name, phone: ag.phone, male, female, total: mine.length, text: lines.join('\n') };
  }).filter((x) => x.total > 0);

  const absences = s.absences
    .filter((a) => a.date === date && a.shift === shift && a.factoryId === factoryId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((a) => {
      const post = a.postId ? I.post.get(a.postId) : null;
      const open = (a.status === 'decided' || a.status === 'in-progress') && !!a.postId;
      return {
        id: a.id, personId: a.personId, name: a.kind === 'short' ? '인원 부족' : name(a.personId), postId: a.postId, postCode: post?.code ?? '', postName: post?.name ?? '',
        kind: a.kind, reportedBy: a.reportedBy, status: a.status, createdAt: a.createdAt, resolvedAt: a.resolvedAt,
        resolvedName: name(a.resolvedPersonId),
        minutes: a.resolvedAt ? Math.max(0, Math.round((Date.parse(a.resolvedAt) - Date.parse(a.createdAt)) / 60000)) : null,
        requests: s.requests.filter((r) => r.absenceId === a.id).map((r) => ({
          id: r.id, personId: r.personId, name: name(r.personId), status: r.status, expiresAt: r.expiresAt,
        })),
        candidates: open ? recommend(s, { factoryId, date, shift, postId: a.postId! }) : [],
      };
    });

  return {
    factories: s.factories.map((f) => ({ id: f.id, name: f.name })),
    factoryId, date, shift,
    today: seoul(now).date,
    nowIso: new Date(now).toISOString(),
    clock: seoul(now).time,
    times,
    planWeek: planWeekOf(date, shift),
    planFinal: !!s.settings.planWeeks[`${factoryId}|${planWeekOf(date, shift)}`],
    agencies: s.settings.agencies,
    outsourcing,
    crews: factory ? crewsOn(s.settings, factory, date, shift) : [],
    status: I.board.get(bid)?.status ?? 'draft',
    hasAssignments: asg.length > 0,
    summary: { need, present, diff: present - need },
    rows, standby, absences, roster,
    // 관리자가 그 교대의 부서 배치(자동 배치)를 했는지. 하기 전에는 명단이 비어 있다
    deptPlaced: placed,
    // 관리자가 부서까지만 배치해 아직 라인이 정해지지 않은 사람(roster 에도 들어 있다)
    deptOnly: asg.filter((a) => isGrp(a.postId)).map((a) => ({
      id: a.id, personId: a.personId, name: name(a.personId), out: isOut(a.personId), source: a.source,
      role: I.person.get(a.personId)?.role ?? '아웃소싱', group: GROUP_LABEL[groupOfPost(I.post.get(a.postId)!)],
    })),
    hardPosts: s.settings.hardPosts ?? [],
    products: s.products.filter((p) => p.active).map((p) => ({ id: p.id, code: p.code, name: p.name, urgent: p.urgent })),
    // 메뉴 배지: 승인 대기 휴무 + 아직 처리하지 않은 「오늘 못 나와요」 신고
    pendingLeaves: alertsView(s, now).total,
    messages: s.messages.filter((m) => m.personId === null).slice(-15).reverse().map((m) => ({ id: m.id, body: m.body, at: m.at })),
  };
}

/** 빈자리를 눌렀을 때: 추천 목록 + 오늘 출근한 사람 */
export function slotView(s: State, q: { factoryId: string; date: string; shift: Shift; postId: string }) {
  const I = ix(s);
  const asg = I.asgBoard.get(boardId(q.date, q.shift, q.factoryId)) ?? [];
  return {
    candidates: recommend(s, q),
    present: [
      ...asg.filter((a) => a.postId !== q.postId && !isOut(a.personId)).map((a) => {
        const p = I.person.get(a.personId);
        return { personId: a.personId, name: p?.name ?? '', empNo: p?.empNo ?? '', at: I.post.get(a.postId)?.code ?? '' };
      }),
      ...standbyPeople(s, q.factoryId, q.date, q.shift).map((p) => ({ personId: p.id, name: p.name, empNo: p.empNo, at: '대기' })),
    ].sort((a, b) => a.name.localeCompare(b.name, 'ko')),
  };
}

// ───────────── 관리자: 그 밖의 메뉴 ─────────────

export function peopleView(s: State, locked: string[], now: number) {
  const nums = s.people.map((p) => parseInt(p.empNo.replace(/\D/g, ''), 10)).filter((n) => !isNaN(n));
  const prefix = s.people[0]?.empNo.replace(/\d+$/, '') ?? '';
  return {
    people: s.people.slice().sort((a, b) => a.empNo.localeCompare(b.empNo, 'ko', { numeric: true })),
    factories: s.factories.map((f) => ({ id: f.id, name: f.name })),
    posts: s.posts.filter((p) => p.active).sort((a, b) => a.sort - b.sort)
      .map((p) => ({ id: p.id, factoryId: p.factoryId, code: p.code, name: p.name, kind: p.kind, role: p.role, unmanned: p.unmanned })),
    locked,
    agencies: s.settings.agencies,
    nextEmpNo: `${prefix}${(nums.length ? Math.max(...nums) : 240000) + 1}`,
    today: seoul(now).date,
  };
}

/** 근무자가 직접 누른 「오늘 못 나와요」 신고(어제 야간 교대부터). open = 아직 대신 설 사람이 정해지지 않음 */
export function reportsView(s: State, now: number) {
  const I = ix(s);
  const from = addDays(seoul(now).date, -1);
  return s.absences
    .filter((a) => a.reportedBy === 'self' && a.kind !== 'leave' && a.date >= from)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((a) => {
      const p = I.person.get(a.personId);
      const post = a.postId ? I.post.get(a.postId) : null;
      return {
        id: a.id, name: p?.name ?? '(삭제됨)', crew: p?.crew ?? '', factoryId: a.factoryId, factory: I.factory.get(a.factoryId)?.name ?? '',
        date: a.date, shift: a.shift, postCode: post?.code ?? '', postName: post?.name ?? '', status: a.status,
        open: a.status === 'decided' || a.status === 'in-progress' || a.status === 'pre-board' || a.status === 'failed',
        createdAt: a.createdAt, resolvedName: personName(s, a.resolvedPersonId),
      };
    });
}

/** 메뉴 배지와 새 신고 알림에 쓰는 가벼운 데이터 */
export function alertsView(s: State, now: number) {
  const reports = reportsView(s, now).filter((r) => r.open);
  const pendingLeaves = s.leaves.filter((l) => l.status === 'pending').length;
  return {
    pendingLeaves, openReports: reports.length, total: pendingLeaves + reports.length,
    reports: reports.map((r) => ({ id: r.id, name: r.name, factory: r.factory, shift: r.shift })),
  };
}

export function leavesView(s: State, now: number) {
  const I = ix(s);
  const today = seoul(now).date;
  const order = { pending: 0, approved: 1, rejected: 2 };
  return {
    today,
    reports: reportsView(s, now),
    leaves: s.leaves
      .filter((l) => l.status === 'pending' || l.date >= addDays(today, -30))
      .map((l) => {
        const p = I.person.get(l.personId);
        return {
          id: l.id, date: l.date, status: l.status, createdAt: l.createdAt, kind: l.kind,
          name: p?.name ?? '(삭제됨)', empNo: p?.empNo ?? '', crew: p?.crew ?? '',
          factory: p ? I.factory.get(p.factoryId)?.name ?? '' : '',
          shift: p ? (I.asgPD.get(`${p.id}|${l.date}`)?.[0]?.shift ?? scheduledShift(s, p, l.date)) : null,
        };
      })
      .sort((a, b) => order[a.status] - order[b.status] || (a.date < b.date ? -1 : 1)),
  };
}

export function masterView(s: State, now: number) {
  const today = seoul(now).date;
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  return {
    today,
    factories: s.factories,
    posts: s.posts.slice().sort((a, b) => a.sort - b.sort),
    products: s.products,
    standards: s.standards,
    settings: s.settings,
    calendar: s.factories.map((f) => ({
      factoryId: f.id, name: f.name,
      days: days.map((d) => ({ date: d, day: crewsOn(s.settings, f, d, 'day'), night: crewsOn(s.settings, f, d, 'night') })),
    })),
  };
}

/** 월 근태표: 사람 × 날짜. 주 = 주간, 야 = 야간, (대) = 대체 근무, 결·병·조·지·휴 = 빠진 날 */
export function attendanceView(s: State, month: string) {
  const I = ix(s);
  const days = daysInMonth(month);
  const rows = s.people.slice().sort((a, b) => a.empNo.localeCompare(b.empNo)).map((p) => {
    let work = 0, night = 0, sub = 0, missed = 0;
    const cells = days.map((d) => {
      const a = I.asgPD.get(`${p.id}|${d}`)?.[0];
      if (a) {
        work++;
        if (a.shift === 'night') night++;
        if (a.source === 'sub') sub++;
        return (a.shift === 'day' ? '주' : '야') + (a.source === 'sub' ? '(대)' : '');
      }
      const ab = I.absPD.get(`${p.id}|${d}`);
      if (ab) { if (ab.kind !== 'rest') missed++; return KIND_SHORT[ab.kind]; }
      return '';
    });
    return {
      empNo: p.empNo, name: p.name, factory: I.factory.get(p.factoryId)?.name ?? '', crew: p.crew, active: p.active,
      cells, work, night, sub, missed, hours: work * s.settings.shiftHours,
    };
  }).filter((r) => r.active || r.work || r.missed);

  return { month, days, rows, outsourced: outsourcedRows(s, month).map(({ date, shift, factory, agency, male, female }) => ({ date, shift, factory, agency, male, female })) };
}

// ───────────── 관리자: 아웃소싱 ─────────────

/** 그 달의 아웃소싱 투입 현황: 날짜 · 교대 · 공장 · 업체별 인원 */
function outsourcedRows(s: State, month: string) {
  const I = ix(s);
  const out = new Map<string, { date: string; shift: Shift; factoryId: string; factory: string; agencyId: string; agency: string; male: number; female: number }>();
  for (const a of s.assignments) {
    if (!isOut(a.personId) || monthOf(a.date) !== month) continue;
    const info = outInfo(s, a.personId);
    const key = `${a.date}|${a.shift}|${a.factoryId}|${info.agencyId}`;
    const row = out.get(key) ?? {
      date: a.date, shift: a.shift, factoryId: a.factoryId, factory: I.factory.get(a.factoryId)?.name ?? '',
      agencyId: info.agencyId, agency: info.agency?.name ?? '아웃소싱', male: 0, female: 0,
    };
    if (info.gender === 'M') row.male++; else row.female++;
    out.set(key, row);
  }
  return [...out.values()].sort((a, b) => (a.date + a.shift + a.factory < b.date + b.shift + b.factory ? -1 : 1));
}

/** 아웃소싱 메뉴: 업체 목록(그 달 요청 인원 포함)과 그 달의 요청 현황 */
export function outsourceView(s: State, now: number, q: { month?: string }) {
  const month = q.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month) ? q.month : monthOf(seoul(now).date);
  const rows = outsourcedRows(s, month);
  const sum = (id: string, k: 'male' | 'female') => rows.filter((r) => r.agencyId === id).reduce((n, r) => n + r[k], 0);
  const today = seoul(now).date;
  return {
    month, rows, today,
    total: rows.reduce((n, r) => n + r.male + r.female, 0),
    agencies: s.settings.agencies.map((ag) => {
      const male = sum(ag.id, 'male'), female = sum(ag.id, 'female');
      return { ...ag, male, female, total: male + female };
    }),
    forecast: forecast(s, today, 8, now),
    messages: agencyMessages(s, today),
  };
}

/** 업체에 보낼 문자: 오늘부터 요청해 둔 인원을 업체별로 날짜 · 교대 · 부서 · 남/여 인원수로 적는다 */
function agencyMessages(s: State, today: string) {
  const I = ix(s);
  type Row = { date: string; shift: Shift; factoryId: string; factory: string; male: number; female: number };
  const by = new Map<string, Map<string, Row>>();
  for (const a of s.assignments) {
    if (a.date < today || !isOut(a.personId)) continue;
    const info = outInfo(s, a.personId);
    const rows = by.get(info.agencyId) ?? new Map<string, Row>();
    const key = `${a.date}|${a.shift === 'day' ? 0 : 1}|${a.factoryId}`;
    const row = rows.get(key) ?? { date: a.date, shift: a.shift, factoryId: a.factoryId, factory: I.factory.get(a.factoryId)?.name ?? '', male: 0, female: 0 };
    if (info.gender === 'M') row.male++; else row.female++;
    rows.set(key, row);
    by.set(info.agencyId, rows);
  }
  return s.settings.agencies.flatMap((ag) => {
    const rows = [...(by.get(ag.id)?.entries() ?? [])].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, r]) => r);
    if (!rows.length) return [];
    const total = rows.reduce((n, r) => n + r.male + r.female, 0);
    const waiting = rows.filter((r) => !s.settings.agencyConfirm?.[`${ag.id}|${r.date}|${r.shift}|${r.factoryId}`])
      .reduce((n, r) => n + r.male + r.female, 0);
    const text = [
      `[${COMPANY_NAME}] 인원 요청드립니다.`,
      ...rows.map((r) => {
        const t = shiftTimes(s, r.shift);
        const who = [r.male ? `남 ${r.male}명` : '', r.female ? `여 ${r.female}명` : ''].filter(Boolean).join(' · ');
        return `${md(r.date)}(${WEEKDAY[dow(r.date)]}) ${SHIFT_LABEL[r.shift]} ${t.start}~${t.end} · ${r.factory} · ${who}`;
      }),
      `합계 ${total}명`,
    ].join('\n');
    return [{ agencyId: ag.id, name: ag.name, phone: ag.phone, total, waiting, text }];
  });
}

/**
 * 앞으로 며칠 동안 어느 부서 · 구분(남 BOX&운반 / 여 품질검사)에 몇 명이 모자라는지.
 * 필요 인원에서 그 교대에 나오는 사람(정규 근무자 + 이미 넣은 대체 · 아웃소싱)을 뺀다.
 * 아웃소싱은 늦어도 일주일 전에 확정해야 하므로 미리 보고 요청한다.
 */
export function forecast(s: State, today: string, days: number, now?: number) {
  const I = ix(s);
  const out: {
    date: string; shift: Shift; weekday: string; factoryId: string; factory: string; group: Group; label: string;
    need: number; have: number; short: number; out: { agencyId: string; name: string; count: number; confirmedAt: string | null }[];
    /** 먼저 권하는 업체(없으면 null) · 이미 시작한 교대인지 */
    agencyId: string | null; agencyName: string; started: boolean;
  }[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    for (const shift of ['day', 'night'] as Shift[]) {
      for (const f of s.factories) {
        for (const group of ['M', 'W'] as Group[]) {
          const need = groupNeed(s, f.id, date, shift, group);
          const m = groupMembers(s, f.id, date, shift, group);
          const byAgency = new Map<string, number>();
          for (const a of m.assigned) if (isOut(a.personId)) { const id = outInfo(s, a.personId).agencyId; byAgency.set(id, (byAgency.get(id) ?? 0) + 1); }
          if (need <= m.count && !byAgency.size) continue;
          const agencyId = recommendAgency(s, f.id, group);
          out.push({
            agencyId, agencyName: s.settings.agencies.find((x) => x.id === agencyId)?.name ?? '',
            started: now !== undefined && now >= shiftStartMs(s, date, shift),
            date, shift, weekday: WEEKDAY[dow(date)], factoryId: f.id, factory: f.name, group,
            label: `${GROUP_LABEL[group]}(${GROUP_GENDER[group]})`, need, have: m.count, short: Math.max(0, need - m.count),
            out: [...byAgency.entries()].map(([agencyId, count]) => ({
              agencyId, count, name: s.settings.agencies.find((x) => x.id === agencyId)?.name ?? '아웃소싱',
              confirmedAt: s.settings.agencyConfirm?.[`${agencyId}|${date}|${shift}|${f.id}`] ?? null,
            })),
          });
        }
      }
    }
  }
  void I;
  return out;
}

/** 아웃소싱 업체 담당자가 보는 화면: 그 업체에 요청된 인원(어제부터 앞으로)과 확인 여부 */
export function agencyView(s: State, now: number, token: string) {
  const ag = token.length >= 16 ? s.settings.agencies.find((x) => x.token === token) : undefined;
  if (!ag) return null;
  const I = ix(s);
  const today = seoul(now).date;
  const from = addDays(today, -1);
  const map = new Map<string, { date: string; shift: Shift; weekday: string; factoryId: string; factory: string; male: number; female: number; times: { start: string; end: string }; confirmedAt: string | null }>();
  for (const a of s.assignments) {
    if (a.date < from || !isOut(a.personId)) continue;
    const info = outInfo(s, a.personId);
    if (info.agencyId !== ag.id) continue;
    const key = `${a.date}|${a.shift}|${a.factoryId}`;
    const row = map.get(key) ?? {
      date: a.date, shift: a.shift, weekday: WEEKDAY[dow(a.date)], factoryId: a.factoryId, factory: I.factory.get(a.factoryId)?.name ?? '',
      male: 0, female: 0, times: shiftTimes(s, a.shift), confirmedAt: s.settings.agencyConfirm?.[`${ag.id}|${key}`] ?? null,
    };
    if (info.gender === 'M') row.male++; else row.female++;
    map.set(key, row);
  }
  return {
    company: COMPANY_NAME, agency: ag.name, today,
    rows: [...map.values()].sort((a, b) => (a.date + (a.shift === 'day' ? '0' : '1') + a.factory < b.date + (b.shift === 'day' ? '0' : '1') + b.factory ? -1 : 1)),
  };
}

// ───────────── 관리자: 부서별 배치(지원팀이 쓰는 「부서별 근무자 배치」 양식) ─────────────

/**
 * 한 교대의 모든 부서를 한 화면에: 부서 · 구분(남 BOX&운반 / 여 품질검사 / 반장·OP)별로 필요 인원과 나오는 사람.
 * 관리자는 여기까지만 정하고, 어느 라인에 설지는 반장이 「라인 배치」에서 정한다.
 */
export function deptView(s: State, now: number, q: { date?: string; shift?: string }) {
  const I = ix(s);
  const def = defaultBoard(s, now);
  const date = isDate(q.date) ? q.date : def.date;
  const shift = asShift(q.shift) ?? def.shift;
  const times = shiftTimes(s, shift);
  const name = (id: string | null) => personName(s, id);

  // 「자동 배치」를 누르기 전에는 그 교대 정규 근무자를 넣지 않고 「나올 사람 N명」으로만 보여 준다
  const placed = deptPlaced(s, date, shift);
  const depts = s.factories.map((f) => {
    const abs = s.absences.filter((a) => a.date === date && a.shift === shift && a.factoryId === f.id);
    const rows = needs(s, f.id, date, shift);
    // 반장 · OP 는 변동이 없어 배치 화면과 합계에서 뺀다
    const groups = PLACE_GROUPS.map((group) => {
      const m = groupMembers(s, f.id, date, shift, group);
      const need = groupNeed(s, f.id, date, shift, group);
      const people = [
        ...m.assigned.map((a) => {
          const line = isGrp(a.postId) ? '' : I.post.get(a.postId)?.code ?? '';
          if (isOut(a.personId)) {
            const info = outInfo(s, a.personId);
            return { key: a.id, personId: a.personId, assignmentId: a.id, name: info.name, company: info.agency?.name ?? '', crew: '', tag: 'out', line, out: true, monthDays: 0, gender: '' };
          }
          const p = I.person.get(a.personId);
          // 대체 = 쉬는 날 나온 사람, 지원 = 다른 부서 · 다른 구분에서 온 사람
          const tag = a.source === 'sub' ? 'sub' : p && (p.factoryId !== f.id || (isGrp(a.postId) && groupOfPerson(p) !== group)) ? 'support' : '';
          return {
            key: a.id, personId: a.personId, assignmentId: a.id, name: p?.name ?? '(삭제됨)', company: p?.affiliation ?? '', crew: p?.crew ?? '',
            tag, line, out: false, monthDays: p ? monthWorkDays(s, p, date) : 0, gender: p?.gender ?? '',
          };
        }),
        ...(placed ? m.standby : []).map((p) => ({
          key: p.id, personId: p.id, assignmentId: null as string | null, name: p.name, company: p.affiliation, crew: p.crew as string,
          tag: '', line: '', out: false, monthDays: monthWorkDays(s, p, date), gender: p.gender as string,
        })),
      ].sort((a, b) => Number(a.out) - Number(b.out) || Number(!!a.tag) - Number(!!b.tag) || a.name.localeCompare(b.name, 'ko'));
      const mine = abs.filter((a) => {
        if (a.kind === 'short') return a.postId === grpId(f.id, group);
        const p = I.person.get(a.personId);
        const post = a.postId ? I.post.get(a.postId) : null;
        return post ? groupOfPost(post) === group : p ? groupOfPerson(p) === group : false;
      });
      return {
        group, label: GROUP_LABEL[group], gender: GROUP_GENDER[group], agencyId: recommendAgency(s, f.id, group),
        // base = 그 교대에 따로 정하지 않았을 때의 값(정원이 있으면 정원, 없으면 라인 합계)
        need, base: groupQuota(s, f.id, group) ?? rows.filter((r) => groupOfPost(r.post) === group).reduce((n, r) => n + r.need, 0),
        quota: groupQuota(s, f.id, group) !== undefined,
        overridden: needOverride(s, date, shift, grpId(f.id, group)) !== undefined,
        count: people.length, diff: people.length - need, people, expected: m.count,
        absent: mine.filter((a) => a.kind !== 'short').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).map((a) => ({
          id: a.id, personId: a.personId, name: name(a.personId), kind: a.kind, reportedBy: a.reportedBy, status: a.status,
          createdAt: a.createdAt, resolvedName: name(a.resolvedPersonId),
        })),
        requests: mine.filter((a) => a.status === 'decided' || a.status === 'in-progress').flatMap((a) =>
          s.requests.filter((r) => r.absenceId === a.id && (r.status === 'sent' || r.status === 'declined' || r.status === 'expired'))
            .map((r) => ({ id: r.id, personId: r.personId, name: name(r.personId), status: r.status, expiresAt: r.expiresAt }))),
      };
    });
    return {
      factoryId: f.id, name: f.name, crews: crewsOn(s.settings, f, date, shift),
      status: I.board.get(boardId(date, shift, f.id))?.status ?? 'draft', groups,
    };
  });

  // 업체에 보낼 문자: 업체별로 부서 · 구분별 인원
  const outsourcing = s.settings.agencies.map((ag) => {
    const lines: string[] = [];
    let total = 0;
    for (const d of depts) {
      for (const g of d.groups) {
        const n = g.people.filter((x) => x.out && outInfo(s, x.personId).agencyId === ag.id).length;
        if (!n) continue;
        total += n;
        lines.push(`${d.name} · ${g.label}${g.gender ? `(${g.gender})` : ''} ${n}명`);
      }
    }
    const text = [
      `[${COMPANY_NAME}] 인원 요청드립니다.`,
      `${md(date)}(${WEEKDAY[dow(date)]}) ${SHIFT_LABEL[shift]} ${times.start}~${times.end}`,
      ...lines, `합계 ${total}명`,
    ].join('\n');
    return { agencyId: ag.id, name: ag.name, phone: ag.phone, total, text };
  }).filter((x) => x.total > 0);

  const all = depts.flatMap((d) => d.groups);
  const need = all.reduce((n, g) => n + g.need, 0);
  const present = all.reduce((n, g) => n + g.count, 0);
  return {
    date, shift, times, today: seoul(now).date, nowIso: new Date(now).toISOString(), clock: seoul(now).time,
    weekday: WEEKDAY[dow(date)],
    placed, expected: all.reduce((n, g) => n + g.expected, 0),
    summary: { need, present, short: all.reduce((n, g) => n + Math.max(0, -g.diff), 0), spare: all.reduce((n, g) => n + Math.max(0, g.diff), 0) },
    depts, outsourcing, agencies: s.settings.agencies,
    // 엑셀 양식 맨 아래 공지사항(따로 정해 두지 않았으면 화면에서 기본 두 줄을 쓴다)
    notice: s.settings.formNotice ?? null,
    // 반장이 보낸 필요 인원(부서별): 보낸 시각과 마지막으로 바뀐 내용. 아직 안 보낸 부서는 at 이 null
    sent: s.factories.map((f) => {
      const x = s.settings.sentNeed?.[`${date}|${shift}|${f.id}`];
      return { factoryId: f.id, factory: f.name, at: x?.at ?? null, changedAt: x?.changedAt ?? null, change: x?.change ?? '' };
    }),
    pendingLeaves: alertsView(s, now).total,
  };
}

// ───────────── 반장: 필요 인원 보내기 ─────────────

/** 그 날짜의 주간 · 야간 필요 인원(지금 관리자 화면에 들어가 있는 수)과 반장이 보낸 기록 */
export function needView(s: State, now: number, q: { factoryId?: string; date?: string }) {
  const def = defaultBoard(s, now);
  const date = isDate(q.date) ? q.date : def.date;
  const factory = ix(s).factory.get(q.factoryId ?? '') ?? s.factories[0];
  return {
    factoryId: factory.id, factory: factory.name, date,
    factories: s.factories.map((f) => ({ id: f.id, name: f.name })),
    shifts: (['day', 'night'] as Shift[]).map((shift) => ({
      shift, times: shiftTimes(s, shift), placed: deptPlaced(s, date, shift),
      sentAt: s.settings.sentNeed?.[`${date}|${shift}|${factory.id}`]?.at ?? null,
      groups: PLACE_GROUPS.map((group) => ({ group, label: GROUP_LABEL[group], gender: GROUP_GENDER[group], need: groupNeed(s, factory.id, date, shift, group) })),
    })),
  };
}

// ───────────── 관리자: 근태 평가 ─────────────

/**
 * 한 달 동안 누가 잘 나왔는지: 예정 근무일 · 실제 근무 · 결근/병가/조퇴/지각 · 휴무 · 대체 근무와 요청 응답.
 * 병원 · 경조사로 쉰 날과 회사가 준 휴무는 출근율 계산에서 뺀다.
 */
export function evalView(s: State, now: number, q: { month?: string }) {
  const I = ix(s);
  const today = seoul(now).date;
  const month = q.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month) ? q.month : monthOf(today);
  const days = daysInMonth(month).filter((d) => d <= today);
  const absIn = s.absences.filter((a) => monthOf(a.date) === month && a.personId);
  const reqIn = s.requests.map((r) => ({ r, ab: s.absences.find((a) => a.id === r.absenceId) })).filter((x) => x.ab && monthOf(x.ab.date) === month);
  const rows = s.people.filter((p) => p.active).map((p) => {
    let scheduled = 0, worked = 0, extra = 0;
    for (const d of days) {
      const sched = scheduledShift(s, p, d);
      if (sched) scheduled++;
      const a = I.asgPD.get(`${p.id}|${d}`)?.[0];
      if (a ? true : !!sched && !I.absPD.has(`${p.id}|${d}`) && !I.leavePD.has(`${p.id}|${d}`)) worked++;
      if (a && (a.source === 'sub' || !sched)) extra++;
    }
    const mine = absIn.filter((a) => a.personId === p.id && a.date <= today);
    const n = (k: string) => mine.filter((a) => a.kind === k).length;
    // 휴무는 신청 사유로 나눈다: 병원 · 경조사는 사유가 인정되는 휴무
    const leaves = mine.filter((a) => a.kind === 'leave');
    const excused = leaves.filter((a) => EXCUSED_LEAVE.includes(s.leaves.find((l) => l.personId === p.id && l.date === a.date && l.status === 'approved')?.kind ?? '')).length;
    const rest = n('rest');
    const leaveOther = leaves.length - excused;
    const req = reqIn.filter((x) => x.r.personId === p.id);
    const accepted = req.filter((x) => x.r.status === 'accepted').length;
    const refused = req.filter((x) => x.r.status === 'declined').length;
    const silent = req.filter((x) => x.r.status === 'expired').length;
    const denom = scheduled - excused - rest;
    const missed = n('absent') + n('sick') + leaveOther;
    return {
      id: p.id, empNo: p.empNo, name: p.name, company: p.affiliation, factory: I.factory.get(p.factoryId)?.name ?? '', crew: p.crew, role: p.role,
      scheduled, worked, extra, absent: n('absent'), sick: n('sick'), early: n('early'), late: n('late'), leave: leaveOther, excused, rest,
      asked: accepted + refused + silent, accepted, refused, silent,
      // 출근율: 사유가 인정되는 휴무와 회사가 준 휴무를 뺀 예정 근무일 중 실제로 나온 비율
      rate: denom > 0 ? Math.round(((denom - missed) / denom) * 100) : null,
    };
  });
  rows.sort((a, b) => a.factory.localeCompare(b.factory, 'ko') || a.crew.localeCompare(b.crew) || a.name.localeCompare(b.name, 'ko'));
  return { month, today, thisMonth: monthOf(today), rows };
}

// ───────────── 관리자: 주 단위 생산계획 ─────────────

/** 금요일 야간 ~ 다음 금요일 주간(교대 14개)의 라인별 계획. 목요일에 임시로 세우고 금요일에 확정한다. */
export function planView(s: State, now: number, q: { factoryId?: string; week?: string }) {
  const I = ix(s);
  const today = seoul(now).date;
  const factoryId = q.factoryId && I.factory.has(q.factoryId) ? q.factoryId : s.factories[0]?.id ?? '';
  const cur = planWeekOf(today, defaultBoard(s, now).shift);
  const week = isDate(q.week) && dow(q.week) === 5 ? q.week : cur;
  const shifts = planWeekShifts(week);
  const explicit = new Set(s.plan.map((c) => c.id));
  const lines = s.posts.filter((p) => p.factoryId === factoryId && p.kind === 'line' && p.active && !p.unmanned).sort((a, b) => a.sort - b.sort);
  return {
    factories: s.factories.map((f) => ({ id: f.id, name: f.name })),
    factoryId, week, thisWeek: cur, today,
    final: !!s.settings.planWeeks[`${factoryId}|${week}`],
    shifts: shifts.map((c) => ({ ...c, weekday: WEEKDAY[dow(c.date)], past: c.date < today })),
    products: s.products.filter((p) => p.active).map((p) => ({ id: p.id, code: p.code, name: p.name, urgent: p.urgent })),
    // 라인 × 제품 → 필요 인원 (`라인id|제품id`, 제품 무관 기본값은 `라인id|`)
    standards: Object.fromEntries(s.standards.filter((x) => lines.some((l) => l.id === x.postId)).map((x) => [`${x.postId}|${x.productId ?? ''}`, x.need])),
    lines: lines.map((post) => ({
      postId: post.id, code: post.code, name: post.name, defaultNeed: post.defaultNeed,
      cells: shifts.map((c) => {
        const pl = effectivePlan(s, post, c.date, c.shift);
        return {
          productId: pl.productId, status: pl.status,
          product: pl.productId ? I.product.get(pl.productId)?.name ?? '(삭제됨)' : '',
          // 그 교대에 직접 적은 계획인지(아니면 앞 계획을 이어받은 것)
          set: explicit.has(`${c.date}|${c.shift}|${post.id}`),
          need: pl.status === 'run' ? standardFor(s, post.id, pl.productId)?.need ?? post.defaultNeed : 0,
        };
      }),
    })),
  };
}

// ───────────── 근무자: 본인 데이터만 ─────────────

/** 지금 이 사람에게 해당하는 근무(새벽에는 어젯밤 야간이 아직 진행 중일 수 있다) */
export function currentDuty(s: State, p: Person, now: number): { date: string; shift: Shift | null } {
  const I = ix(s);
  const { date: today } = seoul(now);
  const yesterday = addDays(today, -1);
  if (now < shiftStartMs(s, today, 'day')) {
    const ab = I.absPD.get(`${p.id}|${yesterday}`);
    if (ab ? ab.shift === 'night' : dutyOn(s, p, yesterday) === 'night') return { date: yesterday, shift: 'night' };
  }
  const ab = I.absPD.get(`${p.id}|${today}`);
  return { date: today, shift: ab ? ab.shift : dutyOn(s, p, today) };
}

export function workerView(s: State, now: number, personId: string) {
  const I = ix(s);
  const p = I.person.get(personId);
  if (!p) return null;
  const { date: todayDate } = seoul(now);
  const { date, shift } = currentDuty(s, p, now);
  const abs = I.absPD.get(`${p.id}|${date}`);
  const asg = I.asgPD.get(`${p.id}|${date}`)?.[0];
  const factoryId = asg?.factoryId ?? abs?.factoryId ?? p.factoryId;
  const confirmed = shift ? I.board.get(boardId(date, shift, factoryId))?.status === 'confirmed' : false;
  const post = asg ? I.post.get(asg.postId) : null;
  const place = (fid: string, postId: string | null) => {
    const po = postId ? I.post.get(postId) : null;
    return { factoryId: fid, factory: I.factory.get(fid)?.name ?? '', code: po?.code ?? '', name: po?.name ?? '' };
  };

  const req = s.requests
    .filter((r) => r.personId === p.id && r.status === 'sent' && Date.parse(r.expiresAt) > now)
    .map((r) => ({ r, ab: s.absences.find((a) => a.id === r.absenceId) }))
    .filter((x) => x.ab)
    .sort((a, b) => (a.r.sentAt < b.r.sentAt ? -1 : 1))[0];

  // 내가 요청을 받았는데 다른 분이 먼저 가기로 한 경우(최근 30분)
  const taken = s.requests.find((r) => {
    if (r.personId !== p.id || r.status !== 'cancelled') return false;
    const a = s.absences.find((x) => x.id === r.absenceId);
    return !!a && a.status === 'resolved' && !!a.resolvedAt && now - Date.parse(a.resolvedAt) < 30 * 60000;
  });

  const cur = monthOf(todayDate);
  const months = [0, -1, -2].map((n) => {
    const m = addMonths(cur, n);
    // 나온 날: 배치가 있으면 그 교대, 없으면 조 편성대로(결근 · 휴무 신고한 날은 뺀다). 반장의 「확정」은 이제 없다
    const duty = daysInMonth(m).filter((d) => d <= todayDate).map((d) => dutyOn(s, p, d)).filter(Boolean);
    return {
      month: m,
      days: duty.length,
      day: duty.filter((x) => x === 'day').length,
      night: duty.filter((x) => x === 'night').length,
      hours: duty.length * s.settings.shiftHours,
      subs: (I.asgPerson.get(p.id) ?? []).filter((a) => monthOf(a.date) === m && a.date <= todayDate && a.source === 'sub').length,
      missed: s.absences.filter((a) => a.personId === p.id && monthOf(a.date) === m).length,
    };
  });

  return {
    me: { id: p.id, name: p.name, lang: p.lang, empNo: p.empNo },
    now: new Date(now).toISOString(),
    today: {
      date, shift,
      times: shift ? shiftTimes(s, shift) : null,
      status: abs ? (abs.kind === 'leave' || abs.kind === 'rest' ? 'leave' : 'absent') : shift ? 'work' : 'off',
      place: confirmed && asg ? place(asg.factoryId, asg.postId) : null,
      factoryId,
      factory: I.factory.get(factoryId)?.name ?? '',
      placed: !shift || abs ? 'none' : confirmed ? (post ? 'post' : 'standby') : 'wait',
      sub: asg?.source === 'sub',
      canReport: !abs && !!shift && now < shiftStartMs(s, date, shift),
      canUndo: !!abs && abs.reportedBy === 'self' && abs.status !== 'resolved',
    },
    request: req ? {
      id: req.r.id, date: req.ab!.date, shift: req.ab!.shift, times: shiftTimes(s, req.ab!.shift),
      place: place(req.ab!.factoryId, req.ab!.postId), expiresAt: req.r.expiresAt,
    } : null,
    takenId: taken?.id ?? null,
    // 오늘 이후의 내 휴무 신청
    leaves: s.leaves.filter((l) => l.personId === p.id && l.date >= todayDate)
      .sort((a, b) => (a.date < b.date ? -1 : 1)).map((l) => ({ id: l.id, date: l.date, status: l.status, kind: l.kind })),
    leaveDays: Array.from({ length: 14 }, (_, i) => {
      const d = addDays(todayDate, i + 1);
      const l = s.leaves.find((x) => x.personId === p.id && x.date === d && x.status !== 'rejected')
        ?? s.leaves.find((x) => x.personId === p.id && x.date === d);
      return { date: d, shift: scheduledShift(s, p, d), leaveId: l?.id ?? null, status: l?.status ?? null };
    }),
    months,
    weekHours: weekHours(s, p, todayDate),
    // 앞으로 7일: 주간 · 야간 · 쉬는 날과 출근할 공장(대체 · 지원 근무면 그 공장)
    week: Array.from({ length: 7 }, (_, i) => {
      const d = addDays(todayDate, i);
      const a = I.asgPD.get(`${p.id}|${d}`)?.[0];
      const ab = I.absPD.get(`${p.id}|${d}`);
      const sched = scheduledShift(s, p, d);
      const leave = !a && !ab && s.leaves.some((l) => l.personId === p.id && l.date === d && l.status === 'approved');
      const duty = a ? a.shift : ab || leave ? null : sched;
      const fid = a?.factoryId ?? p.factoryId;
      return {
        date: d, shift: duty, factoryId: fid, factory: I.factory.get(fid)?.name ?? '',
        status: ab ? (ab.kind === 'leave' || ab.kind === 'rest' ? 'leave' : 'absent') : leave ? 'leave' : duty ? 'work' : 'off',
        sub: a?.source === 'sub' || (!!a && !sched),
        avail: isAvail(s, p.id, d),
        // 원래 쉬는 날에만 「나올 수 있어요」를 눌러 둘 수 있다
        canAvail: !sched && !a && !ab,
      };
    }),
  };
}

// ───────────── 체험(데모) 첫 화면 ─────────────

/** 명단(이름·조·공장·언어, 전화번호 없음)과 그날 체험 배역 */
export function rosterView(s: State, now: number) {
  const I = ix(s);
  const cast = pickDemoCast(s, now);
  const brief = (id: string | null) => {
    const p = id ? I.person.get(id) : null;
    return p ? { id: p.id, name: p.name, crew: p.crew, lang: p.lang, role: p.role, factory: I.factory.get(p.factoryId)?.name ?? '' } : null;
  };
  return {
    cast: {
      date: cast.date, shift: cast.shift, factoryId: cast.factoryId,
      // 관리자가 그 교대의 부서 배치(자동 배치)를 했는지
      placed: deptPlaced(s, cast.date, cast.shift),
      dept: !!cast.dept,
      factory: I.factory.get(cast.factoryId)?.name ?? '',
      worker1: brief(cast.worker1),
      offWorkers: cast.offWorkers.map(brief).filter(Boolean),
    },
    clock: seoul(now).time,
    people: s.people.filter((p) => p.active).map((p) => brief(p.id)!).sort((a, b) => a.name.localeCompare(b.name, 'ko')),
  };
}
