// 화면에 내려 주는 데이터(읽기 전용). 근무자에게는 본인 데이터만 준다.
import type { Person, Shift, State } from '@/lib/types';
import {
  boardId, deptPlaced, dutyOn, effectivePlan, groupMembers, groupNeed, needSet, restRotation, codeNo, dayMark, owedRests, freeCodes, AUTO_REST, groupOfPerson, groupOfPost, groupQuota, GROUPS, PLACE_GROUPS, isAvail, isGrp, isOut, ix, monthWorkDays,
  needOverride, needs, grpId, outInfo, personName, recommend, scheduledShift, standardFor, standbyPeople, weekHours, type Group,
} from '@/lib/engine';
import { crewsOn } from '@/lib/calendar';
import { addDays, addMonths, daysInMonth, dow, isDate, monthOf, planWeekOf, planWeekShifts, seoul, seoulMs } from '@/lib/dates';
import { AVAIL_DAYS, COMPANY_NAME, EXCUSED_LEAVE, GROUP_GENDER, GROUP_LABEL, KIND_SHORT, SHIFT_LABEL, deptShort, WEEKDAY, md } from '@/lib/labels';
import { pickDemoCast } from '@/lib/demo';

const asShift = (v: unknown): Shift | null => (v === 'day' || v === 'night' ? v : null);

function shiftTimes(s: State, shift: Shift) {
  return shift === 'day'
    ? { start: s.settings.dayStart, end: s.settings.nightStart }
    : { start: s.settings.nightStart, end: s.settings.dayStart };
}

export const shiftStartMs = (s: State, date: string, shift: Shift) =>
  seoulMs(date, shift === 'day' ? s.settings.dayStart : s.settings.nightStart);

/**
 * 화면을 열면 처음 보이는 교대: 야간이 기본이다(그날 야간 → 다음 날 주간 순서로 짠다).
 * 새벽(주간 시작 3시간 전까지)에는 아직 진행 중인 전날 야간을 보여 준다. 주간은 버튼으로 고른다.
 */
export function defaultBoard(s: State, now: number): { date: string; shift: Shift } {
  const { date } = seoul(now);
  const prep = 3 * 3600000;
  if (now < shiftStartMs(s, date, 'day') - prep) return { date: addDays(date, -1), shift: 'night' };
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
            id: a.id, personId: a.personId, name: outInfo(s, a.personId).name, empNo: '', crew: '', role: '외부',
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
  // 그 교대 정규 근무자(자리 없음) + 관리자가 부서에 넣어 둔 대체 · 지원 인원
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
      return rosterOf(group, { personId: a.personId, assignmentId: a.id, name: name(a.personId), role: p?.role ?? '외부', out, tag });
    }),
  ].sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || Number(a.out) - Number(b.out) || a.name.localeCompare(b.name, 'ko'));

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
      role: I.person.get(a.personId)?.role ?? '외부', group: GROUP_LABEL[groupOfPost(I.post.get(a.postId)!)],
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
    nextEmpNo: `${prefix}${(nums.length ? Math.max(...nums) : 240000) + 1}`,
    // 명단에서 고를 수 있는 직무코드(아직 아무도 쓰지 않는 번호). 비어 있으면 직무코드를 직접 적는다
    codes: freeCodes(s),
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

  return { month, days, rows };
}

// ───────────── 관리자: 부서별 배치(지원팀이 쓰는 「부서별 근무자 배치」 양식) ─────────────

/**
 * 한 교대의 모든 부서를 한 화면에: 부서 · 구분(남 BOX&운반 / 여 품질검사)별로 필요 인원과 나오는 사람.
 * 필요 인원은 반장이 「인원수」 화면에서 보낸 수다.
 */
