// 업무 흐름 — 상태(State)를 바꾸는 동작들. 저장·화면과는 무관하다.
// 배치 확정, 직접 고치기, 5.6 결근 처리, 대체 요청·응답·만료, 5.8 휴무.
import type {
  Absence, AbsenceKind, Assignment, AssignSource, Board, Crew, LeaveRequest, Message, Person, Shift, State, SubRequest,
} from './types';
import {
  boardId, cannotWorkExtra, deptPlaced, dutyOn, effectivePlan, filledAt, monthWorkDays, groupMembers, groupNeed, groupOfPerson, groupOfPost, grpId, grpInfo, isGrp, isOut, ix, mkAssignment, needRow, needs,
  outGender, outId, outInfo, planAssign, recommendAgency, scheduledShift, standbyPeople, touch, uid, unavailable, type Group,
} from './engine';
import { addDays, iso, seoulMs } from './dates';
import { GROUP_LABEL, KIND_LABEL, SHIFT_LABEL, md } from './labels';

export class FlowError extends Error {}

const MAX_MESSAGES = 500;

export function notify(s: State, personId: string | null, body: string, channel: Message['channel'], now: number) {
  s.messages.push({ id: uid('ms'), personId, body, channel, at: iso(now) });
  if (s.messages.length > MAX_MESSAGES) s.messages.splice(0, s.messages.length - MAX_MESSAGES);
}

export function getBoard(s: State, date: string, shift: Shift, factoryId: string): Board {
  const id = boardId(date, shift, factoryId);
  let b = ix(s).board.get(id);
  if (!b) {
    b = { id, date, shift, factoryId, status: 'draft', stoppedPostIds: [] };
    s.boards.push(b);
    touch(s);
  }
  return b;
}

// ───────────── 근무 이력(experience) ─────────────

function countExp(s: State, a: Assignment, sign: 1 | -1) {
  const I = ix(s);
  const p = I.person.get(a.personId);
  const post = I.post.get(a.postId);
  if (!p || !post) return;
  p.experience[post.id] = Math.max(0, (p.experience[post.id] ?? 0) + sign);
  const productId = effectivePlan(s, post, a.date, a.shift).productId;
  if (productId) p.productExperience[productId] = Math.max(0, (p.productExperience[productId] ?? 0) + sign);
  if (sign > 0) p.lastPostId = post.id;
  a.counted = sign > 0;
}

/** 배치를 넣는다. 한 사람이 같은 날 두 자리에 들어가지 못하게 막는다. */
function addAsg(s: State, a: Assignment) {
  const I = ix(s);
  if (I.asgPD.get(`${a.personId}|${a.date}`)?.length) {
    throw new FlowError('이미 같은 날 다른 자리에 배치된 사람입니다.');
  }
  s.assignments.push(a);
  touch(s);
  if (ix(s).board.get(boardId(a.date, a.shift, a.factoryId))?.status === 'confirmed') countExp(s, a, 1);
}

function delAsg(s: State, id: string) {
  const i = s.assignments.findIndex((a) => a.id === id);
  if (i < 0) return;
  const a = s.assignments[i];
  if (a.counted) countExp(s, a, -1);
  s.assignments.splice(i, 1);
  touch(s);
}

function rowFor(s: State, factoryId: string, date: string, shift: Shift, postId: string) {
  const row = needRow(s, factoryId, date, shift, postId);
  if (!row) throw new FlowError('없는 자리입니다.');
  return row;
}

function person(s: State, id: string): Person {
  const p = ix(s).person.get(id);
  if (!p) throw new FlowError('없는 근무자입니다.');
  return p;
}

// ───────────── 생산계획 ─────────────

export function setPlan(
  s: State, o: { date: string; shift: Shift; postId: string; productId: string | null; status: 'run' | 'off' | 'unmanned' },
) {
  const I = ix(s);
  if (!I.post.get(o.postId)) throw new FlowError('없는 라인입니다.');
  if (o.productId && !I.product.get(o.productId)) throw new FlowError('제품 마스터에 없는 제품입니다.');
  const id = `${o.date}|${o.shift}|${o.postId}`;
  const cell = s.plan.find((c) => c.id === id);
  if (cell) { cell.productId = o.productId; cell.status = o.status; }
  else s.plan.push({ id, ...o });
  touch(s);
}

// ───────────── 5.5 자동 배치 · 확정 ─────────────

export function autoAssign(s: State, factoryId: string, date: string, shift: Shift, now: number) {
  const board = getBoard(s, date, shift, factoryId);
  const plan = planAssign(s, factoryId, date, shift, now);
  for (const a of plan.remove) delAsg(s, a.id);
  for (const a of plan.add) addAsg(s, a);
  // 배치 전에 들어온 결근은 이번 자동 배치에 반영됐다.
  for (const ab of s.absences) {
    if (ab.status === 'pre-board' && ab.date === date && ab.shift === shift && ab.factoryId === factoryId) {
      ab.status = 'not-needed';
    }
  }
  touch(s);
  return { board, placed: plan.add.length, removed: plan.remove.length, standby: plan.standby.length, vacancies: plan.vacancies };
}

export function confirmBoard(s: State, factoryId: string, date: string, shift: Shift, now: number) {
  const board = getBoard(s, date, shift, factoryId);
  const was = board.status;
  board.status = 'confirmed';
  const I = ix(s);
  const list = I.asgBoard.get(board.id) ?? [];
  for (const a of list) {
    if (!a.counted) countExp(s, a, 1);
    if (was !== 'confirmed' && !isOut(a.personId)) {
      const post = I.post.get(a.postId);
      notify(s, a.personId, `오늘 근무: ${date} ${SHIFT_LABEL[shift]} · ${post?.code ?? ''} ${post?.name ?? ''}`, 'push', now);
    }
  }
  touch(s);
  return board;
}

// ───────────── 직접 고치기 (잠금) ─────────────

