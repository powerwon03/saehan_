// 관리자·근무자가 보낼 수 있는 동작. 입력을 확인한 뒤 업무 흐름(flows)을 부른다.
import type { AbsenceKind, Crew, Gender, Lang, Person, Post, Shift, State } from '@/lib/types';
import { effectivePlan, grpId, ix, scheduledShift, touch, uid, type Group } from '@/lib/engine';
import {
  autoAssign, autoDept, cancelAbsence, cancelLeave, cancelOutsource, confirmBoard, decideLeave, fillOutsource, FlowError, giveRest, outsourceGroup, outsourceShortAll, placeForAbsence,
  placeGroup, placeManual, placeOutsource, pruneSettings, requestGroup, setAvail, setCrew, tidyGroups, replaceAssignment, reportAbsence, requestLeave, respondRequest, sendRequests, setPlan, swapPerson, unassign, toLine, offLine, foldLine, sendNeed,
} from '@/lib/flows';
import { validPattern } from '@/lib/calendar';
import { addDays, dow, isDate, planWeekShifts, seoul } from '@/lib/dates';
import { LEAVE_KINDS, LINE_ROLE, ROLES } from '@/lib/labels';
import { LANGS } from '@/lib/i18n';
import { currentDuty, shiftStartMs } from './views';

type A = Record<string, unknown>;

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '');
const int = (v: unknown, lo: number, hi: number, dflt = lo) => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : dflt;
};
const bool = (v: unknown) => v === true || v === 'true' || v === 1;
function shiftOf(v: unknown): Shift {
  if (v === 'day' || v === 'night') return v;
  throw new FlowError('교대를 확인하세요.');
}
function dateOf(v: unknown): string {
  if (isDate(v)) return v;
  throw new FlowError('날짜를 확인하세요.');
}
function factoryOf(s: State, v: unknown): string {
  const id = str(v);
  if (!ix(s).factory.has(id)) throw new FlowError('공장을 확인하세요.');
  return id;
}

// ───────────── 근로자 관리 ─────────────

const CREWS: Crew[] = ['A', 'B', 'C', 'DAY'];
function groupOf(v: unknown): Group {
  if (v === 'M' || v === 'W' || v === 'F') return v;
  throw new FlowError('부서 구분을 확인하세요.');
}

function personFields(s: State, a: A, base?: Person): Omit<Person, 'id'> {
  const I = ix(s);
  const name = str(a.name, 40);
  const empNo = str(a.empNo, 20);
  if (!name) throw new FlowError('이름을 입력하세요.');
  if (!empNo) throw new FlowError('직무코드를 입력하세요.');
  if (s.people.some((p) => p.empNo.toLowerCase() === empNo.toLowerCase() && p.id !== (a.id ?? ''))) throw new FlowError(`이미 있는 직무코드입니다: ${empNo}`);
  const factoryId = factoryOf(s, a.factoryId);
  const fixedPostId = str(a.fixedPostId) || null;
  if (fixedPostId && I.post.get(fixedPostId)?.factoryId !== factoryId) throw new FlowError('지정 자리는 같은 공장의 자리여야 합니다.');
  const hiredAt = isDate(a.hiredAt) ? a.hiredAt : base?.hiredAt ?? '';
  return {
    empNo, name,
    affiliation: str(a.affiliation, 20) || base?.affiliation || '새한',
    crew: CREWS.includes(a.crew as Crew) ? (a.crew as Crew) : 'A',
    role: ROLES.includes(str(a.role)) ? str(a.role) : LINE_ROLE,
    gender: a.gender === 'M' || a.gender === 'F' ? (a.gender as Gender) : '',
    phone: str(a.phone, 20),
    factoryId,
    lang: LANGS.includes(a.lang as Lang) ? (a.lang as Lang) : 'ko',
    fixedPostId,
    lastPostId: base?.lastPostId ?? null,
    experience: base?.experience ?? {},
    productExperience: base?.productExperience ?? {},
    skills: base?.skills ?? {},
    active: base?.active ?? true,
    hiredAt,
    leftAt: base?.leftAt ?? null,
  };
}

function savePerson(s: State, a: A, today: string) {
  const id = str(a.id);
  if (id) {
    const p = s.people.find((x) => x.id === id);
    if (!p) throw new FlowError('없는 근무자입니다.');
    Object.assign(p, personFields(s, a, p));
    return p;
  }
  const p: Person = { id: uid('p'), ...personFields(s, { ...a, hiredAt: isDate(a.hiredAt) ? a.hiredAt : today }) };
  s.people.push(p);
  return p;
}

function deletePerson(s: State, id: string) {
  s.people = s.people.filter((p) => p.id !== id);
  s.assignments = s.assignments.filter((a) => a.personId !== id);
  const abs = new Set(s.absences.filter((a) => a.personId === id).map((a) => a.id));
  s.absences = s.absences.filter((a) => a.personId !== id);
  s.requests = s.requests.filter((r) => r.personId !== id && !abs.has(r.absenceId));
  s.leaves = s.leaves.filter((l) => l.personId !== id);
  s.messages = s.messages.filter((m) => m.personId !== id);
}