export function deptView(s: State, now: number, q: { date?: string; shift?: string }) {
  const I = ix(s);
  const def = defaultBoard(s, now);
  const date = isDate(q.date) ? q.date : def.date;
  const shift = asShift(q.shift) ?? def.shift;
  const times = shiftTimes(s, shift);
  const name = (id: string | null) => personName(s, id);

  const tagRank = (tag: string) => (tag === 'sub' ? 2 : tag ? 1 : 0);
  /** 반장이 보낸 수(구분별). 수가 정해진 구분만 */
  const sentNumbers = (factoryId: string, dt: string, sh: Shift) => PLACE_GROUPS.filter((g) => needSet(s, factoryId, dt, sh, g))
    .map((g) => ({ group: g, label: GROUP_LABEL[g], gender: GROUP_GENDER[g], need: groupNeed(s, factoryId, dt, sh, g) }));
  // 휴무 순번: 같은 부서 · 조 · 구분 안에서 양식 순서(직무코드 번호 순)대로 돈다
  const rot = new Map<string, Map<string, { turn: number; last: boolean; lastRest: string | null }>>();
  const turnOf = (p: Person | undefined) => {
    if (!p) return { turn: 999, restLast: false, lastRest: null as string | null };
    const group = groupOfPerson(p);
    const key = `${p.factoryId}|${p.crew}|${group}`;
    if (!rot.has(key)) rot.set(key, new Map(restRotation(s, p.factoryId, p.crew, group, date).map((x) => [x.person.id, { turn: x.turn, last: x.last, lastRest: x.lastRest }])));
    const x = rot.get(key)!.get(p.id);
    return { turn: x?.turn ?? 999, restLast: !!x?.last, lastRest: x?.lastRest ?? null };
  };
  // 「자동 배치」를 누르기 전에는 그 교대 정규 근무자를 넣지 않고 「나올 사람 N명」으로만 보여 준다
  const placed = deptPlaced(s, date, shift);
  const depts = s.factories.map((f) => {
    const abs = s.absences.filter((a) => a.date === date && a.shift === shift && a.factoryId === f.id);
    const rows = needs(s, f.id, date, shift);
    // 반장 · OP 는 변동이 없어 배치 화면과 합계에서 뺀다
    const groups = PLACE_GROUPS.map((group) => {
      const m = groupMembers(s, f.id, date, shift, group);
      // 반장이 보냈거나 관리자가 정한 수가 있을 때만 필요 인원이 있다. 정원(티오)은 필요 인원으로 쓰지 않는다
      const set = needSet(s, f.id, date, shift, group);
      const need = set ? groupNeed(s, f.id, date, shift, group) : 0;
      const people = [
        ...m.assigned.map((a) => {
          const line = isGrp(a.postId) ? '' : I.post.get(a.postId)?.code ?? '';
          if (isOut(a.personId)) {
            const info = outInfo(s, a.personId);
            return { key: a.id, personId: a.personId, assignmentId: a.id, name: info.name, company: info.agency?.name ?? '', crew: '', from: '', tag: 'out', line, out: true, monthDays: 0, gender: '', ...turnOf(undefined) };
          }
          const p = I.person.get(a.personId);
          // 대체 = 쉬는 날 나온 사람, 지원 = 다른 부서 · 다른 구분에서 온 사람
          const tag = a.source === 'sub' ? 'sub' : p && (p.factoryId !== f.id || (isGrp(a.postId) && groupOfPerson(p) !== group)) ? 'support' : '';
          return {
            key: a.id, personId: a.personId, assignmentId: a.id, name: p?.name ?? '(삭제됨)', company: p?.affiliation ?? '', crew: p?.crew ?? '',
            // 다른 부서에서 지원 온 사람은 어느 부서 사람인지 짧게 붙인다(생산2팀 → 2)
            from: tag === 'support' && p && p.factoryId !== f.id ? deptShort(I.factory.get(p.factoryId)?.name ?? '') : '',
            tag, line, out: false, monthDays: p ? monthWorkDays(s, p, date) : 0, gender: p?.gender ?? '', ...turnOf(p),
          };
        }),
        // 반장이 수를 보낸(또는 관리자가 정한) 곳만 배치한다. 아직 안 보낸 곳은 자동 배치를 눌러도 비워 둔다
        ...(placed && set ? m.standby : []).map((p) => ({
          key: p.id, personId: p.id, assignmentId: null as string | null, name: p.name, company: p.affiliation, crew: p.crew as string,
          from: '', tag: '', line: '', out: false, monthDays: monthWorkDays(s, p, date), gender: p.gender as string, ...turnOf(p),
        })),
      // 원래 조 사람 → 지원 온 사람 → 대체 근무(쉬는 날 요청을 수락한 사람) 순서: 대체 근무자는 「+」 빈칸이 있던 맨 끝 자리에 들어간다
      ].sort((a, b) => Number(a.out) - Number(b.out) || tagRank(a.tag) - tagRank(b.tag) || a.name.localeCompare(b.name, 'ko'));
      const mine = abs.filter((a) => {
        if (a.kind === 'short') return a.postId === grpId(f.id, group);
        const p = I.person.get(a.personId);
        const post = a.postId ? I.post.get(a.postId) : null;
        return post ? groupOfPost(post) === group : p ? groupOfPerson(p) === group : false;
      });
      return {
        group, label: GROUP_LABEL[group], gender: GROUP_GENDER[group],
        // 반장이 새로 보내 바뀐 수인지(관리자가 아직 안 봄)
        fresh: !!s.settings.sentNeed?.[`${date}|${shift}|${f.id}`]?.fresh?.includes(group),
        // base = 그 교대에 따로 정하지 않았을 때의 값(정원이 있으면 정원, 없으면 라인 합계)
        need, base: groupQuota(s, f.id, group) ?? rows.filter((r) => groupOfPost(r.post) === group).reduce((n, r) => n + r.need, 0),
        quota: groupQuota(s, f.id, group) !== undefined,
        overridden: needOverride(s, date, shift, grpId(f.id, group)) !== undefined,
        set, count: people.length, diff: set ? people.length - need : 0, people, expected: m.count,
        // 자동 배치가 필요 인원에 맞추려고 쉬게 한 사람(티오 중 뽑히지 않은 사람)은 배치 화면에 보여 주지 않는다
        absent: mine.filter((a) => a.kind !== 'short' && a.reason !== AUTO_REST).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).map((a) => ({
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
      // 그 교대가 원래 근무인데 휴무가 된 사람(회사가 준 휴무 · 자동 배치로 쉬게 된 사람 · 승인된 휴무). 엑셀 양식의 「기타 내용」에 적는다
      rested: abs.filter((a) => (a.kind === 'rest' || a.kind === 'leave') && a.personId && I.person.has(a.personId))
        .map((a) => name(a.personId)).sort((a, b) => a.localeCompare(b, 'ko')),
      status: I.board.get(boardId(date, shift, f.id))?.status ?? 'draft', groups,
    };
  });

  const all = depts.flatMap((d) => d.groups);
  const need = all.reduce((n, g) => n + g.need, 0);
  const present = all.reduce((n, g) => n + g.count, 0);
  return {
    date, shift, times, today: seoul(now).date, nowIso: new Date(now).toISOString(), clock: seoul(now).time,
    weekday: WEEKDAY[dow(date)],
    placed, expected: all.reduce((n, g) => n + g.expected, 0),
    // unset = 필요 인원이 아직 정해지지 않은 구분 수(need · short · spare 는 정해진 곳만 센다)
    summary: {
      need, present, short: all.reduce((n, g) => n + Math.max(0, -g.diff), 0), spare: all.reduce((n, g) => n + Math.max(0, g.diff), 0),
      unset: all.filter((g) => !g.set).length, groups: all.length,
    },
    depts,
    // 엑셀 양식 맨 아래 공지사항(따로 정해 두지 않았으면 화면에서 기본 두 줄을 쓴다)
    notice: s.settings.formNotice ?? null,
    // 반장이 보낸 필요 인원(부서별): 보낸 시각과, 관리자가 아직 안 본 새 수인지(fresh). 아직 안 보낸 부서는 at 이 null
    sent: s.factories.map((f) => {
      const x = s.settings.sentNeed?.[`${date}|${shift}|${f.id}`];
      return { factoryId: f.id, factory: f.name, at: x?.at ?? null, fresh: !!x?.unseen, needs: x ? sentNumbers(f.id, date, shift) : [] };
    }),
    // 근로자가 이 날 · 이 교대에 대체 근무를 신청해 둔 사람(쉬는 날이고 아직 일이 잡히지 않은 사람만). 사람 찾기에서 먼저 나온다
    availPeople: s.people.filter((p) => p.active && isAvail(s, p.id, date, shift) && !scheduledShift(s, p, date)
      && !I.asgPD.get(`${p.id}|${date}`)?.length && !I.absPD.get(`${p.id}|${date}`) && PLACE_GROUPS.includes(groupOfPerson(p)))
      .map((p) => ({ personId: p.id, name: p.name, factory: I.factory.get(p.factoryId)?.name ?? '', crew: p.crew, group: groupOfPerson(p), gender: GROUP_GENDER[groupOfPerson(p)] }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    // 이 교대에 회사 사정으로 쉬게 된 사람과, 그 사람이 휴무 공지를 확인했는지
    // 관리자가 이 교대를 「확정」한 시각(아직이면 null)과 그때 알린 사람 수, 휴무 순번에 근태 평가를 반영하는 중인지
    confirmedAt: s.settings.deptConfirm?.[`${date}|${shift}`]?.at ?? null,
    confirmedCount: Object.keys(s.settings.deptConfirm?.[`${date}|${shift}`]?.placed ?? {}).length,
    evalRotation: !!s.settings.evalRotation,
    restNotices: s.absences.filter((a) => a.date === date && a.shift === shift && a.kind === 'rest' && a.personId && I.person.has(a.personId))
      .map((a) => ({
        personId: a.personId, name: I.person.get(a.personId)!.name, factory: I.factory.get(a.factoryId)?.name ?? '',
        seen: !!(s.settings.notices ?? []).find((n) => n.personId === a.personId && n.date === date && n.shift === shift && n.kind === 'rest')?.seenAt,
      })).sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    pendingLeaves: alertsView(s, now).total,
  };
}

// ───────────── 반장: 필요 인원 보내기 ─────────────

/**
 * 반장이 한 번에 짜는 짝: 그날 야간 → 다음 날 주간(예: 12/31 야간, 1/1 주간).
 * 그 짝의 필요 인원(지금 관리자 화면에 들어가 있는 수)과 반장이 보낸 기록. date 는 야간의 날짜이다.
 */
export function needView(s: State, now: number, q: { factoryId?: string; date?: string }) {
  const def = defaultBoard(s, now);
  const date = isDate(q.date) ? q.date : def.date;
  const factory = ix(s).factory.get(q.factoryId ?? '') ?? s.factories[0];
  return {
    factoryId: factory.id, factory: factory.name, date,
    factories: s.factories.map((f) => ({ id: f.id, name: f.name })),
    // 야간은 그 날짜, 주간은 다음 날짜
    shifts: ([{ shift: 'night', date }, { shift: 'day', date: addDays(date, 1) }] as { shift: Shift; date: string }[]).map(({ shift, date: on }) => ({
      shift, date: on, times: shiftTimes(s, shift), placed: deptPlaced(s, on, shift),
      sentAt: s.settings.sentNeed?.[`${on}|${shift}|${factory.id}`]?.at ?? null,
      // 아직 정해지지 않은 수는 null (정원을 채워 보여 주지 않는다)
      groups: PLACE_GROUPS.map((group) => ({
        group, label: GROUP_LABEL[group], gender: GROUP_GENDER[group],
        need: needSet(s, factory.id, on, shift, group) ? groupNeed(s, factory.id, on, shift, group) : null,
      })),
    })),
  };
}

// ───────────── 관리자: 휴무 순번(근태 평가 표에 함께 보여 준다) ─────────────

/**
 * 인원이 남는 날 누가 쉴 차례인지: 부서 · 조 · 구분별로 양식 순서(직무코드 번호 순)대로 세우고,
 * 지난번에 누구까지 쉬었는지(last)와 다음 차례(next)를 알려 준다.
 * owed = 회사 사정으로 쉬고 아직 대체근무로 갚지 않은 횟수(대체근무를 먼저 나올 사람).
 */
export function restView(s: State, now: number) {
  const today = seoul(now).date;
  const crews = [...new Set(s.people.filter((p) => p.active).map((p) => p.crew))].sort();
  return {
    today,
    factories: s.factories.map((f) => ({ id: f.id, name: f.name })),
    units: s.factories.flatMap((f) => crews.flatMap((crew) => PLACE_GROUPS.map((group) => {
      const list = restRotation(s, f.id, crew, group, today);
      return {
        factoryId: f.id, factory: f.name, crew, group, label: GROUP_LABEL[group], gender: GROUP_GENDER[group],
        people: list.map((x) => ({
          id: x.person.id, name: x.person.name, empNo: x.person.empNo, lastRest: x.lastRest, rests: x.rests,
          last: x.last, next: x.turn === 0 && list.length > 1, owed: owedRests(s, x.person.id, addDays(today, 1)).length,
        })),
      };
    }))).filter((u) => u.people.length > 0),
  };
}

// ───────────── 관리자: 근태 평가 ─────────────

/**
 * 한 달 동안 누가 잘 나왔는지: 예정 근무일 · 실제 근무 · 결근/병가 · 휴무 · 대체 근무와 요청 응답.
 * 경조사로 쉰 날과 회사가 준 휴무만 출근율 계산에서 뺀다(병원 휴무는 빼지 않는다). 조퇴 · 지각은 보여 주지 않는다.
 */
export function evalView(s: State, now: number, q: { month?: string }) {
  const I = ix(s);
  const today = seoul(now).date;
  const month = q.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month) ? q.month : monthOf(today);
  const allDays = daysInMonth(month);
  const days = allDays.filter((d) => d <= today);
  const absIn = s.absences.filter((a) => monthOf(a.date) === month && a.personId);
  const reqIn = s.requests.map((r) => ({ r, ab: s.absences.find((a) => a.id === r.absenceId) })).filter((x) => x.ab && monthOf(x.ab.date) === month);
  // 휴무 순번(지금 기준): 같은 부서 · 조 · 구분 안에서 양식 순서(직무코드 번호 순). 지난번에 누구까지 쉬었는지와 다음 차례
  const turn = new Map(restView(s, now).units.flatMap((u) => u.people.map((x, i) => [x.id, { no: i + 1, last: x.last, next: x.next, lastRest: x.lastRest, owed: x.owed }] as const)));
  const groupOrder: Record<string, number> = { M: 0, W: 1, F: 2 };
  // 반장 · OP 는 변동이 없어 근태 평가에 넣지 않는다(배치 · 휴무 순번과 같다)
  const rows = s.people.filter((p) => p.active && PLACE_GROUPS.includes(groupOfPerson(p))).map((p) => {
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
    // 휴무는 신청 사유로 나눈다: 경조사만 출근율에서 빼는 휴무
    const leaves = mine.filter((a) => a.kind === 'leave');
    const excused = leaves.filter((a) => EXCUSED_LEAVE.includes(s.leaves.find((l) => l.personId === p.id && l.date === a.date && l.status === 'approved')?.kind ?? '')).length;
    const rest = n('rest');
    const leaveOther = leaves.length - excused;
    // 날짜 칸(「교대 근무표」 양식 모양): 그 달 1일부터 말일까지 하루에 한 칸.
    //  D 주간 · N 야간(근무일), +D · +N 쉬는 날에 나온 대체 근무, 쉬는 것은 개(개인 사정) · 휴(회사 사정) · 경(경조사) 세 가지, 원래 쉬는 날은 빈칸.
    //  지난 날은 기록대로, 앞날은 근무표와 이미 정해진 휴무 · 대체 근무대로 나온다
    const cells = allDays.map((d) => dayMark(s, p, d));
    const req = reqIn.filter((x) => x.r.personId === p.id);
    const accepted = req.filter((x) => x.r.status === 'accepted').length;
    const refused = req.filter((x) => x.r.status === 'declined').length;
    const silent = req.filter((x) => x.r.status === 'expired').length;
    const denom = scheduled - excused - rest;
    const missed = n('absent') + n('sick') + leaveOther;
    return {
      id: p.id, empNo: p.empNo, name: p.name, company: p.affiliation, factory: I.factory.get(p.factoryId)?.name ?? '', crew: p.crew, role: p.role,
      // 구분(남 BOX&운반 · 여 품질검사)과 휴무 순번
      group: groupOfPerson(p), groupLabel: GROUP_LABEL[groupOfPerson(p)], turn: turn.get(p.id) ?? null,
      gender: p.gender, cells,
      scheduled, worked, extra, absent: n('absent'), sick: n('sick'), leave: leaveOther, excused, rest,
      asked: accepted + refused + silent, accepted, refused, silent,
      // 출근율: 경조사 휴무와 회사가 준 휴무만 뺀 예정 근무일 중 실제로 나온 비율
      rate: denom > 0 ? Math.round(((denom - missed) / denom) * 100) : null,
    };
  });
  // 「교대 근무표」 양식에 적힌 순서: 부서 → 조 → 남(M) · 여(W) → 직무코드 번호.
  // 휴무 순번도 이 순서로 돌아서 「지난번」 바로 아래가 「다음」이다. 직무코드가 없는 사람은 구분(남 · 여) → 이름 순서
  const fOrder = new Map(s.factories.map((f, i) => [f.name, i]));
  const sexOf = (r: { empNo: string; group: string }) => {
    const m = r.empNo.trim().match(/^.+-[ABC]([MW])\d+$/i);
    return m ? (m[1].toUpperCase() === 'M' ? 0 : 1) : groupOrder[r.group];
  };
  rows.sort((a, b) => (fOrder.get(a.factory) ?? 99) - (fOrder.get(b.factory) ?? 99) || a.crew.localeCompare(b.crew)
    || sexOf(a) - sexOf(b) || codeNo(a.empNo) - codeNo(b.empNo) || a.name.localeCompare(b.name, 'ko'));
  return { month, today, thisMonth: monthOf(today), evalRotation: !!s.settings.evalRotation, days: allDays.map((d) => ({ date: d, day: +d.slice(8), dow: dow(d) })), rows };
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
  /** 하루의 내 일정: 주간 · 야간 · 쉬는 날, 출근할 공장(대체 · 지원 근무면 그 공장), 대체 근무 신청 여부 */
  const dayInfo = (d: string) => {
    const a = I.asgPD.get(`${p.id}|${d}`)?.[0];
    const ab = I.absPD.get(`${p.id}|${d}`);
    const sched = scheduledShift(s, p, d);
    const leave = !a && !ab && s.leaves.some((l) => l.personId === p.id && l.date === d && l.status === 'approved');
    const duty = a ? a.shift : ab || leave ? null : sched;
    const fid = a?.factoryId ?? p.factoryId;
    // 내 휴무 신청(반려된 것보다 대기 · 승인을 먼저)
    const lv = s.leaves.find((x) => x.personId === p.id && x.date === d && x.status !== 'rejected') ?? s.leaves.find((x) => x.personId === p.id && x.date === d);
    return {
      date: d, shift: duty, factoryId: fid, factory: I.factory.get(fid)?.name ?? '',
      status: ab ? (ab.kind === 'leave' || ab.kind === 'rest' ? 'leave' : 'absent') : leave ? 'leave' : duty ? 'work' : 'off',
      // 원래 근무일인지(그 교대), 회사 사정으로 쉬게 된 날인지
      sched, companyRest: ab?.kind === 'rest',
      // 쉬는 이유: 개(개인 사정) · 휴(회사 사정) · 경(경조사). 근태 평가 표와 같은 값
      mark: dayMark(s, p, d),
      leaveId: lv?.id ?? null, leaveStatus: lv?.status ?? null,
      // 근무일(내일부터 한 달)에만 휴무를 신청할 수 있다. 이미 신청했거나 빠지기로 된 날은 안 된다
      canLeave: !!sched && !ab && d > todayDate && d <= addDays(todayDate, AVAIL_DAYS) && (!lv || lv.status === 'rejected'),
      sub: a?.source === 'sub' || (!!a && !sched),
      // 대체 근무를 신청해 둔 날인지(교대별)
      avail: isAvail(s, p.id, d), availDay: isAvail(s, p.id, d, 'day'), availNight: isAvail(s, p.id, d, 'night'),
      // 원래 쉬는 날에만 대체 근무를 신청할 수 있다
      canAvail: !sched && !a && !ab,
    };
  };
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
    // 이름 옆에 보여 주는 소속 회사 · 근무 부서 · 조
    me: { id: p.id, name: p.name, lang: p.lang, empNo: p.empNo, company: p.affiliation ?? '', factoryId: p.factoryId, factory: I.factory.get(p.factoryId)?.name ?? '', crew: p.crew },
    now: new Date(now).toISOString(),
    today: {
      date, shift,
      times: shift ? shiftTimes(s, shift) : null,
      status: abs ? (abs.kind === 'leave' || abs.kind === 'rest' ? 'leave' : 'absent') : shift ? 'work' : 'off',
      companyRest: abs?.kind === 'rest',
      mark: dayMark(s, p, date),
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
    // 아직 확인하지 않은 일정 변동 알림(회사 사정 휴무, 다시 나오는 날, 쉬는 날 근무, 대체 근무 취소). 지난 날짜 것은 보여 주지 않는다
    notices: (s.settings.notices ?? []).filter((n) => n.personId === p.id && !n.seenAt && n.date >= addDays(todayDate, -1))
      .sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at))
      .map((n) => ({
        id: n.id, kind: n.kind, date: n.date, shift: n.shift, times: shiftTimes(s, n.shift),
        factoryId: n.factoryId ?? null, factory: n.factoryId ? I.factory.get(n.factoryId)?.name ?? '' : '',
      })),
    // 오늘 이후의 내 휴무 신청
    leaves: s.leaves.filter((l) => l.personId === p.id && l.date >= todayDate)
      .sort((a, b) => (a.date < b.date ? -1 : 1)).map((l) => ({ id: l.id, date: l.date, status: l.status, kind: l.kind })),
    months,
    weekHours: weekHours(s, p, todayDate),
    // 앞으로 1주 근무표(메인 화면)와 앞으로 한 달 달력(한 달 근무표 창): 야간 · 주간 · 쉬는 날과 출근할 공장
    week: Array.from({ length: 7 }, (_, i) => dayInfo(addDays(todayDate, i))),
    cal: Array.from({ length: AVAIL_DAYS + 1 }, (_, i) => dayInfo(addDays(todayDate, i))),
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