/** 빈자리에 사람을 직접 넣는다. 같은 배치표의 다른 자리에 있던 사람이면 옮긴다. */
export function placeManual(
  s: State, o: { factoryId: string; date: string; shift: Shift; postId: string; personId: string }, now: number,
) {
  const p = person(s, o.personId);
  if (!p.active) throw new FlowError('퇴사 처리된 근무자입니다.');
  const row = rowFor(s, o.factoryId, o.date, o.shift, o.postId);
  if (p.gender === 'M' && groupOfPost(row.post) === 'W') throw new FlowError('남자는 품질검사에 넣지 않습니다.');
  getBoard(s, o.date, o.shift, o.factoryId);
  const cur = ix(s).asgPD.get(`${p.id}|${o.date}`)?.[0];
  let source: AssignSource = 'manual';
  if (cur) {
    if (cur.shift !== o.shift || cur.factoryId !== o.factoryId) throw new FlowError('이미 같은 날 다른 배치표에 들어가 있습니다.');
    if (cur.postId === o.postId) return cur;
    delAsg(s, cur.id);
    source = 'move';
  } else if (scheduledShift(s, p, o.date) === o.shift) {
    source = 'move'; // 대기 인원 이동(다른 부서에서 지원 온 경우 포함)
  } else if (isGrp(o.postId)) {
    source = 'sub'; // 쉬는 사람을 부서에 넣음 = 대체 근무
  }
  const a = mkAssignment(s, row, p, o.date, o.shift, source, true, '직접 배치', now);
  addAsg(s, a);
  return a;
}

/** 이름 칸 → 다른 사람으로 바꾸기. 다른 자리 사람을 고르면 두 사람을 맞바꾼다. */
export function replaceAssignment(s: State, assignmentId: string, newPersonId: string, now: number) {
  const a = s.assignments.find((x) => x.id === assignmentId);
  if (!a) throw new FlowError('없는 배치입니다.');
  if (a.personId === newPersonId) return;
  const np = person(s, newPersonId);
  if (!np.active) throw new FlowError('퇴사 처리된 근무자입니다.');
  const old = ix(s).person.get(a.personId);
  const other = ix(s).asgPD.get(`${np.id}|${a.date}`)?.[0];
  const rowA = rowFor(s, a.factoryId, a.date, a.shift, a.postId);
  if (other) {
    if (other.shift !== a.shift || other.factoryId !== a.factoryId) throw new FlowError('이미 같은 날 다른 배치표에 들어가 있습니다.');
    if (!old) throw new FlowError('아웃소싱 자리는 맞바꿀 수 없습니다. 자리에 없는 사람을 고르거나 먼저 빼 주세요.');
    const rowB = rowFor(s, other.factoryId, other.date, other.shift, other.postId);
    delAsg(s, a.id);
    delAsg(s, other.id);
    addAsg(s, mkAssignment(s, rowA, np, a.date, a.shift, 'manual', true, '맞바꿈', now));
    addAsg(s, mkAssignment(s, rowB, old, a.date, a.shift, 'manual', true, '맞바꿈', now));
  } else {
    delAsg(s, a.id);
    addAsg(s, mkAssignment(s, rowA, np, a.date, a.shift, 'manual', true, '직접 배치', now));
  }
}

/** 자리에서 빼서 대기로 돌린다. */
export function unassign(s: State, assignmentId: string) {
  delAsg(s, assignmentId);
}

// ───────────── 라인 배치(반장) ─────────────
// 순서: 관리자가 먼저 부서별로 사람을 정하고, 반장은 그 명단 안에서만 라인을 정한다.
// 사람이 모자라면 관리자가 「배치」에서 채운다(반장은 명단 밖의 사람을 넣지 못한다).

/** 관리자가 준 명단의 사람을 라인(자리)에 세운다. 다른 라인에 있던 사람이면 옮긴다. */
export function toLine(
  s: State, o: { factoryId: string; date: string; shift: Shift; postId: string; personId: string }, now: number,
) {
  if (isGrp(o.postId)) throw new FlowError('라인을 골라 주세요.');
  if (!deptPlaced(s, o.date, o.shift)) throw new FlowError('관리자가 아직 이 교대의 부서 배치를 하지 않았습니다.');
  const row = rowFor(s, o.factoryId, o.date, o.shift, o.postId);
  if (row.status === 'off') throw new FlowError('접어 둔 라인입니다. 먼저 펼쳐 주세요.');
  const cur = ix(s).asgPD.get(`${o.personId}|${o.date}`)?.[0];
  const here = !!cur && cur.shift === o.shift && cur.factoryId === o.factoryId;
  const p = isOut(o.personId) ? null : person(s, o.personId);
  // BOX&운반은 남녀 모두, 품질검사(라인)는 여자만
  if ((p ? p.gender : outInfo(s, o.personId).gender) === 'M' && groupOfPost(row.post) === 'W') throw new FlowError('남자는 품질검사에 넣지 않습니다.');
  // 명단 = 이 배치표에 이미 있는 사람(라인이든 부서든) + 그 교대 정규 근무자 가운데 자리 없는 사람
  const waiting = !!p && !cur && standbyPeople(s, o.factoryId, o.date, o.shift).some((x) => x.id === p.id);
  if (!here && !waiting) throw new FlowError('관리자가 준 명단에 없는 사람입니다. 사람이 더 필요하면 관리자에게 요청하세요.');
  if (cur?.postId === o.postId) return cur;
  getBoard(s, o.date, o.shift, o.factoryId);
  if (cur) delAsg(s, cur.id);
  // 대체 · 지원 · 아웃소싱 표시는 라인에 들어가도 그대로 둔다
  const a: Assignment = p
    ? mkAssignment(s, row, p, o.date, o.shift, cur && cur.source !== 'auto' ? cur.source : 'manual', true, '반장 배치', now)
    : { ...cur!, id: uid('as'), postId: o.postId, flags: [], counted: false, createdAt: iso(now) };
  addAsg(s, a);
  // 그 라인에서 빠진 사람의 자리가 다 찼으면 닫는다
  const ab = openAt(s, o, o.postId);
  if (ab && filledAt(s, o.factoryId, o.date, o.shift, o.postId) >= row.need) {
    resolve(s, ab, { id: o.personId, name: p?.name ?? outInfo(s, o.personId).name }, now);
  }
  return a;
}

/** 라인에서 빼서 명단(라인 미정)으로 돌린다. 관리자가 넣어 준 대체 · 지원 · 아웃소싱 인원은 부서에 그대로 남는다. */
export function offLine(s: State, assignmentId: string) {
  const a = s.assignments.find((x) => x.id === assignmentId);
  if (!a) throw new FlowError('없는 배치입니다.');
  if (isGrp(a.postId)) return;
  const p = ix(s).person.get(a.personId);
  delAsg(s, a.id);
  if (!p && !isOut(a.personId)) return;
  if (p && (!p.active || standbyPeople(s, a.factoryId, a.date, a.shift).some((x) => x.id === p.id))) return; // 그 교대 정규 근무자는 명단에 그대로 있다
  const group: Group = p ? groupOfPerson(p) : outInfo(s, a.personId).gender === 'F' ? 'W' : 'M';
  addAsg(s, { ...a, id: uid('as'), postId: grpId(a.factoryId, group), flags: [], counted: false });
}

