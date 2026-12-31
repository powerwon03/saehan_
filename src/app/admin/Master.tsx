'use client';
// 관리 → 정원 · 비밀번호: 부서별 정원, 관리자 비밀번호 바꾸기, 반장 계정 비밀번호 정하기.
// 제품 · 생산 라인은 반장이 하는 일이라 관리자 화면에 두지 않는다(반장 화면에도 아직 넣지 않았다). 필요 인원은 배치 화면에서 − / + 로 정한다.
import { useEffect, useState } from 'react';
import { get, type Any } from '../client';
import type { TabProps } from './page';
import { GROUP_GENDER, GROUP_LABEL } from '@/lib/labels';

const GROUPS = ['M', 'W', 'F'] as const;

export default function Master({ act, refresh, say, me }: TabProps) {
  const [d, setD] = useState<Any>(null);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [leaderPw, setLeaderPw] = useState('');
  const [leaderSet, setLeaderSet] = useState<boolean>(!!me.leaderReady);

  useEffect(() => {
    get('/api/admin/master').then(setD).catch((e) => say(e.message, true));
  }, [refresh, say]);
  if (!d) return <div className="loading">불러오는 중</div>;

  return (
    <div style={{ maxWidth: 1100 }}>
      <div className="toolbar">
        <h1 style={{ fontSize: 20 }}>정원 · 비밀번호</h1>
        <span className="muted">저장소: {me.storage?.kind === 'supabase' ? 'Supabase' : '이 컴퓨터의 파일'}</span>
      </div>
      <h2 style={{ fontSize: 17, margin: '4px 0 6px' }}>부서별 정원 <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>한 교대에 서는 인원 · 「교대 근무표」 양식의 조별 자리 수</span></h2>
      <p className="muted" style={{ fontSize: 13, margin: '0 0 10px' }}>
        정원은 티오(자리 수)일 뿐, 그날 필요한 인원이 아닙니다. 「배치」 화면의 필요 인원은 반장이 「인원수」에서 보낸 수입니다.
      </p>
      <table className="grid" style={{ maxWidth: 560 }}>
        <thead><tr><th>부서</th>{GROUPS.map((g) => <th key={g}>{GROUP_GENDER[g] ? `${GROUP_GENDER[g]} ` : ''}{GROUP_LABEL[g]}</th>)}<th>계</th></tr></thead>
        <tbody>
          {d.factories.map((f: Any) => {
            const q = (g: string): number | undefined => d.settings.groupQuota?.[`${f.id}|${g}`];
            const all = GROUPS.map(q);
            return (
              <tr key={f.id}>
                <td><strong>{f.name}</strong></td>
                {GROUPS.map((g) => (
                  <td key={`${g}-${q(g) ?? ''}`}>
                    <input type="number" min={0} max={99} defaultValue={q(g) ?? ''} placeholder="-" aria-label={`${f.name} ${GROUP_LABEL[g]} 정원`}
                      style={{ width: 90, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border)' }}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v === String(q(g) ?? '')) return;
                        void act({ type: 'groupQuota', factoryId: f.id, group: g, need: v === '' ? null : Number(v) }, '정원을 저장했습니다.');
                      }} />
                  </td>
                ))}
                <td>{all.every((x) => x !== undefined) ? `${all.reduce((n: number, x) => n + (x ?? 0), 0)}명` : '-'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {!me.session.demo && (
        <>
          <h2 style={{ fontSize: 17, margin: '24px 0 10px' }}>관리자 비밀번호 바꾸기</h2>
          <form className="inline-form" onSubmit={async (e) => {
            e.preventDefault();
            if (await act({ type: 'adminPassword', ...pw }, '비밀번호를 바꿨습니다.')) setPw({ current: '', next: '' });
          }}>
            <input type="password" placeholder="지금 비밀번호" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
            <input type="password" placeholder="새 비밀번호 (8자 이상)" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
            <button className="btn" disabled={!pw.current || pw.next.length < 8}>바꾸기</button>
          </form>

          <h2 style={{ fontSize: 17, margin: '24px 0 6px' }}>
            반장 계정 {leaderSet ? <span className="badge badge-ok">사용 중</span> : <span className="badge badge-warn">비밀번호 미정</span>}
          </h2>
          <p className="muted" style={{ fontSize: 13, margin: '0 0 10px' }}>
            반장은 아이디 <strong>leader</strong>(또는 「반장」)와 아래 비밀번호로 로그인하고, 「인원수」 화면만 씁니다.
            {leaderSet ? ' 새로 정하면 전에 쓰던 비밀번호는 못 쓰고, 잠긴 계정도 풀립니다.' : ' 비밀번호를 정해야 반장이 로그인할 수 있습니다.'}
          </p>
          <form className="inline-form" onSubmit={async (e) => {
            e.preventDefault();
            if (await act({ type: 'leaderPassword', next: leaderPw }, '반장 계정 비밀번호를 정했습니다.')) { setLeaderPw(''); setLeaderSet(true); }
          }}>
            <input type="password" placeholder="반장 비밀번호 (6자 이상)" autoComplete="new-password" value={leaderPw} onChange={(e) => setLeaderPw(e.target.value)} aria-label="반장 비밀번호" />
            <button className="btn" disabled={leaderPw.length < 6}>{leaderSet ? '다시 정하기' : '정하기'}</button>
          </form>
        </>
      )}

    </div>
  );
}
