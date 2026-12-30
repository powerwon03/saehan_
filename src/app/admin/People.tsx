'use client';
// 근로자 관리는 두 화면으로 나뉜다(맨 위 밑줄 탭): 「명단」= 사람을 등록 · 수정하는 곳, 「근태 평가」= 한 달 출근 기록을 보는 곳.
// 명단: 신규 입사 등록, 수정, 퇴사 처리(기록은 남김)·복직·완전 삭제, 근태 평가, 로그인 잠금 풀기.
import { useEffect, useState } from 'react';
import { get, type Any } from '../client';
import type { TabProps } from './page';
import { CREW_SHORT, LINE_ROLE, ROLES } from '@/lib/labels';
import Eval from './Eval';
import RestOrder from './RestOrder';

const CREWS = ['A', 'B', 'C', 'DAY'] as const;
const CREW_NAME: Record<string, string> = { A: 'A조', B: 'B조', C: 'C조', DAY: '주간 고정' };

export default function People({ act, refresh, say, go }: TabProps) {
  const [d, setD] = useState<Any>(null);
  const [view, setView] = useState<'list' | 'eval' | 'rest'>('list');
  const [status, setStatus] = useState<'active' | 'left' | 'all'>('active');
  const [factory, setFactory] = useState('');
  const [find, setFind] = useState('');
  const [noPhone, setNoPhone] = useState(false);
  const [edit, setEdit] = useState<Any>(null);

  useEffect(() => {
    get('/api/admin/people').then((r) => { setD(r); setFactory((f) => f || r.factories[0]?.id || ''); }).catch((e) => say(e.message, true));
  }, [refresh, say]);
  if (!d) return <div className="loading">불러오는 중</div>;

  const list = d.people
    .filter((p: Any) => status === 'all' || (status === 'active' ? p.active : !p.active))
    .filter((p: Any) => p.factoryId === factory)
    .filter((p: Any) => !find || p.name.includes(find) || p.empNo.toLowerCase().includes(find.toLowerCase()))
    .filter((p: Any) => !noPhone || !p.phone);
  // 고를 수 있는 직무코드를 부서 · 조별로 묶는다(근무조 칸처럼 고르는 목록)
  const codeGroups: { label: string; codes: string[] }[] = [];
  for (const c of d.codes as Any[]) {
    const label = `${d.factories.find((f: Any) => f.id === c.factoryId)?.name ?? ''} · ${c.crew}조`;
    const g = codeGroups.find((x) => x.label === label);
    if (g) g.codes.push(c.code); else codeGroups.push({ label, codes: [c.code] });
  }
  const active = d.people.filter((p: Any) => p.active).length;
  // 결원이 생기면 쉬는 사람에게 전화로 연락하므로 모든 재직자의 연락처가 있어야 한다
  const missing = d.people.filter((p: Any) => p.active && !p.phone).length;

  return (
    <div>
      <div className="subtabs" role="tablist" aria-label="근로자 관리">
        <button role="tab" aria-selected={view === 'list'} className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>명단</button>
        <button role="tab" aria-selected={view === 'eval'} className={view === 'eval' ? 'on' : ''} onClick={() => setView('eval')}>근태 평가</button>
        <button role="tab" aria-selected={view === 'rest'} className={view === 'rest' ? 'on' : ''} onClick={() => setView('rest')}>휴무 순번</button>
        {view === 'list' && (
          <span className="side">
            <span className="muted">재직 {active}명 · 퇴사 {d.people.length - active}명</span>
            <a className="btn btn-sm" href="#import" onClick={(e) => { e.preventDefault(); go('import'); }}>엑셀 일괄 등록</a>
            <button className="btn btn-sm btn-primary" onClick={() => setEdit('new')}>신규 입사자 등록</button>
          </span>
        )}
      </div>
      <div className="toolbar">
        <div className="seg">
          {d.factories.map((f: Any) => (
            <button key={f.id} className={factory === f.id ? 'on' : ''} onClick={() => setFactory(f.id)}>{f.name}</button>
          ))}
        </div>
        {view === 'list' && (
          <div className="seg">
            <button className={status === 'active' ? 'on' : ''} onClick={() => setStatus('active')}>재직</button>
            <button className={status === 'left' ? 'on' : ''} onClick={() => setStatus('left')}>퇴사</button>
            <button className={status === 'all' ? 'on' : ''} onClick={() => setStatus('all')}>전체</button>
          </div>
        )}
        <input className="hr-search" placeholder="이름·직무코드 찾기" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      {view === 'list' && (missing > 0 || noPhone) && (
        <div className="notice-bar" style={{ borderRadius: 8, marginBottom: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>연락처가 없는 재직자 {missing}명 — 결원이 생기면 쉬는 사람에게 전화로 연락하므로 모두 입력해 주세요.</span>
          <button className="btn btn-sm" onClick={() => { setNoPhone(!noPhone); setStatus('active'); setView('list'); }}>{noPhone ? '전체 보기' : '연락처 없는 사람만 보기'}</button>
        </div>
      )}

      {view === 'rest' ? (
        <RestOrder refresh={refresh} say={say} factory={factory} find={find} />
      ) : view === 'eval' ? (
        <Eval refresh={refresh} say={say} factory={d.factories.find((f: Any) => f.id === factory)?.name ?? ''} find={find} />
      ) : (
        <div className="table-scroll">
          <table className="grid people-grid">
            <thead>
              <tr style={{ whiteSpace: 'nowrap' }}><th>이름</th><th>근무부서</th><th>근무조</th><th>직무코드</th><th>소속 · 역할</th><th>연락처</th><th>입사일</th>{status !== 'active' && <th>상태</th>}<th style={{ width: 150 }} /></tr>
            </thead>
            <tbody>
              {list.map((p: Any) => (
                  <tr key={p.id} style={{ opacity: p.active ? 1 : 0.6 }}>
                    <td style={{ whiteSpace: 'nowrap' }}><strong>{p.name}</strong>{d.locked.includes(p.id) && <span className="badge badge-danger" style={{ marginLeft: 6 }}>잠김</span>}</td>
                    <td>
                      {p.active ? (
                        <select className="crew-sel" value={p.factoryId} aria-label={`${p.name} 근무부서`} title="부서를 바꾸면 배치표에 바로 반영됩니다"
                          onChange={(e) => act({ type: 'personPlace', id: p.id, factoryId: e.target.value }, `${p.name} 님을 ${d.factories.find((f: Any) => f.id === e.target.value)?.name ?? ''}(으)로 옮겼습니다. 그 부서 목록에서 볼 수 있습니다.`)}>
                          {d.factories.map((f: Any) => <option key={f.id} value={f.id}>{f.name}</option>)}
                        </select>
                      ) : d.factories.find((f: Any) => f.id === p.factoryId)?.name ?? ''}
                    </td>
                    <td>
                      {p.active ? (
                        <select className="crew-sel" value={p.crew} aria-label={`${p.name} 근무조`} title="조를 바꾸면 배치표에 바로 반영됩니다"
                          onChange={(e) => act({ type: 'personPlace', id: p.id, crew: e.target.value }, `${p.name} 님을 ${CREW_NAME[e.target.value]}(으)로 바꿨습니다. 배치표에 바로 반영됩니다.`)}>
                          {CREWS.map((c) => <option key={c} value={c}>{CREW_NAME[c]}</option>)}
                        </select>
                      ) : CREW_SHORT[p.crew as 'A'] ?? p.crew}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {!p.active ? p.empNo : d.codes.length ? (
                        // 직무코드를 고르면 그 코드의 부서 · 조 · 남녀로 함께 바뀐다. 아직 아무도 쓰지 않는 번호만 나온다
                        <select className="crew-sel code-sel" value={p.empNo} aria-label={`${p.name} 직무코드`}
                          title="직무코드를 고르면 근무부서 · 근무조 · 남녀(M 남자, W 여자)도 코드에 맞춰 바뀝니다. 아직 아무도 쓰지 않는 번호만 나옵니다."
                          onChange={(e) => act({ type: 'personPlace', id: p.id, empNo: e.target.value }, `${p.name} 님의 직무코드를 ${e.target.value}(으)로 바꿨습니다. 근무부서 · 근무조도 코드에 맞췄습니다.`)}>
                          <option value={p.empNo}>{p.empNo}</option>
                          {codeGroups.map((g) => (
                            <optgroup key={g.label} label={g.label}>
                              {g.codes.map((c) => <option key={c} value={c}>{c}</option>)}
                            </optgroup>
                          ))}
                        </select>
                      ) : (
                        <input key={`${p.id}|${p.empNo}`} className="crew-sel code-in" defaultValue={p.empNo} maxLength={20} aria-label={`${p.name} 직무코드`}
                          title="직무코드를 고치고 Enter 를 누르거나 다른 곳을 누르면 저장됩니다. 코드에 맞춰 근무부서 · 근무조 · 남녀(M 남자, W 여자)도 함께 바뀝니다(예: PET1-AW3 = PET1 · A조 · 여자). 근무자는 이 직무코드로 로그인합니다."
                          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = p.empNo; e.currentTarget.blur(); } }}
                          onBlur={async (e) => {
                            const el = e.currentTarget;
                            const v = el.value.trim();
                            if (v === p.empNo) { el.value = p.empNo; return; }
                            if (!(await act({ type: 'personPlace', id: p.id, empNo: v }, `${p.name} 님의 직무코드를 ${v}(으)로 바꿨습니다.${/^.+-[ABC][MW]\d+$/i.test(v) ? ' 근무부서 · 근무조도 코드에 맞췄습니다.' : ''}`))) el.value = p.empNo;
                          }} />
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{p.affiliation} · {p.role}{p.fixedPostId ? ' (지정)' : ''}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{p.phone || (p.active ? <span className="badge badge-danger">없음</span> : '-')}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{p.hiredAt || '-'}</td>
                    {status !== 'active' && <td style={{ whiteSpace: 'nowrap' }}>{p.active ? <span className="badge badge-ok">재직</span> : <span className="badge">퇴사 {p.leftAt}</span>}</td>}
                    <td>
                      <span style={{ display: 'flex', gap: 6, flexWrap: 'nowrap', whiteSpace: 'nowrap' }}>
                        <button className="btn btn-sm" onClick={() => setEdit(p)}>수정</button>
                        {p.active ? (
                          <button className="btn btn-sm" onClick={() => {
                            const day = prompt(`${p.name} 님 퇴사일 (YYYY-MM-DD)`, d.today);
                            if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) void act({ type: 'personRetire', id: p.id, date: day });
                          }}>퇴사 처리</button>
                        ) : (
                          <>
                            <button className="btn btn-sm" onClick={() => act({ type: 'personRehire', id: p.id })}>복직</button>
                            <button className="btn btn-sm danger-text" onClick={() => confirm(`${p.name} 님을 완전히 삭제할까요?\n근무·결근·휴무 기록도 함께 지워지고 되돌릴 수 없습니다.`) && void act({ type: 'personDelete', id: p.id })}>삭제</button>
                          </>
                        )}
                      </span>
                    </td>
                  </tr>
              ))}
              {!list.length && <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>해당하는 근로자가 없습니다.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {edit && <PersonDialog d={d} person={edit === 'new' ? null : edit} defaultFactory={factory} act={act} onClose={() => setEdit(null)} />}
    </div>
  );
}

function PersonDialog({ d, person, defaultFactory, act, onClose }: { d: Any; person: Any; defaultFactory: string; act: TabProps['act']; onClose: () => void }) {
  const [f, setF] = useState<Any>(() => person ? {
    empNo: person.empNo, name: person.name, affiliation: person.affiliation, crew: person.crew, role: person.role, gender: person.gender || 'F',
    phone: person.phone, factoryId: person.factoryId, lang: person.lang, hiredAt: person.hiredAt, fixedPostId: person.fixedPostId ?? '',
  } : {
    empNo: '', name: '', affiliation: '', crew: 'A', role: LINE_ROLE, gender: 'F', phone: '',
    factoryId: defaultFactory, lang: 'ko', hiredAt: d.today, fixedPostId: '',
  });
  const [err, setErr] = useState('');
  const set = (k: string, v: Any) => setF((x: Any) => ({ ...x, [k]: v }));
  const locked = person && d.locked.includes(person.id);

  return (
    <div className="popover" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="dlg-x" aria-label="닫기" onClick={onClose}>×</button>
        <h3 style={{ marginBottom: 12 }}>{person ? `${person.name} 정보 수정` : '신규 입사자 등록'}</h3>
        <div className="form-grid">
          <label>직무코드<input value={f.empNo} onChange={(e) => set('empNo', e.target.value)} placeholder="예: PET1-AW3" /></label>
          <label>이름<input value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus={!person} /></label>
          <label>공장
            <select value={f.factoryId} onChange={(e) => set('factoryId', e.target.value)}>
              {d.factories.map((x: Any) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label>조
            <select value={f.crew} onChange={(e) => set('crew', e.target.value)}>
              {CREWS.map((c) => <option key={c} value={c}>{c === 'DAY' ? '주간 고정' : `${c}조`}</option>)}
            </select>
          </label>
          <label>소속
            <input list="aff-list" value={f.affiliation} onChange={(e) => set('affiliation', e.target.value)} placeholder="새한 · 협력사 이름" />
            <datalist id="aff-list">{[...new Set<string>(d.people.map((x: Any) => x.affiliation).filter(Boolean))].map((x) => <option key={x} value={x} />)}</datalist>
          </label>
          <label>역할
            <select value={f.role} onChange={(e) => set('role', e.target.value)}>{ROLES.map((x) => <option key={x}>{x}</option>)}</select>
          </label>
          <label>성별
            <select value={f.gender} onChange={(e) => set('gender', e.target.value)}><option value="F">여</option><option value="M">남</option></select>
          </label>
          <label>전화<input value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="010-0000-0000" /></label>
          <label>입사일<input type="date" value={f.hiredAt ?? ''} onChange={(e) => set('hiredAt', e.target.value)} /></label>
          <label>지정 자리
            <select value={f.fixedPostId ?? ''} onChange={(e) => set('fixedPostId', e.target.value)}>
              <option value="">없음</option>
              {d.posts.filter((p: Any) => p.factoryId === f.factoryId && p.kind === 'fixed').map((p: Any) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
            </select>
          </label>
        </div>
        {person && (
          <div className="account-box">
            <div className="dlg-label">로그인</div>
            <div className="account-row">
              <span>
                직무코드 <strong>{person.empNo}</strong> + 비밀번호 (처음에는 전화번호 뒤 4자리 <strong>{person.phone.replace(/\D/g, '').slice(-4) || '-'}</strong>)
                {locked && <span className="badge badge-danger" style={{ marginLeft: 8 }}>잠김 (5번 틀림)</span>}
              </span>
              <button className="btn btn-sm" title="잠금을 풀고 비밀번호를 전화번호 뒤 4자리로 되돌립니다"
                onClick={() => act({ type: 'unlock', personId: person.id }, '잠금을 풀고 비밀번호를 처음 값으로 되돌렸습니다.')}>
                {locked ? '잠금 풀기' : '비밀번호 초기화'}
              </button>
            </div>
          </div>
        )}
        {err && <div className="login-err" style={{ marginTop: 10 }}>{err}</div>}
        <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" onClick={async () => {
            if (!f.name.trim()) return setErr('이름을 적어 주세요');
            if (!f.empNo.trim()) return setErr('직무코드를 적어 주세요');
            if (await act({ type: 'personSave', id: person?.id, ...f })) onClose();
          }}>{person ? '저장' : '등록'}</button>
        </div>
      </div>
    </div>
  );
}