/**
 * 라인 접기 · 펼치기(반장). 접은 라인은 그 교대에 쓰지 않는 라인(쉼)이 되어 필요 인원에서 빠지고,
 * 그 라인에 있던 사람은 명단(라인 미정)으로 돌아간다. 제품은 그대로 기억해 두었다가 펼치면 다시 쓴다.
 * 같은 교대(주간 · 야간)의 다음 날에도 접힌 채로 이어진다.
 */
export function foldLine(s: State, o: { date: string; shift: Shift; postId: string; fold: boolean }) {
  const post = ix(s).post.get(o.postId);
  if (!post || post.kind !== 'line') throw new FlowError('라인만 접을 수 있습니다.');
  const pl = effectivePlan(s, post, o.date, o.shift);
  if (pl.status === 'unmanned') throw new FlowError('무인 라인은 접을 수 없습니다.');
  if (o.fold) {
    const on = s.assignments.filter((a) => a.postId === post.id && a.date === o.date && a.shift === o.shift);
    for (const a of on) offLine(s, a.id);
  }
  setPlan(s, { date: o.date, shift: o.shift, postId: post.id, productId: pl.productId, status: o.fold ? 'off' : 'run' });
}

// ───────────── 5.6 결근 처리 ─────────────

export function reportAbsence(
  s: State,
  o: { personId: string; date: string; shift: Shift; kind: AbsenceKind; reportedBy: Absence['reportedBy']; reason?: string },
  now: number,
): Absence | null {
  const I = ix(s);
  const p = person(s, o.personId);
  // 같은 사람·날짜 중복 신고는 무시
  if (I.absPD.has(`${p.id}|${o.date}`)) return null;
  const cur = I.asgPD.get(`${p.id}|${o.date}`)?.[0];
  const shift = cur?.shift ?? o.shift;
  const factoryId = cur?.factoryId ?? p.factoryId;

  // 그 사람의 배치를 지우고 복구용으로 보관한다.
  const restore = cur ? { ...cur, flags: [...cur.flags] } : null;
  if (cur) delAsg(s, cur.id);

  // 빠진 자리: 라인에 서 있었으면 그 라인, 아니면 그 사람의 부서 · 구분(라인은 반장이 정한다)
  const onLine = !!cur && !isGrp(cur.postId);
  const slotId = cur ? cur.postId : grpId(factoryId, groupOfPerson(p));
  const ab: Absence = {
    id: uid('ab'), date: o.date, shift, factoryId, personId: p.id, postId: onLine ? slotId : null,
    kind: o.kind, reportedBy: o.reportedBy, reason: o.reason ?? '', status: 'not-needed',
    resolvedPersonId: null, round: 0, restore, createdAt: iso(now), resolvedAt: null,
  };
  s.absences.push(ab);
  touch(s); // 이제 이 사람은 그 교대에 나와 있는 사람에서 빠진다
  const row = needRow(s, factoryId, o.date, shift, slotId);
  if (row && filledAt(s, factoryId, o.date, shift, slotId) < row.need) {
    ab.status = 'decided'; // 인원이 모자라 대신 설 사람이 필요하다
    ab.postId = slotId;
  }
  const post = onLine ? ix(s).post.get(slotId) : null;
  const what = o.kind === 'rest' ? '휴무 부여' : `${KIND_LABEL[o.kind]} 신고`;
  notify(s, null, `${p.name} ${what} · ${o.date} ${SHIFT_LABEL[shift]}${post ? ` · ${post.code}` : ''}`, 'admin', now);
  return ab;
}

/** 인원이 남는 날 쉬게 한다(회사가 준 휴무). 근태 평가에서 빠진 날로 세지 않는다. */
export function giveRest(s: State, o: { personId: string; date: string; shift: Shift }, now: number) {
  const ab = reportAbsence(s, { ...o, kind: 'rest', reportedBy: 'support', reason: '인원 여유' }, now);
  if (!ab) throw new FlowError('이미 그날 빠지는 것으로 등록된 사람입니다.');
  notify(s, o.personId, `${o.date} ${SHIFT_LABEL[ab.shift]} 근무는 쉬는 날로 바뀌었습니다`, 'push', now);
  return ab;
}

/** 신고 취소: 해결 전이면 요청을 지우고 원래 배치를 되돌린다. */
export function cancelAbsence(s: State, absenceId: string, now: number) {
  const ab = s.absences.find((a) => a.id === absenceId);
  if (!ab) return false;
  if (ab.status === 'resolved') throw new FlowError('이미 다른 분이 투입되어 취소할 수 없습니다.');
  const p = ix(s).person.get(ab.personId);
  for (const r of s.requests) {
    if (r.absenceId === ab.id && r.status === 'sent') notify(s, r.personId, '요청이 취소되었습니다', 'push', now);
  }
  s.requests = s.requests.filter((r) => r.absenceId !== ab.id);
  s.absences = s.absences.filter((a) => a.id !== ab.id);
  if (ab.kind === 'leave') {
    for (const l of s.leaves) if (l.personId === ab.personId && l.date === ab.date && l.status === 'approved') l.status = 'rejected';
  }
  touch(s);
  if (ab.restore && p?.active) {
    const row = needs(s, ab.factoryId, ab.date, ab.shift).find((r) => r.post.id === ab.restore!.postId);
    const here = (ix(s).asgBoard.get(boardId(ab.date, ab.shift, ab.factoryId)) ?? []).filter((a) => a.postId === ab.restore!.postId).length;
    const free = !ix(s).asgPD.get(`${ab.personId}|${ab.date}`)?.length;
    if (row && here < row.need && free) addAsg(s, { ...ab.restore, id: uid('as'), counted: false });
  }
  if (p) notify(s, null, `${p.name} 신고 취소 · ${ab.date} ${SHIFT_LABEL[ab.shift]}`, 'admin', now);
  return true;
}

function openAbsence(s: State, absenceId: string): Absence {
  const ab = s.absences.find((a) => a.id === absenceId);
  if (!ab) throw new FlowError('없는 결근 기록입니다.');
  if (ab.status === 'resolved') throw new FlowError('이미 해결된 결근입니다.');
  if (!ab.postId) throw new FlowError('채울 자리가 없는 결근입니다.');
  return ab;
}

