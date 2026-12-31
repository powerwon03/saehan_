// 새한 프라텍 — 데이터 모델. 표(table) 하나가 아래 인터페이스 하나에 대응한다.

export type Shift = 'day' | 'night';
/** A·B·C = 교대조, DAY = 「주간」조(평일 주간만 근무) */
export type Crew = 'A' | 'B' | 'C' | 'DAY';
export type Lang = 'ko' | 'en' | 'mn' | 'vi' | 'ne';
export type Gender = '' | 'M' | 'F';

export interface Factory {
  id: string;
  name: string;
  /** confirm = 확정 한 번, draft-decide = 반장 입안 → 팀장 결정(설계만) */
  approval: 'confirm' | 'draft-decide';
  leaderPhone: string;
  /** 교대 달력 기준일: 이 날 A조가 주기의 첫날(주간 첫날)을 시작한다 */
  anchorDate: string;
}

export interface Post {
  id: string;
  factoryId: string;
  code: string;
  name: string;
  /** line = 설비 라인, fixed = 고정 자리(OP·BOX·운반·반장·설비관리·생산관리) */
  kind: 'line' | 'fixed';
  role: string;
  unmanned: boolean;
  /** 클수록 먼저 지킨다 */
  priority: number;
  defaultNeed: number;
  active: boolean;
  sort: number;
}

export interface Product {
  id: string;
  code: string;
  name: string;
  urgent: boolean;
  active: boolean;
}

/** 표준 인원: 라인 × 제품 → 필요 인원. productId = null 이면 라인 기본값 */
export interface Standard {
  id: string;
  postId: string;
  productId: string | null;
  need: number;
  gender: Gender;
}

/** 생산계획 한 칸: 그날 그 교대 그 라인에서 무엇을 만드나 */
export interface PlanCell {
  id: string;
  date: string;
  shift: Shift;
  postId: string;
  productId: string | null;
  status: 'run' | 'off' | 'unmanned';
}

export interface Person {
  id: string;
  empNo: string;
  name: string;
  /** 소속 회사(새한 · 협력사 이름). 예전 자료에는 직영 · 협력사 · 임시 로 적혀 있다 */
  affiliation: string;
  crew: Crew;
  role: string;
  gender: Gender;
  phone: string;
  factoryId: string;
  lang: Lang;
  fixedPostId: string | null;
  lastPostId: string | null;
  /** 자리별 근무 횟수 */
  experience: Record<string, number>;
  /** 제품별 근무 횟수 */
  productExperience: Record<string, number>;
  /** 예전에 직접 적던 숙련도. 지금은 쓰지 않는다(저장소의 열만 남아 있다) */
  skills: Record<string, number>;
  active: boolean;
  hiredAt: string;
  leftAt: string | null;
}

/** out = 예전 외부(일용직) 인력(지금은 새로 만들지 않는다). 이때 personId 는 사람 표에 없는 `out:업체:성별:난수` 꼴이다 */
export type AssignSource = 'auto' | 'manual' | 'sub' | 'move' | 'out';

export interface Assignment {
  id: string;
  date: string;
  shift: Shift;
  factoryId: string;
  postId: string;
  personId: string;
  source: AssignSource;
  /** 직접 고친 자리 — 다시 자동 배치해도 유지 */
  locked: boolean;
  reason: string;
  /** no-exp, low-skill, role, gender, hours */
  flags: string[];
  /** 근무 이력(experience)에 이미 더했는지 */
  counted: boolean;
  createdAt: string;
}

export interface Board {
  id: string;
  date: string;
  shift: Shift;
  factoryId: string;
  status: 'draft' | 'proposed' | 'confirmed';
  /** 세운(부동) 라인 */
  stoppedPostIds: string[];
}

/**
 * rest = 회사가 준 휴무(인원이 남는 날 쉬게 함 — 근태 평가에서 빠진 날로 세지 않는다)
 * short = 빠진 사람 없이 부서 인원이 모자란 경우(대체 요청을 걸어 두는 기록. personId 는 빈 문자열)
 */