// ───────────── 엑셀 가져오기 ─────────────

const pickCol = (row: A, ...names: string[]) => {
  for (const n of names) if (row[n] !== undefined && str(row[n]) !== '') return str(row[n]);
  return '';
};
const normDate = (v: string) => {
  const m = v.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (!m) return '';
  const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isDate(d) ? d : '';
};
const CREW_IN: Record<string, Crew> = { A: 'A', B: 'B', C: 'C', A조: 'A', B조: 'B', C조: 'C', 주간: 'DAY', 주간조: 'DAY', DAY: 'DAY' };
const LANG_IN: Record<string, Lang> = { 한국어: 'ko', 영어: 'en', 몽골어: 'mn', 베트남어: 'vi', 네팔어: 'ne', ko: 'ko', en: 'en', mn: 'mn', vi: 'vi', ne: 'ne' };
const GENDER_IN: Record<string, Gender> = { 남: 'M', 여: 'F', M: 'M', F: 'F', 남자: 'M', 여자: 'F' };

/** 직원 명단: 직무코드(예전 양식은 사번) 기준 등록·수정. 퇴사일이 있으면 퇴사 처리 */
function importPeople(s: State, rows: A[], today: string) {
  let created = 0, updated = 0;
  const errors: string[] = [];
  rows.slice(0, 2000).forEach((row, i) => {
    try {
      const empNo = pickCol(row, '직무코드', '사번');
      const name = pickCol(row, '이름');
      if (!empNo && !name) return;
      if (!empNo) throw new FlowError('직무코드가 없습니다.');
      const cur = s.people.find((p) => p.empNo.toLowerCase() === empNo.toLowerCase());
      const fname = pickCol(row, '공장');
      const factory = s.factories.find((f) => f.name === fname || f.id === fname) ?? (cur ? ix(s).factory.get(cur.factoryId) : undefined);
      if (!factory) throw new FlowError(`공장을 알 수 없습니다: ${fname || '(빈칸)'}`);
      const posts = s.posts.filter((p) => p.factoryId === factory.id);
      const fixedCode = pickCol(row, '지정자리');
      const fixed = fixedCode ? posts.find((p) => p.code === fixedCode) : undefined;
      if (fixedCode && !fixed) throw new FlowError(`지정자리를 알 수 없습니다: ${fixedCode}`);
      const crewIn = pickCol(row, '조');
      const p = savePerson(s, {
        id: cur?.id, empNo, name: name || cur?.name,
        affiliation: pickCol(row, '소속') || cur?.affiliation,
        crew: CREW_IN[crewIn.toUpperCase()] ?? CREW_IN[crewIn] ?? cur?.crew,
        role: pickCol(row, '역할') || cur?.role,
        gender: GENDER_IN[pickCol(row, '성별')] ?? cur?.gender,
        phone: pickCol(row, '전화') || cur?.phone,
        factoryId: factory.id,
        lang: LANG_IN[pickCol(row, '언어')] ?? cur?.lang,
        hiredAt: normDate(pickCol(row, '입사일')) || cur?.hiredAt,
        fixedPostId: fixedCode ? fixed!.id : cur?.fixedPostId,
      }, today);
      const left = normDate(pickCol(row, '퇴사일'));
      if (left) { p.active = false; p.leftAt = left; }
      if (cur) updated++; else created++;
      touch(s);
    } catch (e) {
      errors.push(`${i + 2}행: ${e instanceof Error ? e.message : '오류'}`);
    }
  });
  return { created, updated, errors };
}

const ROLE_IN: Record<string, string> = { 반장: '반장', OP: 'OP', 운반포장: '운반', 운반: '운반', 'BOX&운반': '운반', BOX: 'BOX', 검사원: LINE_ROLE, 품질검사: LINE_ROLE };
const nosp = (v: string) => v.replace(/\s+/g, '');

/** 근무부서 이름 → 시스템의 부서(공장). 생산이 아닌 부서(출하 · 원료 · 식당 · 경비)는 null */
function deptOf(s: State, dept: string) {
  const d = nosp(dept);
  if (!/생산[12]팀|[12]공장|^PET|^PE/.test(d) || /지원/.test(d)) return null;
  const exact = s.factories.find((f) => nosp(f.name) === d);
  if (exact) return exact;
  if (/2팀|2공장/.test(d)) return s.factories.find((f) => /2팀|2공장/.test(nosp(f.name))) ?? s.factories.find((f) => f.id === 'f2') ?? null;
  if (/PE$/.test(d)) return s.factories.find((f) => /PE$/.test(nosp(f.name))) ?? s.factories.find((f) => f.id === 'f1') ?? null;
  return s.factories.find((f) => f.id === 'f1') ?? s.factories[0] ?? null;
}

