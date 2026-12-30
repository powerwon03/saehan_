// 반장 계정이 할 수 있는 일. 반장은 「라인 배치」 화면만 쓰므로 그 화면이 부르는 것만 연다.
// 순서: 반장이 먼저 그 날짜 · 교대에 필요한 인원수를 보내고, 관리자가 그 수에 맞춰 부서별로 사람을 정한다(대체 · 아웃소싱 포함).
// 그다음 반장은 그 명단 안에서 라인만 정한다.
// 그래서 자동 배치, 쉬는 사람에게 요청, 아웃소싱 요청은 반장에게 열지 않는다.
// 관리자(admin)는 모두 할 수 있다. 여기에 없는 화면·동작을 반장이 부르면 403 으로 막는다.

/** 반장이 볼 수 있는 화면(/api/admin/<view>) */
export const LEADER_VIEWS = new Set(['board', 'alerts', 'need']);

/** 반장이 할 수 있는 동작(/api/admin/action 의 type) */
export const LEADER_ACTIONS = new Set([
  'sendNeed',
  'setPlan', 'needSet', 'confirm',
  'toLine', 'offLine', 'foldLine',
  'absence', 'cancelAbsence',
]);

export function leaderCan(a: Record<string, unknown>) {
  if (!LEADER_ACTIONS.has(String(a.type))) return false;
  // 날짜 없는 needSet 은 「라인 · 제품」 기준 인원을 바꾸는 것이라 관리자만 한다
  if (a.type === 'needSet' && !a.date) return false;
  return true;
}
