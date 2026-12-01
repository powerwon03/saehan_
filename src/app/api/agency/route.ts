import { api, body, HttpError } from '@/server/session';
import { mutate, read } from '@/server/store';
import { agencyView } from '@/server/views';
import { isDate, iso } from '@/lib/dates';

// 아웃소싱 업체 담당자용: 로그인 없이 주소에 든 비밀 값(token)으로 그 업체의 요청만 본다.
// 볼 수 있는 것은 날짜 · 교대 · 부서 · 인원수뿐이고(근무자 이름 없음), 할 수 있는 것은 「확인」뿐이다.

const CODE = /^[a-z0-9-]{2,30}$/;

function ids(c: unknown, t: unknown) {
  const company = String(c ?? '');
  const token = String(t ?? '');
  if (!CODE.test(company) || token.length < 16) throw new HttpError(404, '주소를 다시 확인해 주세요.');
  return { company, token };
}

export async function GET(req: Request) {
  return api(async () => {
    const q = new URL(req.url).searchParams;
    const { company, token } = ids(q.get('c'), q.get('t'));
    const v = await read(company, (s, now) => agencyView(s, now, token)).catch(() => null);
    if (!v) throw new HttpError(404, '주소를 다시 확인해 주세요.');
    return v;
  });
}

/** 업체 담당자가 그 날짜 · 교대 · 부서의 요청 인원을 확인(확정)했다고 표시한다. */
export async function POST(req: Request) {
  return api(async () => {
    const b = await body(req);
    const { company, token } = ids(b.c, b.t);
    const date = b.date;
    const shift = b.shift;
    if (!isDate(date) || (shift !== 'day' && shift !== 'night')) throw new HttpError(400, '잘못된 요청입니다.');
    const ok = await mutate(company, (s, now) => {
      const v = agencyView(s, now, token);
      const ag = s.settings.agencies.find((x) => x.token === token);
      const row = v?.rows.find((r) => r.date === date && r.shift === shift && r.factoryId === String(b.factoryId ?? ''));
      if (!v || !ag || !row) return false;
      s.settings.agencyConfirm = { ...(s.settings.agencyConfirm ?? {}), [`${ag.id}|${row.date}|${row.shift}|${row.factoryId}`]: iso(now) };
      s.messages.push({ id: `ms_${now}_${ag.id}`, personId: null, body: `${ag.name} 확인 · ${row.date} ${row.shift === 'day' ? '주간' : '야간'} ${row.factory} ${row.male + row.female}명`, channel: 'admin', at: iso(now) });
      return true;
    }).catch(() => false);
    if (!ok) throw new HttpError(404, '요청을 찾을 수 없습니다.');
    return { ok: true };
  }, true);
}
