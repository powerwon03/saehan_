'use client';
// 아웃소싱 업체 담당자 화면(휴대폰): 요청받은 날짜 · 교대 · 부서 · 인원수를 보고 「확인」을 누른다.
// 로그인은 없고, 관리자가 보내 준 주소로만 열린다.
import { useCallback, useEffect, useState } from 'react';
import { get, post, type Any } from '../client';
import { md } from '@/lib/labels';

export default function Agency() {
  const [v, setV] = useState<Any>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState<{ c: string; t: string } | null>(null);

  const load = useCallback(async (p: { c: string; t: string }) => {
    try {
      setV(await get(`/api/agency?c=${encodeURIComponent(p.c)}&t=${encodeURIComponent(p.t)}`));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const next = { c: p.get('c') ?? '', t: p.get('t') ?? '' };
    setQ(next);
    load(next);
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(next); }, 20000);
    return () => clearInterval(timer);
  }, [load]);

  if (err) return <div className="w-wrap"><p className="w-title">주소를 확인해 주세요</p><p className="muted">{err}</p></div>;
  if (!v || !q) return <div className="w-wrap loading">확인 중</div>;

  const upcoming = v.rows.filter((r: Any) => r.date >= v.today);
  const waiting = upcoming.filter((r: Any) => !r.confirmedAt).length;

  return (
    <div className="w-wrap">
      <div className="w-top"><span className="w-link" style={{ cursor: 'default' }}>{v.company}</span></div>
      <p className="w-title">{v.agency} 인원 요청</p>
      <p className="muted" style={{ margin: '0 0 14px' }}>
        {upcoming.length ? `요청 ${upcoming.length}건 · 확인 전 ${waiting}건` : '지금은 요청이 없습니다.'}
      </p>
      {v.rows.map((r: Any) => (
        <div key={`${r.date}${r.shift}${r.factoryId}`} className="card" style={{ padding: 16, marginBottom: 10, opacity: r.date < v.today ? 0.55 : 1 }}>
          <div style={{ fontWeight: 800, fontSize: 17, color: 'var(--navy)' }}>
            {md(r.date)} ({r.weekday}) {r.shift === 'day' ? '주간' : '야간'} <span className="muted" style={{ fontWeight: 600, fontSize: 14 }}>{r.times.start}~{r.times.end}</span>
          </div>
          <div style={{ margin: '4px 0 10px' }}>{r.factory}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {r.male > 0 && <span className="badge" style={{ fontSize: 15, padding: '4px 12px' }}>남 {r.male}명 (BOX&운반)</span>}
            {r.female > 0 && <span className="badge" style={{ fontSize: 15, padding: '4px 12px' }}>여 {r.female}명 (품질검사)</span>}
            <strong style={{ alignSelf: 'center' }}>합계 {r.male + r.female}명</strong>
          </div>
          {r.confirmedAt ? (
            <div className="badge badge-ok" style={{ fontSize: 14, padding: '6px 12px' }}>확인했습니다</div>
          ) : r.date >= v.today ? (
            <button className="w-btn" style={{ width: '100%' }} onClick={async () => {
              try {
                await post('/api/agency', { c: q.c, t: q.t, date: r.date, shift: r.shift, factoryId: r.factoryId });
                await load(q);
              } catch (e) { setErr((e as Error).message); }
            }}>이 인원으로 보내겠습니다 (확인)</button>
          ) : <div className="muted">지난 요청</div>}
        </div>
      ))}
      <p className="muted" style={{ fontSize: 13 }}>인원이 바뀌면 이 화면이 자동으로 바뀝니다. 문의는 새한 프라텍 지원팀으로 연락해 주세요.</p>
    </div>
  );
}
