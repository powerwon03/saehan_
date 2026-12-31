import type { AbsenceKind, Crew, Shift } from './types';

export const SHIFT_LABEL: Record<Shift, string> = { day: '주간', night: '야간' };
export const KIND_LABEL: Record<AbsenceKind, string> = {
  absent: '결근', sick: '병가', early: '조퇴', late: '지각', leave: '휴무', rest: '휴무 부여', short: '인원 부족',
};
export const KIND_SHORT: Record<AbsenceKind, string> = { absent: '결', sick: '병', early: '조', late: '지', leave: '휴', rest: '휴', short: '' };
/** 조 이름. 화면에는 「A조」, 주간조는 「주간」으로 적는다 */
export const CREW_LABEL: Record<Crew, string> = { A: 'A조', B: 'B조', C: 'C조', DAY: '주간' };
export const CREW_SHORT: Record<Crew, string> = { A: 'A', B: 'B', C: 'C', DAY: '주간' };
export const LANG_LABEL: Record<string, string> = { ko: '한국어', en: 'English', mn: '몽골어', vi: '베트남어', ne: '네팔어' };
export const REPORTER_LABEL: Record<string, string> = { self: '본인', leader: '반장', support: '지원팀' };
export const COMPANY_NAME = '새한 프라텍';
/** 라인에 서는 사람의 역할 */
export const LINE_ROLE = '검사원';
export const ROLES = [LINE_ROLE, '운반', 'OP', 'BOX', '반장', '설비관리', '생산관리'];
export const FLAG_LABEL: Record<string, string> = {
  'no-exp': '이 자리 경험 없음', 'low-skill': '이 자리 경험 적음', role: '역할이 다름', gender: '성별 조건이 다름', hours: '주 최대 근로시간 넘음',
};
/** 부서 안의 구분: M = BOX&운반(남), W = 품질검사(여), F = 반장 · OP 등 고정 인원 */
export const GROUP_LABEL: Record<'M' | 'W' | 'F', string> = { M: 'BOX&운반', W: '품질검사', F: '반장 · OP' };
export const GROUP_GENDER: Record<'M' | 'W' | 'F', string> = { M: '남', W: '여', F: '' };
/** 휴무 신청 사유(근무자가 고른다). 경조사만 근태 평가(출근율)에서 빼고 본다. 병원 · 개인 사정 · 기타는 빠진 날로 센다 */
export const LEAVE_KINDS = ['병원', '경조사', '개인 사정', '기타'] as const;
/** 대체 근무 신청을 받는 범위: 오늘부터 앞으로 한 달(30일) */
export const AVAIL_DAYS = 30;
export const EXCUSED_LEAVE = ['경조사'];
export const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
/** 11/22 */
export const md = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;

/**
 * 다른 부서에서 지원 온 사람 이름 뒤에 붙이는 짧은 부서 표시. 「생산2팀」 → 2, 「생산1팀 PET」 → PET, 「1공장」 → 1
 * (팀 번호 뒤에 이름이 더 있으면 그 이름을 쓴다: 같은 1팀인 PET · PE 를 가려야 한다)
 */
export const deptShort = (name: string) => {
  const m = name.match(/(\d+)\s*(?:팀|공장)\s*(.*)$/);
  return m ? m[2].trim() || m[1] : name;
};