/**
 * 실제로 쓰는 「직원 신상 관리」 양식: 성명 · 소속회사 · 근무부서 · 근무조 · 직무코드(예: PET1-AW3) · 구분 · 입사일 · 연락처.
 * 이름으로 맞춰 고치고, 없는 사람은 새로 등록한다. retireMissing 이면 명단에 없는 생산 부서 재직자를 퇴사 처리한다.
 * 직무코드의 M/W 로 성별을, 구분으로 역할을 정한다(구분이 없으면 W = 검사원, M = 운반).
 * 직무코드는 그 사람의 사번 자리(로그인 아이디)에 그대로 적는다. 그 코드를 쓰던 다른 사람이 있으면 뒤에 「-이전」을 붙여 비켜 둔다.
 */
function importRoster(s: State, rows: A[], retireMissing: boolean, today: string) {
  let created = 0, updated = 0, retired = 0, skipped = 0;
  const errors: string[] = [];
  const seen = new Set<string>();
  const nums = s.people.filter((p) => /^\d+$/.test(p.empNo)).map((p) => parseInt(p.empNo, 10));
  let next = (nums.length ? Math.max(...nums) : 270000) + 1;
  /** 사람 id → 이번에 받은 직무코드 */
  const assign = new Map<string, string>();
  const taken = new Set<string>();
  rows.slice(0, 2000).forEach((row, i) => {
    try {
      const name = pickCol(row, '성명', '이름');
      if (!name) return;
      const factory = deptOf(s, pickCol(row, '근무부서', '부서'));
      if (!factory) { skipped++; return; } // 생산 부서가 아니면 배치 대상이 아니다
      const crewIn = pickCol(row, '근무조', '조');
      const crew: Crew | undefined = CREW_IN[crewIn.toUpperCase()] ?? CREW_IN[crewIn] ?? (/주전|주간/.test(crewIn) ? 'DAY' : undefined);
      if (!crew) throw new FlowError(`근무조를 알 수 없습니다: ${crewIn || '(빈칸)'}`);
      const code = nosp(pickCol(row, '직무코드', '근무조직무코드')).slice(0, 20);
      const m = /-[ABCD]([MW])\d+$/i.exec(code);
      const gender: Gender = m ? (m[1].toUpperCase() === 'M' ? 'M' : 'F') : GENDER_IN[pickCol(row, '성별')] ?? '';
      const role = ROLE_IN[nosp(pickCol(row, '구분', '역할'))] ?? (gender === 'F' ? LINE_ROLE : gender === 'M' ? '운반' : LINE_ROLE);
      const key = nosp(name);
      if (seen.has(key)) throw new FlowError(`같은 이름이 두 번 나옵니다: ${name}`);
      if (code && taken.has(code.toLowerCase())) throw new FlowError(`같은 직무코드가 두 번 나옵니다: ${code}`);
      seen.add(key);
      if (code) taken.add(code.toLowerCase());
      const cur = s.people.find((p) => nosp(p.name) === key);
      const phone = pickCol(row, '연락처', '전화');
      const hiredAt = normDate(pickCol(row, '입사일'));
      const company = pickCol(row, '소속회사', '소속');
      if (cur) {
        const moved = cur.factoryId !== factory.id;
        Object.assign(cur, {
          affiliation: company || cur.affiliation, factoryId: factory.id, crew, role, gender: gender || cur.gender,
          phone: phone || cur.phone, hiredAt: hiredAt || cur.hiredAt, active: true, leftAt: null,
          fixedPostId: moved ? null : cur.fixedPostId,
        });
        if (code) assign.set(cur.id, code);
        updated++;
      } else {
        const id = uid('p');
        if (code) assign.set(id, code);
        s.people.push({
          id, empNo: code ? '' : String(next++), name, affiliation: company || '새한', crew, role, gender, phone, factoryId: factory.id, lang: 'ko',
          fixedPostId: null, lastPostId: null, experience: {}, productExperience: {}, skills: {}, active: true, hiredAt: hiredAt || '', leftAt: null,
        });
        created++;
      }
    } catch (e) {
      errors.push(`${i + 1}번째 사람: ${e instanceof Error ? e.message : '오류'}`);
    }
  });
  // 직무코드를 사번 자리에 적는다. 그 코드를 쓰던 다른 사람(퇴사자 등)은 「-이전」을 붙여 비켜 둔다
  const has = (v: string) => s.people.some((p) => p.empNo.toLowerCase() === v.toLowerCase());
  for (const p of s.people) {
    if (assign.has(p.id) || !p.empNo || !taken.has(p.empNo.toLowerCase())) continue;
    let v = `${p.empNo}-이전`;
    for (let k = 2; has(v); k++) v = `${p.empNo}-이전${k}`;
    p.empNo = v;
  }
  for (const p of s.people) { const c = assign.get(p.id); if (c) p.empNo = c; }
  if (retireMissing && seen.size) {
    for (const p of s.people) {
      if (!p.active || seen.has(nosp(p.name))) continue;
      p.active = false;
      p.leftAt = today;
      s.assignments = s.assignments.filter((x) => !(x.personId === p.id && x.date >= today));
      for (const r of s.requests) if (r.personId === p.id && r.status === 'sent') r.status = 'cancelled';
      retired++;
    }
  }
  touch(s);
  return { created, updated, retired, skipped, errors };
}