function resolve(s: State, ab: Absence, p: { id: string; name: string }, now: number) {
  ab.status = 'resolved';
  ab.resolvedPersonId = p.id;
  ab.resolvedAt = iso(now);
  // 다른 사람들의 요청은 취소되고 「다른 분이 가기로 했습니다」
  for (const r of s.requests) {
    if (r.absenceId === ab.id && r.status === 'sent' && r.personId !== p.id) {
      r.status = 'cancelled';
      notify(s, r.personId, '다른 분이 가기로 했습니다', 'push', now);
    }
  }
  const min = Math.max(0, Math.round((now - Date.parse(ab.createdAt)) / 60000));
  notify(s, null, `${p.name} 투입 완료 · ${min}분 만에 해결`, 'admin', now);
  touch(s);
}

/** 사람이 들어온 뒤: 부서 단위 자리는 아직 모자라면 계속 열어 두고(여러 명이 수락할 수 있다), 다 찼으면 해결로 닫는다 */
function filled(s: State, ab: Absence, p: { id: string; name: string }, now: number) {
  if (isGrp(ab.postId)) {
    const row = needRow(s, ab.factoryId, ab.date, ab.shift, ab.postId!);
    if (row && filledAt(s, ab.factoryId, ab.date, ab.shift, ab.postId!) < row.need) {
      notify(s, null, `${p.name} 투입 · 아직 ${row.need - filledAt(s, ab.factoryId, ab.date, ab.shift, ab.postId!)}명 부족`, 'admin', now);
      if (!s.requests.some((r) => r.absenceId === ab.id && r.status === 'sent')) ab.status = 'decided';
      touch(s);
      return;
    }
  }
  resolve(s, ab, p, now);
}

/** 「바로 배치」(대기 인원) 또는 「배치」(전화 확인 후 직접 넣기) */
export function placeForAbsence(s: State, absenceId: string, personId: string, now: number) {
  const ab = openAbsence(s, absenceId);
  const p = person(s, personId);
  if (!p.active) throw new FlowError('퇴사 처리된 근무자입니다.');
  const row = rowFor(s, ab.factoryId, ab.date, ab.shift, ab.postId!);
  if (p.gender === 'M' && groupOfPost(row.post) === 'W') throw new FlowError('남자는 품질검사에 넣지 않습니다.');
  const standby = scheduledShift(s, p, ab.date) === ab.shift;
  addAsg(s, mkAssignment(s, row, p, ab.date, ab.shift, standby ? 'move' : 'sub', true, '대체 투입', now));
  const mine = s.requests.find((r) => r.absenceId === ab.id && r.personId === p.id && r.status === 'sent');
  if (mine) { mine.status = 'accepted'; mine.respondedAt = iso(now); }
  filled(s, ab, p, now);
}

// ───────────── 부서 자동 배치(관리자) ─────────────

const AUTO_SUPPORT = '자동 배치(지원)';

/**
 * 관리자의 「자동 배치」: 그 교대에 나오는 사람을 부서별 필요 인원에 맞춘다.
 *  ① 각자 자기 부서 · 구분에 넣는다(그 교대 정규 근무자).
 *  ② 사람이 남는 곳에서 모자라는 곳으로 보낸다(지원). 이번 달 근무일수가 적은 사람부터.
 *     남자는 품질검사에 넣지 않고, 여자는 BOX&운반도 할 수 있다. 반장 · OP 는 옮기지 않는다.
 *  ③ 그래도 모자라면 그대로 「부족」으로 남긴다(관리자가 「사람 찾기」로 채운다).
 * 다시 누르면 앞서 자동으로 보낸 지원(아직 라인에 서지 않은 사람)을 되돌리고 새로 맞춘다.
 */
export function autoDept(s: State, date: string, shift: Shift, now: number) {
  for (const a of [...s.assignments]) {
    if (a.date === date && a.shift === shift && isGrp(a.postId) && a.reason === AUTO_SUPPORT) delAsg(s, a.id);
  }
  s.settings.deptDone = { ...(s.settings.deptDone ?? {}), [`${date}|${shift}`]: iso(now) };
  touch(s);
  for (const f of s.factories) getBoard(s, date, shift, f.id);

  type Cell = { factoryId: string; group: Group };
  const cells: Cell[] = s.factories.flatMap((f) => (['W', 'M'] as Group[]).map((group) => ({ factoryId: f.id, group })));
  const lack = (c: Cell) => groupNeed(s, c.factoryId, date, shift, c.group) - groupMembers(s, c.factoryId, date, shift, c.group).count;
  let moved = 0;
  // 품질검사(여)를 먼저 채운다: 보낼 수 있는 사람이 더 적다
  for (const target of [...cells.filter((c) => c.group === 'W'), ...cells.filter((c) => c.group === 'M')]) {
    while (lack(target) > 0) {
      // 같은 구분의 다른 부서를 먼저, 그다음 다른 구분에서 찾는다
      const donors = cells.filter((c) => (c.factoryId !== target.factoryId || c.group !== target.group) && lack(c) < 0)
        .sort((a, b) => Number(a.group !== target.group) - Number(b.group !== target.group));
      let pick: Person | undefined;
      for (const c of donors) {
        pick = groupMembers(s, c.factoryId, date, shift, c.group).standby
          .filter((p) => target.group === 'M' || p.gender === 'F')
          .sort((a, b) => monthWorkDays(s, a, date) - monthWorkDays(s, b, date) || (a.id < b.id ? -1 : 1))[0];
        if (pick) break;
      }
      if (!pick) break;
      const row = rowFor(s, target.factoryId, date, shift, grpId(target.factoryId, target.group));
      addAsg(s, mkAssignment(s, row, pick, date, shift, 'move', false, AUTO_SUPPORT, now));
      moved++;
    }
  }
  const all: Cell[] = s.factories.flatMap((f) => (['M', 'W', 'F'] as Group[]).map((group) => ({ factoryId: f.id, group })));
  return {
    present: all.reduce((n, c) => n + groupMembers(s, c.factoryId, date, shift, c.group).count, 0),
    moved,
    short: all.reduce((n, c) => n + Math.max(0, lack(c)), 0),
  };
}

/**
 * 반장이 그 날짜 · 교대에 필요한 인원수를 관리자에게 보낸다(생산 배대를 보고 정한 수).
 * 보낸 수가 관리자 「배치」 화면의 부서 필요 인원이 된다. 몇 번이든 다시 보낼 수 있다.
 * 관리자가 이미 자동 배치한 교대면 바뀐 수에 맞춰 다시 자동 배치하고, 바뀐 내용을 남겨 관리자가 볼 수 있게 한다.
 */
