// 반장 계정이 할 수 있는 일. 반장은 「인원수」 화면만 쓰므로 그 화면이 부르는 것만 연다.
// 순서: 반장이 생산 배대를 보고 그 날짜 · 교대에 필요한 인원수를 보내고, 관리자가 그 수에 맞춰 부서별로 사람을 정한다.
// 누가 어느 라인에 설지는 시스템에서 정하지 않는다(반장의 라인 배치 · 확정 · 결근 등록은 없앴다).
// 관리자(admin)는 모두 할 수 있다. 여기에 없는 화면·동작을 반장이 부르면 403 으로 막는다.

/** 반장이 볼 수 있는 화면(/api/admin/<view>) */
export const LEADER_VIEWS = new Set(['need', 'alerts']);

/** 반장이 할 수 있는 동작(/api/admin/action 의 type) */
export const LEADER_ACTIONS = new Set(['sendNeed']);

export function leaderCan(a: Record<string, unknown>) {
  return LEADER_ACTIONS.has(String(a.type));
}