const STATUS_IN: Record<string, 'run' | 'off' | 'unmanned'> = { 가동: 'run', 쉼: 'off', 무인: 'unmanned', run: 'run', off: 'off', unmanned: 'unmanned', '': 'run' };

/** 생산계획: 날짜·교대·공장·라인·제품·상태. 제품은 마스터에 있는 코드/이름만 받는다. */
function importPlan(s: State, rows: A[]) {
  let saved = 0;
  const errors: string[] = [];
  rows.slice(0, 5000).forEach((row, i) => {
    try {
      const d = normDate(pickCol(row, '날짜'));
      if (!d && !pickCol(row, '라인')) return;
      if (!d) throw new FlowError('날짜를 알 수 없습니다.');
      const sh = pickCol(row, '교대');
      const shift: Shift | null = sh === '주간' || sh === 'day' ? 'day' : sh === '야간' || sh === 'night' ? 'night' : null;
      if (!shift) throw new FlowError(`교대를 알 수 없습니다: ${sh}`);
      const fname = pickCol(row, '공장');
      const factory = s.factories.find((f) => f.name === fname || f.id === fname);
      if (!factory) throw new FlowError(`공장을 알 수 없습니다: ${fname}`);
      const code = pickCol(row, '라인');
      const post = s.posts.find((p) => p.factoryId === factory.id && p.code === code && p.kind === 'line');
      if (!post) throw new FlowError(`라인을 알 수 없습니다: ${code}`);
      const status = STATUS_IN[pickCol(row, '상태')];
      if (!status) throw new FlowError(`상태를 알 수 없습니다: ${pickCol(row, '상태')}`);
      const pv = pickCol(row, '제품');
      const product = pv ? s.products.find((p) => p.code === pv || p.name === pv) : undefined;
      if (pv && !product) throw new FlowError(`제품 마스터에 없는 제품입니다: ${pv}`);
      setPlan(s, { date: d, shift, postId: post.id, productId: product?.id ?? null, status });
      saved++;
    } catch (e) {
      errors.push(`${i + 2}행: ${e instanceof Error ? e.message : '오류'}`);
    }
  });
  return { saved, errors };
}

// ───────────── 기준 정보 · 설정 ─────────────

function saveProduct(s: State, a: A) {
  const code = str(a.code, 30), name = str(a.name, 60);
  if (!code || !name) throw new FlowError('제품 코드와 이름을 입력하세요.');
  const id = str(a.id);
  if (s.products.some((p) => p.code === code && p.id !== id)) throw new FlowError(`이미 있는 제품 코드입니다: ${code}`);
  const cur = s.products.find((p) => p.id === id);
  const next = { code, name, urgent: bool(a.urgent), active: a.active === undefined ? true : bool(a.active) };
  if (cur) Object.assign(cur, next);
  else s.products.push({ id: uid('pr'), ...next });
}

function savePost(s: State, a: A) {
  const id = str(a.id);
  const cur = s.posts.find((p) => p.id === id);
  const factoryId = cur?.factoryId ?? factoryOf(s, a.factoryId);
  const code = str(a.code, 20), name = str(a.name, 40);
  if (!code || !name) throw new FlowError('코드와 이름을 입력하세요.');
  if (s.posts.some((p) => p.factoryId === factoryId && p.code === code && p.id !== id)) throw new FlowError(`같은 공장에 이미 있는 코드입니다: ${code}`);
  const kind: Post['kind'] = cur?.kind ?? (a.kind === 'fixed' ? 'fixed' : 'line');
  const next = {
    code, name, kind,
    role: kind === 'line' ? LINE_ROLE : ROLES.includes(str(a.role)) ? str(a.role) : cur?.role ?? code,
    unmanned: kind === 'line' && bool(a.unmanned),
    priority: int(a.priority, 0, 99, cur?.priority ?? 5),
    defaultNeed: int(a.defaultNeed, 0, 20, cur?.defaultNeed ?? 1),
    active: a.active === undefined ? true : bool(a.active),
  };
  if (cur) Object.assign(cur, next);
  else s.posts.push({ id: uid('po'), factoryId, sort: Math.max(0, ...s.posts.map((p) => p.sort)) + 1, ...next });
}