export function sendNeed(
  s: State, o: { factoryId: string; date: string; shift: Shift; need: Partial<Record<Group, number>> }, now: number,
) {
  const factory = ix(s).factory.get(o.factoryId);
  if (!factory) throw new FlowError('부서를 확인하세요.');
  const groups = (['M', 'W', 'F'] as Group[]).filter((g) => o.need[g] !== undefined);
  const before = new Map(groups.map((g) => [g, groupNeed(s, o.factoryId, o.date, o.shift, g)]));
  const overrides = { ...(s.settings.needOverrides ?? {}) };
  for (const g of groups) overrides[`${o.date}|${o.shift}|${grpId(o.factoryId, g)}`] = o.need[g]!;
  s.settings.needOverrides = overrides;

  const changed = groups.filter((g) => before.get(g) !== o.need[g]);
  const parts = [changed.map((g) => `${GROUP_LABEL[g]} ${before.get(g)}→${o.need[g]}명`).join(', ')];
  let replaced = false;
  if (changed.length && deptPlaced(s, o.date, o.shift)) {
    // 이미 자동 배치한 교대: 바뀐 수에 맞춰 다시 맞추고, 누가 새로 가고 누가 돌아왔는지 적는다
    const autos = () => new Map(s.assignments
      .filter((a) => a.date === o.date && a.shift === o.shift && isGrp(a.postId) && a.reason === AUTO_SUPPORT)
      .map((a) => [`${a.personId}|${a.postId}`, a] as const));
    const name = (a: Assignment) => ix(s).person.get(a.personId)?.name ?? '';
    const where = (a: Assignment) => `${ix(s).factory.get(a.factoryId)?.name ?? ''} ${GROUP_LABEL[grpInfo(a.postId).group]}`;
    const was = autos();
    const r = autoDept(s, o.date, o.shift, now);
    const is = autos();
    const went = [...is].filter(([k]) => !was.has(k)).map(([, a]) => `${name(a)}(${where(a)})`);
    const back = [...was].filter(([k]) => !is.has(k)).map(([, a]) => name(a));
    const spare = s.factories.reduce((n, f) => n + (['W', 'M'] as Group[]).reduce((m, g) =>
      m + Math.max(0, groupMembers(s, f.id, o.date, o.shift, g).count - groupNeed(s, f.id, o.date, o.shift, g)), 0), 0);
    parts.push('다시 자동 배치함');
    if (went.length) parts.push(`지원 보냄: ${went.join(', ')}`);
    if (back.length) parts.push(`지원 되돌림: ${back.join(', ')}`);
    if (r.short) parts.push(`아직 ${r.short}명 부족`);
    if (spare) parts.push(`${spare}명 여유`);
    replaced = true;
  }
  const key = `${o.date}|${o.shift}|${o.factoryId}`;
  const prev = s.settings.sentNeed?.[key];
  const change = changed.length ? parts.join(' · ') : '';
  s.settings.sentNeed = {
    ...(s.settings.sentNeed ?? {}),
    [key]: changed.length ? { at: iso(now), changedAt: iso(now), change } : { ...prev, at: iso(now) },
  };
  if (changed.length || !prev) {
    notify(s, null, `${factory.name} ${md(o.date)} ${SHIFT_LABEL[o.shift]} 반장이 보낸 필요 인원: ${change || '지금 수 그대로'}`, 'admin', now);
  }
  return { changed: changed.length, replaced, change };
}

// ───────────── 부서 단위 배치(관리자) ─────────────
// 관리자는 사람을 부서 · 구분까지만 넣는다. 어느 라인에 설지는 반장이 「라인 배치」에서 정한다.

const openAt = (s: State, o: { factoryId: string; date: string; shift: Shift }, postId: string) =>
  s.absences.find((x) => x.date === o.date && x.shift === o.shift && x.factoryId === o.factoryId && x.postId === postId
    && (x.status === 'decided' || x.status === 'in-progress'));

/** 사람을 부서 · 구분에 넣는다(쉬는 사람이면 대체 근무, 같은 교대의 다른 부서 사람이면 지원). */
export function placeGroup(
  s: State, o: { factoryId: string; date: string; shift: Shift; group: Group; personId: string }, now: number,
) {
  const postId = grpId(o.factoryId, o.group);
  const ab = openAt(s, o, postId);
  const free = !ix(s).asgPD.get(`${o.personId}|${o.date}`)?.length;
  if (ab && free) placeForAbsence(s, ab.id, o.personId, now);
  else placeManual(s, { ...o, postId }, now);
}

/**
 * 자동 배치 뒤 고치기: 그 교대에 나와 있는 사람(personId)을 다른 사람(withId)으로 바꾼다.
 *  · 바꿀 사람이 같은 교대의 다른 부서 · 구분에 있으면 두 사람의 자리를 맞바꾼다.
 *  · 바꿀 사람이 쉬는 날이면 그 사람이 대신 나오고(대체 근무), 원래 사람은 그날 쉰다(휴무 부여).
 *    원래 사람이 지원 · 대체로 와 있던 사람이면 원래대로 돌아간다.
 * 남자는 품질검사에 넣지 않는다.
 */
