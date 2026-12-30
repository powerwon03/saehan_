'use client';
// 근로자 관리 → 「휴무 순번」: 인원이 남는 날 누가 쉴 차례인지 보는 곳.
// 같은 부서 · 조 · 구분 안에서 이름 순서대로 돌아가며 쉰다. 지난번에 누구까지 쉬었는지와 다음 차례를 표시한다.
// 회사 사정으로 쉬고 아직 대체근무를 나오지 않은 사람(대체근무를 먼저 나올 사람)도 함께 표시한다.
import { useEffect, useState } from 'react';
import { get, type Any } from '../client';
import { CREW_SHORT } from '@/lib/labels';

const md = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;

export default function RestOrder({ refresh, say, factory, find }: { refresh: number; say: (m: string, bad?: boolean) => void; factory: string; find: string }) {
  const [d, setD] = useState<Any>(null);
  useEffect(() => {
    get('/api/admin/rest').then(setD).catch((e) => say(e.message, true));
  }, [refresh, say]);
  if (!d) return <div className="loading">불러오는 중</div>;
  const units = d.units.filter((u: Any) => u.factoryId === factory);

  return (
    <div>
      <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
        인원이 남는 날은 같은 조 · 같은 구분 안에서 <strong>이름 순서대로</strong> 돌아가며 쉽니다.
        <span className="rest-key"><span className="badge rest-last">지난번</span> 마지막으로 쉰 사람</span>
        <span className="rest-key"><span className="badge badge-ok">다음</span> 이번에 쉴 차례</span>
        <span className="rest-key"><span className="badge badge-warn">대체 먼저</span> 회사 사정으로 쉬어서 대체근무를 먼저 나올 사람</span>
      </p>
      {!units.length && <div className="muted" style={{ padding: 24, textAlign: 'center' }}>이 부서에 등록된 근무자가 없습니다.</div>}
      <div className="rest-units">
        {units.map((u: Any) => (
          <div key={`${u.crew}|${u.group}`} className="card rest-unit">
            <div className="rest-head">
              <strong>{CREW_SHORT[u.crew as 'A'] ?? u.crew}조</strong>
              {u.gender && <span className={`gtag g-${u.group}`}>{u.gender}</span>}
              <span>{u.label}</span>
              <span className="muted">{u.people.length}명</span>
            </div>
            <ol className="rest-list">
              {u.people.map((p: Any, i: number) => (
                <li key={p.id} className={`${p.last ? 'last' : ''} ${p.next ? 'next' : ''} ${find && (p.name.includes(find) || p.empNo.toLowerCase().includes(find.toLowerCase())) ? 'hit' : ''}`}>
                  <span className="rest-no">{i + 1}</span>
                  <span className="rest-name">{p.name}</span>
                  {p.last && <span className="badge rest-last">지난번 {p.lastRest && md(p.lastRest)}</span>}
                  {p.next && <span className="badge badge-ok">다음</span>}
                  {!p.last && p.lastRest && <span className="muted rest-date">{md(p.lastRest)} 쉼</span>}
                  {p.owed > 0 && <span className="badge badge-warn" title="회사 사정으로 쉰 횟수만큼 대체근무를 나오면 없어집니다">대체 먼저{p.owed > 1 ? ` ${p.owed}` : ''}</span>}
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    </div>
  );
}