export type AbsenceKind = 'absent' | 'sick' | 'early' | 'late' | 'leave' | 'rest' | 'short';
export type AbsenceStatus = 'pre-board' | 'decided' | 'in-progress' | 'resolved' | 'failed' | 'not-needed';

export interface Absence {
  id: string;
  date: string;
  shift: Shift;
  factoryId: string;
  personId: string;
  postId: string | null;
  kind: AbsenceKind;
  reportedBy: 'self' | 'leader' | 'support';
  reason: string;
  status: AbsenceStatus;
  resolvedPersonId: string | null;
  round: number;
  /** 신고 취소 때 되돌릴 원래 배치 */
  restore: Assignment | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface SubRequest {
  id: string;
  absenceId: string;
  personId: string;
  round: number;
  rank: number;
  status: 'sent' | 'accepted' | 'declined' | 'expired' | 'cancelled';
  sentAt: string;
  expiresAt: string;
  respondedAt: string | null;
}

export interface LeaveRequest {
  id: string;
  personId: string;
  date: string;
  kind: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

/**
 * 근로자에게 가는 일정 변동 알림(화면 안 알림). 근로자가 「확인」을 누르면 seenAt 이 적힌다.
 *  rest = 나오는 날인데 회사 사정으로 쉬게 됨, back = 다시 나오는 날이 됨,
 *  work = 쉬는 날인데 근무하게 됨(관리자가 직접 넣음), cancel = 잡혀 있던 대체 근무가 취소됨
 */
export interface Notice {
  id: string;
  personId: string;
  /**
   * rest 회사 사정 휴무 · back 다시 나오는 날 · work 쉬는 날 근무 · cancel 대체 근무 취소
   * confirm 근무 확정(관리자가 「확정」을 눌렀거나, 확정 뒤에 새로 들어갔거나 부서가 바뀜) · unset 확정된 근무에서 빠짐
   */
  kind: 'rest' | 'back' | 'work' | 'cancel' | 'confirm' | 'unset';
  date: string;
  shift: Shift;
  /** 확정 알림일 때 나갈 부서 */
  factoryId?: string;
  at: string;
  seenAt?: string;
}

export interface Message {
  id: string;
  /** null = 관리자 쪽 알림 */
  personId: string | null;
  body: string;
  channel: 'push' | 'alimtalk' | 'sms' | 'admin';
  at: string;
}

/** 예전 아웃소싱 업체(기능은 뺐고, 저장된 설정을 읽기 위해 모양만 남긴다) */
export interface Agency {
  id: string;
  name: string;
  phone: string;
  /** 업체 담당자가 로그인 없이 요청 현황을 보는 주소에 쓰는 비밀 값 */
  token?: string;
}

export interface Settings {
  /** 요청 응답 기한(분) */
  expiryMin: number;
  /** 교대 1회 인정 시간 */
  shiftHours: number;
  maxWeekHours: number;
  dayStart: string;
  nightStart: string;
  weights: { samePost: number; sameProduct: number; sameFactory: number; roleMatch: number; recentSub: number };
  /** 자리 경험 단계 0~3 별 배치 점수(%) */
  skillRates: number[];
  /** 교대 주기. D = 주간, N = 야간, O = 휴무. 한 글자가 하루 */
  cyclePattern: string;
  /** 조별로 A조보다 며칠 늦게 주기를 시작하는지 */
  crewOffsets: Record<string, number>;
  /** 가동 라인이 이 수 이상이면 운반 1명 추가 */
  carryExtraLines: number;
  /** 데모 시계: 실제 시각에 더하는 분 */
  clockOffsetMin: number;
  /** 예전 아웃소싱 업체 목록(쓰지 않음) */
  agencies: Agency[];
  /** 확정된 주간 생산계획. `공장id|그 주 금요일` → true (없으면 임시) */
  planWeeks: Record<string, boolean>;
  /** 주 최대 근로시간을 넘는 사람을 대체 후보에서 아예 뺄지. 기본은 빼지 않고 경고만 한다(24시간 공장) */
  blockOverHours: boolean;
  /** 「부서별 근무자 배치」 엑셀 양식 맨 아래 공지사항 줄(연락처 등). 없으면 기본 두 줄 */
  formNotice?: string[];
  /**
   * 반장이 관리자에게 보낸 필요 인원의 기록. `날짜|교대|공장id` → 보낸 시각, 마지막으로 수가 바뀐 시각과 내용.
   * 수 자체는 needOverrides 의 부서 단위 값(`grp:공장:구분`)으로 들어간다.
   */
  sentNeed?: Record<string, { at: string; changedAt?: string; change?: string; unseen?: boolean; fresh?: string[] }>;
  /** 그 교대에만 쓰는 필요 인원. `날짜|교대|자리id` → 인원. 자리id 가 `grp:공장:구분` 이면 부서 단위 */
  needOverrides: Record<string, number>;
  /**
   * 부서 · 구분의 정원(한 교대에 서는 인원). `공장id|구분` → 인원. 실제 「교대 근무표」 양식의 조별 자리 수와 같다.
   * 정해 두면 「배치」 화면의 필요 인원이 이 값이 된다. 없으면 라인·자리 필요 인원의 합계를 쓴다.
   */
  groupQuota?: Record<string, number>;
  /**
   * 체험 회사를 만들 때 실제 이름을 그대로 쓸지(실제 회사의 설정에서만 읽는다). 기본은 가상 이름.
   * 켜도 전화번호와 사번은 언제나 가상으로 바꾼다. 체험 회사는 비밀번호 없이 들어가므로 켜면 누구나 이름을 볼 수 있다.
   */
  demoRealNames?: boolean;
  /** 어려운 라인: 같은 사람이 계속 서지 않게 돌아가며 배정한다 */
  hardPosts: string[];
  /**
   * 대체 근무 신청(쉬는 날에 나올 수 있다는 표시). `날짜|교대` → 사람 id 목록.
   * 예전에 교대 구분 없이 남긴 표시는 `날짜` 만 있는 키이고, 주간 · 야간 모두 신청한 것으로 본다
   */
  avail: Record<string, string[]>;
  /** 예전 아웃소싱 업체의 확인(쓰지 않음) */
  agencyConfirm: Record<string, string>;
  /**
   * 관리자가 「배치」에서 「자동 배치」를 누른 교대. 키 = 날짜|교대, 값 = 누른 시각.
   * 누르기 전에는 부서 명단이 비어 보이고, 반장은 그 교대의 라인 배치를 시작할 수 없다.
   */
  deptDone?: Record<string, string>;
  /** 근로자에게 보낸 일정 변동 알림(최근 것만 남긴다) */
  notices?: Notice[];
  /**
   * 관리자가 「확정」을 누른 교대. 키 = 날짜|교대. at = 누른 시각, placed = 그때 나오기로 된 사람 → 나갈 부서.
   * 확정 뒤에도 고칠 수 있고, 고치면 달라진 사람에게만 다시 알린다(placed 를 지금 명단으로 바꿔 둔다).
   */
  deptConfirm?: Record<string, { at: string; placed: Record<string, string> }>;
  /**
   * 한 달 근태 평가를 다음 달 휴무 순번에 반영할지(관리자가 켜고 끈다. 기본은 끔 = 직무코드 번호 순서).
   * 켜면 지난달에 개인 사정으로 빠진 날이 적은 사람 → 대체 근무를 많이 나온 사람 순서로 먼저 쉰다.
   */
  evalRotation?: boolean;
}

export interface State {
  factories: Factory[];
  posts: Post[];
  products: Product[];
  standards: Standard[];
  plan: PlanCell[];
  people: Person[];
  assignments: Assignment[];
  boards: Board[];
  absences: Absence[];
  requests: SubRequest[];
  leaves: LeaveRequest[];
  messages: Message[];
  settings: Settings;
}

export const COLLECTIONS = [
  'factories', 'posts', 'products', 'standards', 'plan', 'people',
  'assignments', 'boards', 'absences', 'requests', 'leaves', 'messages',
] as const;
export type Collection = (typeof COLLECTIONS)[number];