export function swapPerson(s: State, o: { date: string; shift: Shift; personId: string; withId: string }, now: number) {
  const A = person(s, o.personId);
  const B = person(s, o.withId);
  if (A.id === B.id) return;
  if (!B.active) throw new FlowError('퇴사 처리된 근무자입니다.');
  type Cell = { factoryId: string; group: Group };
  const curOf = (p: Person) => ix(s).asgPD.get(`${p.id}|${o.date}`)?.[0];
  /** 그 교대에 그 사람이 있는 부서 · 구분(없으면 null) */
  const where = (p: Person): Cell | null => {
    const cur = curOf(p);
    if (cur) {
      if (cur.shift !== o.shift) throw new FlowError(`${p.name} 님은 같은 날 다른 교대에 들어가 있습니다.`);
      const post = ix(s).post.get(cur.postId);
      return { factoryId: cur.factoryId, group: post ? groupOfPost(post) : groupOfPerson(p) };
    }
    if (scheduledShift(s, p, o.date) === o.shift && !unavailable(s, p, o.date)) return { factoryId: p.factoryId, group: groupOfPerson(p) };
    return null;
  };
  const at = where(A);
  if (!at) throw new FlowError('이 교대에 나와 있지 않은 사람입니다.');
  const from = where(B);
  if (from && from.factoryId === at.factoryId && from.group === at.group) throw new FlowError('이미 같은 부서에 있는 사람입니다.');
  if ((at.group === 'W' && B.gender === 'M') || (from?.group === 'W' && A.gender === 'M')) throw new FlowError('남자는 품질검사에 넣지 않습니다.');
  const home = (p: Person, c: Cell) => scheduledShift(s, p, o.date) === o.shift && p.factoryId === c.factoryId && groupOfPerson(p) === c.group;
  /** 그 사람을 그 부서 · 구분으로 보낸다(자기 부서면 따로 적지 않는다) */
  const send = (p: Person, c: Cell) => {
    const cur = curOf(p);
    if (cur) delAsg(s, cur.id);
    if (!home(p, c)) placeManual(s, { factoryId: c.factoryId, date: o.date, shift: o.shift, postId: grpId(c.factoryId, c.group), personId: p.id }, now);
  };
  if (from) {
    send(A, from);
    send(B, at);
    return { swapped: true };
  }
  // 바꿀 사람이 쉬는 날: 원래 사람은 쉬게 하고(지원 · 대체로 온 사람이면 원래대로) 그 사람을 대신 넣는다
  const cur = curOf(A);
  if (home(A, at)) giveRest(s, { personId: A.id, date: o.date, shift: o.shift }, now);
  else if (cur) delAsg(s, cur.id);
  placeGroup(s, { factoryId: at.factoryId, date: o.date, shift: o.shift, group: at.group, personId: B.id }, now);
  return { swapped: false };
}

/** 부서 · 구분에 아웃소싱 인력을 요청한다(인원수만). 배치표에는 「업체명-남」「업체명-여」로 적힌다. */
export function outsourceGroup(
  s: State, o: { factoryId: string; date: string; shift: Shift; group: Group; agencyId: string; count: number }, now: number,
) {
  const ag = agencyOf(s, o.agencyId);
  const postId = grpId(o.factoryId, o.group);
  rowFor(s, o.factoryId, o.date, o.shift, postId);
  getBoard(s, o.date, o.shift, o.factoryId);
  const n = Math.max(1, Math.min(20, Math.round(o.count) || 1));
  for (let i = 0; i < n; i++) {
    const a: Assignment = {
      id: uid('as'), date: o.date, shift: o.shift, factoryId: o.factoryId, postId,
      personId: outId(ag.id, o.group === 'W' ? 'F' : 'M'), source: 'out', locked: true, reason: '아웃소싱', flags: [],
      counted: false, createdAt: iso(now),
    };
    s.assignments.push(a);
    touch(s);
    const ab = openAt(s, o, postId);
    if (ab) filled(s, ab, { id: a.personId, name: outInfo(s, a.personId).name }, now);
  }
  unconfirm(s, ag.id, o);
  return n;
}

/** 요청 인원이 바뀌면 업체가 눌러 둔 「확인」을 지운다(바뀐 인원을 다시 확인하게) */
function unconfirm(s: State, agencyId: string, o: { factoryId: string; date: string; shift: Shift }) {
  const key = `${agencyId}|${o.date}|${o.shift}|${o.factoryId}`;
  if (!s.settings.agencyConfirm?.[key]) return;
  const next = { ...s.settings.agencyConfirm };
  delete next[key];
  s.settings.agencyConfirm = next;
}

/** 그 부서 · 구분에 한 업체로 요청해 둔 인원을 모두 취소한다. 취소한 인원수를 돌려준다. */
export function cancelOutsource(s: State, o: { factoryId: string; date: string; shift: Shift; group: Group; agencyId: string }) {
  const mine = groupMembers(s, o.factoryId, o.date, o.shift, o.group).assigned
    .filter((a) => isOut(a.personId) && outInfo(s, a.personId).agencyId === o.agencyId);
  for (const a of mine) delAsg(s, a.id);
  if (mine.length) unconfirm(s, o.agencyId, o);
  return mine.length;
}

/**
 * 앞으로 며칠 동안 모자라는 인원(남 BOX&운반 · 여 품질검사)을 부서마다 권하는 업체에 한 번에 요청한다.
 * 이미 시작한 교대는 건너뛴다. 업체별로 요청한 인원수를 돌려준다.
 */
export function outsourceShortAll(s: State, today: string, days: number, now: number) {
  if (!s.settings.agencies.length) throw new FlowError('먼저 업체를 등록하세요.');
  const by = new Map<string, number>();
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    for (const shift of ['day', 'night'] as Shift[]) {
      if (now >= seoulMs(date, shift === 'day' ? s.settings.dayStart : s.settings.nightStart)) continue;
      for (const f of s.factories) {
        for (const group of ['M', 'W'] as Group[]) {
          const lack = groupNeed(s, f.id, date, shift, group) - groupMembers(s, f.id, date, shift, group).count;
          const agencyId = lack > 0 ? recommendAgency(s, f.id, group) : null;
          if (!agencyId) continue;
          const n = outsourceGroup(s, { factoryId: f.id, date, shift, group, agencyId, count: Math.min(20, lack) }, now);
          by.set(agencyId, (by.get(agencyId) ?? 0) + n);
        }
      }
    }
  }
  return [...by.entries()].map(([agencyId, count]) => ({ agencyId, name: s.settings.agencies.find((x) => x.id === agencyId)?.name ?? '', count }));
}

/**
 * 빠진 사람 없이 부서 인원이 모자랄 때 쉬는 사람들에게 요청을 보낸다.
 * 요청을 걸어 둘 「인원 부족」 기록을 만들고(이미 열린 기록이 있으면 그것을 쓴다) 요청을 보낸다.
 */
export function requestGroup(
  s: State, o: { factoryId: string; date: string; shift: Shift; group: Group }, personIds: string[], now: number,
) {
  const postId = grpId(o.factoryId, o.group);
  let ab = openAt(s, o, postId);
  if (!ab) {
    const row = rowFor(s, o.factoryId, o.date, o.shift, postId);
    if (filledAt(s, o.factoryId, o.date, o.shift, postId) >= row.need) throw new FlowError('이 부서는 지금 인원이 모자라지 않습니다.');
    ab = {
      id: uid('ab'), date: o.date, shift: o.shift, factoryId: o.factoryId, personId: '', postId, kind: 'short',
      reportedBy: 'support', reason: '', status: 'decided', resolvedPersonId: null, round: 0, restore: null,
      createdAt: iso(now), resolvedAt: null,
    };
    s.absences.push(ab);
    touch(s);
  }
  return { absenceId: ab.id, sent: sendRequests(s, ab.id, personIds, now) };
}

