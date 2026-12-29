// 반장 계정이 할 수 있는 일. 반장은 「라인 배치」 화면만 쓰므로 그 화면이 부르는 것만 연다.
// 관리자(admin)는 모두 할 수 있다. 여기에 없는 화면·동작을 반장이 부르면 403 으로 막는다.

/** 반장이 볼 수 있는 화면(/api/admin/<view>) */
export const LEADER_VIEWS = new Set(['board', 'slot', 'alerts']);

/** 반장이 할 수 있는 동작(/api/admin/action 의 type) */
export const LEADER_ACTIONS = new Set([
  'setPlan', 'needSet', 'autoAssign', 'confirm',
  'placeManual', 'replace', 'unassign',
  'absence', 'cancelAbsence', 'placeAbsence', 'request',
  'placeOutsource', 'fillOutsource', 'agencySave',
]);

export function leaderCan(a: Record<string, unknown>) {
  if (!LEADER_ACTIONS.has(String(a.type))) return false;
  // 날짜 없는 needSet 은 「라인 · 제품」 기준 인원을 바꾸는 것이라 관리자만 한다
  if (a.type === 'needSet' && !a.date) return false;
  // 업체는 이름만 새로 등록할 수 있다(있는 업체의 연락처 등은 못 고친다)
  if (a.type === 'agencySave' && a.id) return false;
  return true;
}