function saveStandard(s: State, a: A) {
  const I = ix(s);
  const postId = str(a.postId);
  const productId = str(a.productId) || null;
  if (!I.post.has(postId)) throw new FlowError('라인을 확인하세요.');
  if (productId && !I.product.has(productId)) throw new FlowError('제품을 확인하세요.');
  const gender: Gender = a.gender === 'M' || a.gender === 'F' ? a.gender : '';
  const cur = s.standards.find((x) => x.postId === postId && x.productId === productId);
  if (cur) { cur.need = int(a.need, 0, 20); cur.gender = gender; }
  else s.standards.push({ id: uid('st'), postId, productId, need: int(a.need, 0, 20), gender });
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 필요 인원 고치기. 라인은 「이 라인에서 이 제품을 만들 때」의 기준으로 기억하고, 고정 자리는 기본 인원을 바꾼다. */
function setNeed(s: State, a: A) {
  const post = ix(s).post.get(str(a.postId));
  if (!post) throw new FlowError('자리를 확인하세요.');
  const need = int(a.need, 0, 20);
  if (post.kind === 'fixed') { post.defaultNeed = need; return; }
  const productId = str(a.productId) || null;
  if (productId && !ix(s).product.has(productId)) throw new FlowError('제품을 확인하세요.');
  const cur = s.standards.find((x) => x.postId === post.id && x.productId === productId);
  if (cur) cur.need = need;
  else s.standards.push({ id: uid('st'), postId: post.id, productId, need, gender: '' });
  touch(s);
}

function fridayOf(v: unknown): string {
  const d = dateOf(v);
  if (dow(d) !== 5) throw new FlowError('생산계획 주는 금요일에 시작합니다.');
  return d;
}

function saveAgency(s: State, a: A) {
  const name = str(a.name, 30);
  if (!name) throw new FlowError('업체 이름을 입력하세요.');
  const id = str(a.id);
  if (s.settings.agencies.some((x) => x.name === name && x.id !== id)) throw new FlowError(`이미 있는 업체입니다: ${name}`);
  const cur = s.settings.agencies.find((x) => x.id === id);
  if (cur) { cur.name = name; cur.phone = str(a.phone, 20); return cur.id; }
  const ag = { id: uid('ag').replace(/[^a-z0-9]/gi, ''), name, phone: str(a.phone, 20) };
  s.settings.agencies = [...s.settings.agencies, ag];
  return ag.id;
}

function saveSettings(s: State, a: A) {
  const v = (a.settings ?? {}) as A;
  const st = s.settings;
  st.expiryMin = int(v.expiryMin, 1, 240, st.expiryMin);
  st.shiftHours = int(v.shiftHours, 1, 24, st.shiftHours);
  st.maxWeekHours = int(v.maxWeekHours, 8, 168, st.maxWeekHours);
  st.carryExtraLines = int(v.carryExtraLines, 1, 99, st.carryExtraLines);
  if (TIME.test(str(v.dayStart))) st.dayStart = str(v.dayStart);
  if (TIME.test(str(v.nightStart))) st.nightStart = str(v.nightStart);
  if (st.dayStart >= st.nightStart) throw new FlowError('주간 시작이 야간 시작보다 빨라야 합니다.');
  const w = (v.weights ?? {}) as A;
  for (const k of ['samePost', 'sameProduct', 'sameFactory', 'roleMatch', 'recentSub'] as const) st.weights[k] = int(w[k], 0, 1000, st.weights[k]);
  if (Array.isArray(v.skillRates) && v.skillRates.length === 4) st.skillRates = v.skillRates.map((x, i) => int(x, 0, 100, st.skillRates[i]));
  const pat = str(v.cyclePattern, 60).toUpperCase();
  if (pat) {
    if (!validPattern(pat)) throw new FlowError('교대 주기는 D(주간)·N(야간)·O(휴무) 글자로만 적고, D와 N이 모두 있어야 합니다.');
    st.cyclePattern = pat;
  }
  const off = (v.crewOffsets ?? {}) as A;
  for (const c of ['A', 'B', 'C']) st.crewOffsets[c] = int(off[c], 0, 365, st.crewOffsets[c] ?? 0);
  for (const f of (Array.isArray(a.factories) ? a.factories : []) as A[]) {
    const cur = s.factories.find((x) => x.id === f.id);
    if (!cur) continue;
    if (isDate(f.anchorDate)) cur.anchorDate = f.anchorDate;
    if (str(f.name, 30)) cur.name = str(f.name, 30);
    cur.leaderPhone = str(f.leaderPhone, 20);
  }
}

// ───────────── 관리자 동작 ─────────────

export function adminAction(s: State, now: number, a: A): unknown {
  const result = runAdmin(s, now, a);
  touch(s);
  tidyGroups(s, now); // 다른 방법으로 인원이 찬 부서의 요청은 취소하고 닫는다
  pruneSettings(s, seoul(now).date);
  return result;
}

function runAdmin(s: State, now: number, a: A): unknown {
  const today = seoul(now).date;
  const slot = () => ({ factoryId: factoryOf(s, a.factoryId), date: dateOf(a.date), shift: shiftOf(a.shift) });
  switch (a.type) {
    // 부서 단위 배치(관리자): 사람을 부서 · 구분까지만 넣는다
    // 관리자의 자동 배치: 그 교대에 나오는 사람을 부서별 필요 인원에 맞춘다
    case 'autoDept':
      return autoDept(s, dateOf(a.date), shiftOf(a.shift), now);
    // 자동 배치 뒤 고치기: 사람을 다른 사람으로 바꾼다
    case 'swapPerson':
      return swapPerson(s, { date: dateOf(a.date), shift: shiftOf(a.shift), personId: str(a.personId), withId: str(a.withId) }, now);
    case 'placeGroup':
      placeGroup(s, { ...slot(), group: groupOf(a.group), personId: str(a.personId) }, now);
      return;
    case 'outsourceGroup':
      return { placed: outsourceGroup(s, { ...slot(), group: groupOf(a.group), agencyId: str(a.agencyId), count: int(a.count, 1, 20, 1) }, now) };
    // 앞으로 8일 동안 모자라는 인원을 부서마다 권하는 업체에 한 번에 요청한다
    case 'outsourceAll': {
      const placed = outsourceShortAll(s, seoul(now).date, 8, now);
      if (!placed.length) throw new FlowError('요청할 부족 인원이 없습니다.');
      return { placed, total: placed.reduce((n, x) => n + x.count, 0) };
    }
    case 'outsourceCancel': {
      const n = cancelOutsource(s, { ...slot(), group: groupOf(a.group), agencyId: str(a.agencyId) });
      if (!n) throw new FlowError('취소할 요청이 없습니다.');
      return { cancelled: n };
    }
    case 'requestGroup': {
      const ids = (Array.isArray(a.personIds) ? a.personIds : []).map((x) => str(x)).filter(Boolean).slice(0, 20);
      const r = requestGroup(s, { ...slot(), group: groupOf(a.group) }, ids, now);
      if (!r.sent) throw new FlowError('요청을 보낼 수 있는 사람이 없습니다.');
      return { sent: r.sent };
    }
    // 반장: 그 날짜의 주간 · 야간에 필요한 인원수를 관리자에게 보낸다. 보낸 수가 「배치」의 필요 인원이 된다
    case 'sendNeed': {
      const factoryId = factoryOf(s, a.factoryId);
      const date = dateOf(a.date);
      // 어제 야간은 오늘 새벽까지 이어지므로 하루 전까지는 받는다
      if (date < addDays(seoul(now).date, -1)) throw new FlowError('지난 날짜의 인원수는 보낼 수 없습니다.');
      const by = (a.shifts ?? {}) as A;
      const done: { changed: number; replaced: boolean }[] = [];
      for (const shift of ['day', 'night'] as Shift[]) {
        const v = by[shift] as A | undefined;
        if (!v || typeof v !== 'object') continue;
        const need: Partial<Record<Group, number>> = {};
        // 반장 · OP 는 변동이 없어 받지 않는다
        for (const g of ['M', 'W'] as Group[]) if (v[g] !== undefined && v[g] !== null && v[g] !== '') need[g] = int(v[g], 0, 99);
        if (Object.keys(need).length) done.push(sendNeed(s, { factoryId, date, shift, need }, now));
      }
      if (!done.length) throw new FlowError('보낼 인원수를 입력하세요.');
      return { changed: done.reduce((n, x) => n + x.changed, 0), replaced: done.some((x) => x.replaced) };
    }
    case 'groupNeed': {
      const o = slot();
      const key = `${o.date}|${o.shift}|${grpId(o.factoryId, groupOf(a.group))}`;
      const next = { ...(s.settings.needOverrides ?? {}) };
      if (a.need === null || a.need === undefined || a.need === '') delete next[key]; else next[key] = int(a.need, 0, 99);
      s.settings.needOverrides = next;
      return;
    }
    // 부서 · 구분의 정원(한 교대 기준). 비우면 라인·자리 합계로 돌아간다
    case 'groupQuota': {
      const key = `${factoryOf(s, a.factoryId)}|${groupOf(a.group)}`;
      const next = { ...(s.settings.groupQuota ?? {}) };
      if (a.need === null || a.need === undefined || a.need === '') delete next[key]; else next[key] = int(a.need, 0, 99);
      s.settings.groupQuota = next;
      return;
    }
    case 'giveRest':
      giveRest(s, { personId: str(a.personId), date: dateOf(a.date), shift: shiftOf(a.shift) }, now);
      return;
    case 'personCrew': {
      if (!CREWS.includes(a.crew as Crew)) throw new FlowError('조를 확인하세요.');
      setCrew(s, str(a.id), a.crew as Crew, today);
      return;
    }
    case 'hardPost': {
      const id = str(a.postId);
      if (!ix(s).post.has(id)) throw new FlowError('라인을 확인하세요.');
      const set = new Set(s.settings.hardPosts ?? []);
      if (bool(a.on)) set.add(id); else set.delete(id);
      s.settings.hardPosts = [...set];
      return;
    }
    case 'agencyToken': {
      const ag = s.settings.agencies.find((x) => x.id === a.id);
      if (!ag) throw new FlowError('업체를 확인하세요.');
      if (!ag.token || bool(a.renew)) {
        s.settings.agencies = s.settings.agencies.map((x) => (x.id === ag.id ? { ...x, token: (uid('k') + uid('k')).replace(/[^a-z0-9]/gi, '') } : x));
      }
      return { token: s.settings.agencies.find((x) => x.id === ag.id)!.token };
    }
    case 'importRoster':
      return importRoster(s, (Array.isArray(a.rows) ? a.rows : []) as A[], bool(a.retireMissing), today);

    case 'setPlan': {
      const status = a.status === 'off' ? 'off' : a.status === 'unmanned' ? 'unmanned' : 'run';
      setPlan(s, { date: dateOf(a.date), shift: shiftOf(a.shift), postId: str(a.postId), productId: str(a.productId) || null, status });
      return;
    }
    // 반장: 안 쓰는 라인을 접어 두거나 다시 펼친다
    case 'foldLine':
      foldLine(s, { date: dateOf(a.date), shift: shiftOf(a.shift), postId: str(a.postId), fold: a.fold !== false });
      return;
    case 'autoAssign': {
      const r = autoAssign(s, factoryOf(s, a.factoryId), dateOf(a.date), shiftOf(a.shift), now);
      return { placed: r.placed, removed: r.removed, standby: r.standby, vacancies: r.vacancies };
    }
    case 'confirm':
      confirmBoard(s, factoryOf(s, a.factoryId), dateOf(a.date), shiftOf(a.shift), now);
      return;
    case 'absence': {
      const kinds: AbsenceKind[] = ['absent', 'sick', 'early', 'late'];
      const kind = kinds.includes(a.kind as AbsenceKind) ? (a.kind as AbsenceKind) : 'absent';
      const ab = reportAbsence(s, { personId: str(a.personId), date: dateOf(a.date), shift: shiftOf(a.shift), kind, reportedBy: a.by === 'leader' ? 'leader' : 'support' }, now);
      if (!ab) throw new FlowError('이미 신고된 결근입니다.');
      return { status: ab.status };
    }
    case 'cancelAbsence':
      cancelAbsence(s, str(a.absenceId), now);
      return;
    case 'placeAbsence':
      placeForAbsence(s, str(a.absenceId), str(a.personId), now);
      return;
    case 'request': {
      const ids = (Array.isArray(a.personIds) ? a.personIds : []).map((x) => str(x)).filter(Boolean).slice(0, 10);
      const sent = sendRequests(s, str(a.absenceId), ids, now);
      if (!sent) throw new FlowError('요청을 보낼 수 있는 사람이 없습니다.');
      return { sent };
    }
    case 'placeManual':
      placeManual(s, { factoryId: factoryOf(s, a.factoryId), date: dateOf(a.date), shift: shiftOf(a.shift), postId: str(a.postId), personId: str(a.personId) }, now);
      return;
    case 'replace':
      replaceAssignment(s, str(a.assignmentId), str(a.personId), now);
      return;
    case 'unassign':
      unassign(s, str(a.assignmentId));
      return;
    // 반장: 관리자가 준 명단 안에서 라인에 넣고 뺀다
    case 'toLine':
      toLine(s, { factoryId: factoryOf(s, a.factoryId), date: dateOf(a.date), shift: shiftOf(a.shift), postId: str(a.postId), personId: str(a.personId, 80) }, now);
      return;
    case 'offLine':
      offLine(s, str(a.assignmentId));
      return;
    case 'leaveDecide':
      decideLeave(s, str(a.id), bool(a.approve), now);
      return;

    // 아웃소싱(일용직)
    case 'agencySave':
      return { id: saveAgency(s, a) };
    case 'agencyDelete':
      s.settings.agencies = s.settings.agencies.filter((x) => x.id !== a.id);
      return;
    case 'placeOutsource':
      placeOutsource(s, { factoryId: factoryOf(s, a.factoryId), date: dateOf(a.date), shift: shiftOf(a.shift), postId: str(a.postId), agencyId: str(a.agencyId) }, now);
      return;
    case 'fillOutsource': {
      const filled = fillOutsource(s, { factoryId: factoryOf(s, a.factoryId), date: dateOf(a.date), shift: shiftOf(a.shift), agencyId: str(a.agencyId) }, now);
      if (!filled) throw new FlowError('채울 빈자리가 없습니다.');
      return { filled };
    }

    // 필요 인원 · 주 단위 생산계획
    case 'needSet': {
      if (!a.date) { setNeed(s, a); return; } // 날짜 없이 오면 「이 라인 · 이 제품」의 기준을 바꾼다
      const postId = str(a.postId);
      if (!ix(s).post.has(postId)) throw new FlowError('자리를 확인하세요.');
      const key = `${dateOf(a.date)}|${shiftOf(a.shift)}|${postId}`;
      const next = { ...(s.settings.needOverrides ?? {}) };
      if (a.need === null || a.need === '') delete next[key]; else next[key] = int(a.need, 0, 20);
      s.settings.needOverrides = next;
      return;
    }
    case 'planCells': {
      const status = a.status === 'off' ? 'off' : 'run';
      const cells = (Array.isArray(a.cells) ? a.cells : []).slice(0, 14) as A[];
      const postId = str(a.postId);
      const productId = str(a.productId) || null;
      for (const c of cells) setPlan(s, { date: dateOf(c.date), shift: shiftOf(c.shift), postId, productId, status });
      if (status === 'run' && a.need !== undefined && a.need !== null && a.need !== '') setNeed(s, { postId, productId, need: a.need });
      return { saved: cells.length };
    }
    case 'planWeek': {
      const key = `${factoryOf(s, a.factoryId)}|${fridayOf(a.week)}`;
      const next = { ...s.settings.planWeeks };
      if (bool(a.final)) next[key] = true; else delete next[key];
      s.settings.planWeeks = next;
      return;
    }
    case 'planCopy': {
      // 지난주의 같은 요일·교대 계획을 이번 주에 그대로 적는다
      const factoryId = factoryOf(s, a.factoryId);
      const week = fridayOf(a.week);
      const lines = s.posts.filter((p) => p.factoryId === factoryId && p.kind === 'line' && p.active && !p.unmanned);
      const prev = planWeekShifts(addDays(week, -7));
      const copies = planWeekShifts(week).flatMap((c, i) => lines.map((post) => ({ c, post, from: effectivePlan(s, post, prev[i].date, prev[i].shift) })));
      for (const { c, post, from } of copies) setPlan(s, { date: c.date, shift: c.shift, postId: post.id, productId: from.productId, status: from.status });
      return { saved: copies.length };
    }

    case 'personSave':
      return { id: savePerson(s, a, today).id };
    case 'personRetire': {
      const p = s.people.find((x) => x.id === a.id);
      if (!p) throw new FlowError('없는 근무자입니다.');
      const left = isDate(a.date) ? a.date : today;
      p.active = false; // 기록은 남긴다
      p.leftAt = left;
      // 퇴사일 이후의 배치와 보낸 요청, 대기 중인 휴무 신청은 정리한다
      s.assignments = s.assignments.filter((x) => !(x.personId === p.id && x.date >= left));
      for (const r of s.requests) if (r.personId === p.id && r.status === 'sent') r.status = 'cancelled';
      s.leaves = s.leaves.filter((l) => l.personId !== p.id || l.status !== 'pending');
      return;
    }
    case 'personRehire': {
      const p = s.people.find((x) => x.id === a.id);
      if (!p) throw new FlowError('없는 근무자입니다.');
      p.active = true;
      p.leftAt = null;
      return;
    }
    case 'personDelete':
      deletePerson(s, str(a.id));
      return;
    case 'importPeople':
      return importPeople(s, (Array.isArray(a.rows) ? a.rows : []) as A[], today);
    case 'importPlan':
      return importPlan(s, (Array.isArray(a.rows) ? a.rows : []) as A[]);

    case 'productSave': saveProduct(s, a); return;
    case 'postSave': savePost(s, a); return;
    case 'standardSave': saveStandard(s, a); return;
    case 'standardDelete':
      s.standards = s.standards.filter((x) => x.id !== a.id);
      return;
    case 'settingsSave': saveSettings(s, a); return;
    default:
      throw new FlowError('알 수 없는 동작입니다.');
  }
}

// ───────────── 근무자 동작(허용된 것만) ─────────────

export function workerAction(s: State, now: number, personId: string, a: A): unknown {
  const p = ix(s).person.get(personId);
  if (!p) throw new FlowError('없는 근무자입니다.');
  switch (a.type) {
    case 'report': {
      const { date, shift } = currentDuty(s, p, now);
      if (!shift) throw new FlowError('오늘은 근무일이 아닙니다.');
      if (now >= shiftStartMs(s, date, shift)) throw new FlowError('교대가 이미 시작되었습니다.');
      reportAbsence(s, { personId, date, shift, kind: 'absent', reportedBy: 'self' }, now);
      return;
    }
    case 'undo': {
      const { date } = currentDuty(s, p, now);
      const ab = s.absences.find((x) => x.personId === personId && x.date === date && x.reportedBy === 'self');
      if (ab) cancelAbsence(s, ab.id, now);
      return;
    }
    case 'respond': {
      const result = respondRequest(s, str(a.requestId), personId, bool(a.accept), now);
      tidyGroups(s, now);
      return { result };
    }
    case 'leave': {
      const d = dateOf(a.date);
      const today = seoul(now).date;
      if (d <= today || d > addDays(today, 14)) throw new FlowError('앞으로 14일 안의 날짜만 신청할 수 있습니다.');
      const kind = LEAVE_KINDS.includes(a.kind as never) ? str(a.kind) : '기타';
      requestLeave(s, personId, d, now, kind);
      return;
    }
    case 'avail': {
      // 쉬는 날 「나올 수 있어요」: 결원이 생기면 먼저 연락받는다
      const d = dateOf(a.date);
      const today = seoul(now).date;
      if (d < today || d > addDays(today, 14)) throw new FlowError('앞으로 14일 안의 날짜만 표시할 수 있습니다.');
      if (bool(a.on) && scheduledShift(s, p, d)) throw new FlowError('그날은 원래 근무일입니다.');
      setAvail(s, personId, d, bool(a.on));
      return;
    }
    case 'leaveCancel':
      cancelLeave(s, str(a.id), personId);
      return;
    case 'lang':
      if (LANGS.includes(a.lang as Lang)) p.lang = a.lang as Lang;
      return;
    default:
      throw new FlowError('허용되지 않은 동작입니다.');
  }
}