/**
 * 부서 단위로 열려 있던 결근 · 인원 부족 기록 정리: 다른 방법으로 인원이 다 찼으면 보낸 요청을 취소하고 닫는다.
 * 아무도 들어오지 않은 「인원 부족」 기록은 지운다.
 */
export function tidyGroups(s: State, now: number) {
  let changed = false;
  for (const ab of [...s.absences]) {
    if ((ab.status !== 'decided' && ab.status !== 'in-progress') || !isGrp(ab.postId)) continue;
    const row = needRow(s, ab.factoryId, ab.date, ab.shift, ab.postId!);
    if (row && filledAt(s, ab.factoryId, ab.date, ab.shift, ab.postId!) < row.need) continue;
    for (const r of s.requests) {
      if (r.absenceId === ab.id && r.status === 'sent') { r.status = 'cancelled'; notify(s, r.personId, '요청이 취소되었습니다', 'push', now); }
    }
    const came = s.requests.some((r) => r.absenceId === ab.id && r.status === 'accepted');
    if (ab.kind === 'short' && !came) {
      s.requests = s.requests.filter((r) => r.absenceId !== ab.id);
      s.absences = s.absences.filter((x) => x.id !== ab.id);
    } else if (ab.kind === 'short') { ab.status = 'resolved'; ab.resolvedAt = iso(now); }
    else ab.status = 'not-needed';
    changed = true;
  }
  if (changed) touch(s);
  return changed;
}

/** 조를 바꾼다. 오늘 이후에 새 조의 근무와 맞지 않는 자동 배치는 지워 배치표에 바로 반영되게 한다. */
export function setCrew(s: State, personId: string, crew: Crew, today: string) {
  const p = person(s, personId);
  if (p.crew === crew) return;
  p.crew = crew;
  touch(s);
  for (const a of [...(ix(s).asgPerson.get(p.id) ?? [])]) {
    if (a.date < today || a.source === 'sub' || a.source === 'manual') continue;
    if (scheduledShift(s, p, a.date) !== a.shift) delAsg(s, a.id);
  }
}

/** 쉬는 날 「나올 수 있어요」 표시를 켜거나 끈다. */
export function setAvail(s: State, personId: string, date: string, on: boolean) {
  person(s, personId);
  const cur = new Set(s.settings.avail?.[date] ?? []);
  if (on) cur.add(personId); else cur.delete(personId);
  const next = { ...(s.settings.avail ?? {}) };
  if (cur.size) next[date] = [...cur]; else delete next[date];
  s.settings.avail = next;
  touch(s);
}

/** 오래된 교대별 값 · 출근 가능 표시 · 업체 확인을 지운다(설정 한 줄에 계속 쌓이지 않게). */
export function pruneSettings(s: State, today: string) {
  const old = addDays(today, -45);
  const keep = <T,>(m: Record<string, T> | undefined, dateOf: (k: string) => string, from: string) =>
    Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => dateOf(k) >= from));
  const st = s.settings;
  if (Object.keys(st.needOverrides ?? {}).some((k) => k.slice(0, 10) < old)) st.needOverrides = keep(st.needOverrides, (k) => k.slice(0, 10), old);
  if (Object.keys(st.avail ?? {}).some((k) => k < addDays(today, -1))) st.avail = keep(st.avail, (k) => k, addDays(today, -1));
  if (Object.keys(st.deptDone ?? {}).some((k) => k.slice(0, 10) < old)) st.deptDone = keep(st.deptDone, (k) => k.slice(0, 10), old);
  if (Object.keys(st.sentNeed ?? {}).some((k) => k.slice(0, 10) < old)) st.sentNeed = keep(st.sentNeed, (k) => k.slice(0, 10), old);
  if (Object.keys(st.agencyConfirm ?? {}).some((k) => (k.split('|')[1] ?? '') < old)) st.agencyConfirm = keep(st.agencyConfirm, (k) => k.split('|')[1] ?? '', old);
}

/** 요청 응답 기한: 당일 요청은 설정한 분(기본 20분), 교대가 한참 남은 미리 요청은 하루(늦어도 교대 3시간 전)까지 */
export function requestExpiry(s: State, date: string, shift: Shift, now: number) {
  const start = seoulMs(date, shift === 'day' ? s.settings.dayStart : s.settings.nightStart);
  if (start - now > 6 * 3600000) return Math.min(now + 24 * 3600000, start - 3 * 3600000);
  return now + s.settings.expiryMin * 60000;
}

// ───────────── 아웃소싱(일용직) 인력 ─────────────
// 내부(쉬는 사람)로 못 채운 자리는 업체에 인원수만 요청한다. 배치표에는 「업체명-남」「업체명-여」로 적는다.

function agencyOf(s: State, agencyId: string) {
  const ag = s.settings.agencies.find((x) => x.id === agencyId);
  if (!ag) throw new FlowError('아웃소싱 업체를 먼저 등록하세요.');
  return ag;
}

/** 빈자리 하나를 아웃소싱 인력으로 채운다. 그 자리의 열린 결근이 있으면 해결로 닫는다. */
export function placeOutsource(
  s: State, o: { factoryId: string; date: string; shift: Shift; postId: string; agencyId: string }, now: number,
) {
  const ag = agencyOf(s, o.agencyId);
  const row = rowFor(s, o.factoryId, o.date, o.shift, o.postId);
  const board = getBoard(s, o.date, o.shift, o.factoryId);
  if (filledAt(s, o.factoryId, o.date, o.shift, o.postId) >= row.need) throw new FlowError('이 자리는 이미 다 찼습니다.');
  const gender = outGender(row.post);
  const spare = isGrp(o.postId) ? undefined : (ix(s).asgBoard.get(board.id) ?? []).find((x) => {
    if (!isGrp(x.postId) || !isOut(x.personId)) return false;
    const info = outInfo(s, x.personId);
    return info.agencyId === ag.id && info.gender === gender;
  });
  let a: Assignment;
  if (spare) {
    // 부서 단위로 먼저 요청해 둔 인원을 이 라인에 세운다(새로 요청하지 않는다)
    spare.postId = o.postId;
    a = spare;
  } else {
    a = {
      id: uid('as'), date: o.date, shift: o.shift, factoryId: o.factoryId, postId: o.postId,
      personId: outId(ag.id, gender), source: 'out', locked: true, reason: '아웃소싱', flags: [],
      counted: false, createdAt: iso(now),
    };
    s.assignments.push(a);
  }
  touch(s);
  const ab = s.absences.find((x) => x.date === o.date && x.shift === o.shift && x.factoryId === o.factoryId
    && x.postId === o.postId && (x.status === 'decided' || x.status === 'in-progress'));
  if (ab) filled(s, ab, { id: a.personId, name: outInfo(s, a.personId).name }, now);
  return a;
}

