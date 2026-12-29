import { api, body, HttpError, requireStaff } from '@/server/session';
import { getCompany, mutate, resetDemo } from '@/server/store';
import { checkAdminPassword, LEADER_ID, resetWorker, setPassword } from '@/server/accounts';
import { leaderCan } from '@/server/roles';
import { adminAction } from '@/server/actions';
import { pinDemoClock } from '@/lib/demo';

export async function POST(req: Request) {
  return api(async () => {
    const s = await requireStaff();
    const a = await body(req);
    // 반장은 「라인 배치」 화면의 동작만 할 수 있다
    if (s.r === 'leader' && !leaderCan(a)) throw new HttpError(403, '반장 계정으로는 할 수 없는 일입니다.');
    a.by = s.r; // 누가 했는지는 서버가 정한다(결근 신고자 표시)
    switch (a.type) {
      // 계정과 체험 기능은 회사 데이터 밖의 일이라 따로 처리한다.
      case 'unlock':
        await resetWorker(s.c, String(a.personId ?? ''));
        return { ok: true };
      case 'adminPassword': {
        const next = String(a.next ?? '');
        if (next.length < 8) throw new HttpError(400, '새 비밀번호는 8자 이상이어야 합니다.');
        if (!(await checkAdminPassword(s.c, s.id, String(a.current ?? '')))) throw new HttpError(400, '지금 비밀번호가 맞지 않습니다.');
        await setPassword(s.c, 'admin', s.id, next);
        return { ok: true };
      }
      // 반장 계정의 비밀번호는 관리자가 정한다(잠금도 함께 풀린다)
      case 'leaderPassword': {
        if ((await getCompany(s.c))?.demo) throw new HttpError(400, '체험 회사에서는 비밀번호를 쓰지 않습니다.');
        const next = String(a.next ?? '');
        if (next.length < 6) throw new HttpError(400, '반장 비밀번호는 6자 이상이어야 합니다.');
        await setPassword(s.c, 'leader', LEADER_ID, next);
        return { ok: true };
      }
      case 'demoReset':
        await resetDemo(s.c);
        return { ok: true };
      case 'demoClock': {
        if (!(await getCompany(s.c))?.demo) throw new HttpError(400, '체험 회사에서만 쓸 수 있습니다.');
        await mutate(s.c, (st) => {
          st.settings.clockOffsetMin = 24 * 60; // 일부러 어긋나게 한 뒤 교대 시작 1시간 전으로 맞춘다
          pinDemoClock(st, Date.now());
        });
        return { ok: true };
      }
      default:
        return (await mutate(s.c, (st, now) => adminAction(st, now, a))) ?? { ok: true };
    }
  }, true);
}