/** 그 교대의 남은 빈자리를 모두 한 업체의 아웃소싱 인력으로 채운다. 채운 수를 돌려준다. */
export function fillOutsource(s: State, o: { factoryId: string; date: string; shift: Shift; agencyId: string }, now: number) {
  agencyOf(s, o.agencyId);
  let n = 0;
  for (const row of needs(s, o.factoryId, o.date, o.shift)) {
    const here = (ix(s).asgBoard.get(boardId(o.date, o.shift, o.factoryId)) ?? []).filter((a) => a.postId === row.post.id).length;
    for (let i = here; i < row.need; i++) { placeOutsource(s, { ...o, postId: row.post.id }, now); n++; }
  }
  return n;
}

/** 쉬는 사람에게 「요청」 — 여러 명에게 동시에 보낼 수 있다. */
export function sendRequests(s: State, absenceId: string, personIds: string[], now: number) {
  const ab = openAbsence(s, absenceId);
  const post = ix(s).post.get(ab.postId!);
  let sent = 0;
  const round = ab.round + 1;
  personIds.forEach((pid, i) => {
    const p = ix(s).person.get(pid);
    if (!p || !p.active) return;
    if (s.requests.some((r) => r.absenceId === ab.id && r.personId === pid && r.status === 'sent')) return;
    if (cannotWorkExtra(s, p, ab.date, ab.shift)) return;
    const r: SubRequest = {
      id: uid('rq'), absenceId: ab.id, personId: pid, round, rank: i + 1, status: 'sent',
      sentAt: iso(now), expiresAt: iso(requestExpiry(s, ab.date, ab.shift, now)), respondedAt: null,
    };
    s.requests.push(r);
    notify(s, pid, `대체 근무 요청: ${ab.date} ${SHIFT_LABEL[ab.shift]} · ${post?.code ?? ''} ${post?.name ?? ''}`, 'push', now);
    sent++;
  });
  if (sent) { ab.round = round; ab.status = 'in-progress'; }
  touch(s);
  return sent;
}

function settle(s: State, ab: Absence | undefined) {
  if (ab && ab.status === 'in-progress' && !s.requests.some((r) => r.absenceId === ab.id && r.status === 'sent')) {
    ab.status = 'decided'; // 모두 거절·무응답 → 다시 추천 목록으로
  }
}

export type RespondResult = 'accepted' | 'declined' | 'taken' | 'expired' | 'invalid';

/** 근무자의 「갈 수 있어요 / 못 가요」. 먼저 수락한 1명만 확정된다. */
export function respondRequest(s: State, requestId: string, personId: string, accept: boolean, now: number): RespondResult {
  const r = s.requests.find((x) => x.id === requestId);
  if (!r || r.personId !== personId) return 'invalid';
  const ab = s.absences.find((a) => a.id === r.absenceId);
  if (!ab) return 'invalid';
  if (ab.status === 'resolved' && ab.resolvedPersonId !== personId) return 'taken';
  if (r.status !== 'sent') return r.status === 'expired' ? 'expired' : 'invalid';
  if (Date.parse(r.expiresAt) <= now) {
    r.status = 'expired';
    settle(s, ab);
    return 'expired';
  }
  r.respondedAt = iso(now);
  if (!accept) {
    r.status = 'declined';
    settle(s, ab);
    return 'declined';
  }
  const p = person(s, personId);
  if (!ab.postId || cannotWorkExtra(s, p, ab.date, ab.shift)) {
    r.status = 'cancelled';
    settle(s, ab);
    return 'invalid';
  }
  const row = rowFor(s, ab.factoryId, ab.date, ab.shift, ab.postId);
  addAsg(s, mkAssignment(s, row, p, ab.date, ab.shift, 'sub', true, '대체 투입', now));
  r.status = 'accepted';
  filled(s, ab, p, now);
  return 'accepted';
}

/** 기한이 지난 요청을 만료시킨다. 바뀐 게 있으면 true */
export function expireRequests(s: State, now: number) {
  let changed = false;
  for (const r of s.requests) {
    if (r.status === 'sent' && Date.parse(r.expiresAt) <= now) {
      r.status = 'expired';
      changed = true;
      settle(s, s.absences.find((a) => a.id === r.absenceId));
    }
  }
  return changed;
}

// ───────────── 5.8 휴무 ─────────────

export function requestLeave(s: State, personId: string, date: string, now: number, kind = '휴무'): LeaveRequest | null {
  person(s, personId);
  // 같은 날 중복 신청은 무시
  if (s.leaves.some((l) => l.personId === personId && l.date === date && l.status !== 'rejected')) return null;
  const l: LeaveRequest = { id: uid('lv'), personId, date, kind, status: 'pending', createdAt: iso(now) };
  s.leaves.push(l);
  const p = person(s, personId);
  notify(s, null, `${p.name} 휴무 신청 · ${date}`, 'admin', now);
  return l;
}

export function cancelLeave(s: State, id: string, personId: string) {
  const l = s.leaves.find((x) => x.id === id);
  if (!l || l.personId !== personId || l.status !== 'pending') return false;
  s.leaves = s.leaves.filter((x) => x.id !== id);
  touch(s);
  return true;
}

/** 승인하면 그날 원래 근무일인 경우 결근 처리(5.6)로 이어져 대체 추천이 뜬다. */
export function decideLeave(s: State, id: string, approve: boolean, now: number) {
  const l = s.leaves.find((x) => x.id === id);
  if (!l) throw new FlowError('없는 휴무 신청입니다.');
  if (l.status !== 'pending') return l;
  const p = person(s, l.personId);
  const shift = dutyOn(s, p, l.date);
  l.status = approve ? 'approved' : 'rejected';
  touch(s);
  notify(s, p.id, approve ? `휴무 승인 · ${l.date}` : `휴무 반려 · ${l.date}`, 'push', now);
  if (approve && shift) reportAbsence(s, { personId: p.id, date: l.date, shift, kind: 'leave', reportedBy: 'support', reason: '휴무 승인' }, now);
  return l;
}
