'use client';
// 관리자 화면(PC). 위쪽 메뉴는 매일 쓰는 것만: 배치 · 휴무 승인 · 근로자 관리 · 아웃소싱
// 「배치」는 관리자(지원팀)가 부서까지만 정하는 화면이고, 「라인 배치」는 반장이 어느 라인에 설지 정하는 화면이다.
// 그래서 계정에 따라 메뉴가 다르다: 관리자(admin)에게는 「라인 배치」가 없고, 반장(leader)에게는 「라인 배치」만 있다.
// 서버도 같은 기준으로 막는다(src/server/roles.ts).
// 가끔 쓰는 것(제품 · 라인, 관리자 비밀번호, 엑셀 가져오기)은 오른쪽 위 「관리」 버튼 안에 모았다.
// 「설정」 메뉴는 뺐다. 근무시간·교대 주기·배치 점수 등을 고치는 화면은 SettingsTab.tsx 에 그대로 있다.
// 「생산계획」 메뉴도 뺐다. 라인별 생산 제품은 「라인 배치」에서 교대마다 고른다. 주 단위로 적는 화면은 Plan.tsx 에 그대로 있다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { get, post, type Any } from '../client';
import Board from './Board';
import Dept from './Dept';
import Leaves from './Leaves';
import People from './People';
import Outsource from './Outsource';
import Excel from './Excel';
import Master from './Master';

export interface TabProps {
  /** 동작을 서버에 보내고 화면을 다시 받는다. 실패하면 null */
  act: (body: Any, okMessage?: string) => Promise<Any | null>;
  /** 값이 바뀌면 데이터를 다시 받는다 */
  refresh: number;
  me: Any;
  say: (text: string, bad?: boolean) => void;
  go: (tab: string) => void;
}

const TABS: [string, string][] = [
  ['dept', '배치'], ['leaves', '휴무 승인'], ['people', '근로자 관리'], ['outsource', '아웃소싱'],
];
/** 반장 계정의 메뉴 */
const LEADER_TABS: [string, string][] = [['board', '라인 배치']];
const SAVE_LABEL: Record<string, string> = { loading: '불러오는 중', saved: '저장됨', saving: '저장 중', error: '저장 재시도 중' };

export default function Admin() {
  const [me, setMe] = useState<Any>(null);
  const [tab, setTab] = useState('dept');
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState<'loading' | 'saving' | 'saved' | 'error'>('loading');
  const [toast, setToast] = useState<{ text: string; bad: boolean } | null>(null);
  const [pending, setPending] = useState(0);
  const rev = useRef<number | null>(null);
  // 이미 알린 「오늘 못 나와요」 신고(처음 불러올 때 있던 것은 다시 알리지 않는다)
  const seenReports = useRef<Set<string> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((text: string, bad = false) => {
    setToast({ text, bad });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), bad ? 6000 : 3000);
  }, []);

  useEffect(() => {
    get('/api/me').then((m) => {
      const role = m.session?.role;
      if (role !== 'admin' && role !== 'leader') window.location.replace('/');
      else { if (role === 'leader') setTab('board'); setMe(m); setSaving('saved'); }
    }).catch((e) => say(e.message, true));
  }, [say]);

  // 4초마다 버전 번호만 확인해 바뀌면 다시 받는다(근무자의 신고·응답이 바로 보인다).
  useEffect(() => {
    if (!me) return;
    const tick = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const r = await get('/api/rev');
        if (rev.current !== null && rev.current !== r.rev) setRefresh((x) => x + 1);
        rev.current = r.rev;
      } catch { /* 다음에 다시 */ }
    };
    tick();
    const t = setInterval(tick, 4000);
    return () => clearInterval(t);
  }, [me]);

  // 어느 메뉴에 있든 휴무 승인 배지를 맞추고, 새 「오늘 못 나와요」 신고가 들어오면 알린다.
  useEffect(() => {
    if (!me) return;
    get('/api/admin/alerts').then((a) => {
      setPending(a.total);
      const fresh = a.reports.filter((r: Any) => seenReports.current && !seenReports.current.has(r.id));
      seenReports.current = new Set([...(seenReports.current ?? []), ...a.reports.map((r: Any) => r.id)]);
      if (fresh.length) {
        const where = me.session.role === 'leader' ? '아래 「결근 · 예외 상황」에서 확인하세요.' : '휴무 승인 메뉴에서 확인하세요.';
        say(`${fresh.map((r: Any) => r.name).join(', ')} 님이 「오늘 못 나와요」를 눌렀습니다. ${where}`, true);
      }
    }).catch(() => { /* 다음에 다시 */ });
  }, [me, refresh, say]);

  const act = useCallback(async (body: Any, okMessage?: string) => {
    setSaving('saving');
    try {
      const r = await post('/api/admin/action', body);
      setSaving('saved');
      setRefresh((x) => x + 1);
      if (okMessage) say(okMessage);
      return r ?? {};
    } catch (e) {
      setSaving('error');
      say((e as Error).message, true);
      return null;
    }
  }, [say]);

  if (!me) return <div className="loading">확인 중</div>;
  const s = me.session;
  const leader = s.role === 'leader';
  const tabs = leader ? LEADER_TABS : TABS;
  const props: TabProps = { act, refresh, me, say, go: setTab };
  // 「관리」 안의 화면: master = 제품 · 라인, import = 엑셀 가져오기
  const manage = tab === 'master' || tab === 'import';

  return (
    <>
      <header className="admin-top">
        <span className="brand">새한 프라텍</span>
        <nav>
          {tabs.map(([k, label]) => (
            <a key={k} href={`#${k}`} className={tab === k ? 'active' : ''} onClick={(e) => { e.preventDefault(); setTab(k); }}>
              {label}
              {k === 'leaves' && pending > 0 && <span className="nav-count">{pending}</span>}
            </a>
          ))}
        </nav>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className={`save save-${saving}`}>{SAVE_LABEL[saving]}</span>
          {leader && <span className="badge">반장 계정</span>}
          {!leader && <button className={`btn btn-sm${manage ? ' on' : ''}`} title="제품 · 라인, 비밀번호, 엑셀 가져오기" onClick={() => setTab('master')}>관리</button>}
          {s.demo && !leader && (
            <button className="btn btn-sm" onClick={() => confirm('이 회사 데이터를 데모 처음 상태로 되돌릴까요?') && void act({ type: 'demoReset' })}>데모 초기화</button>
          )}
          <button className="btn btn-sm" onClick={async () => { await post('/api/logout', {}).catch(() => null); window.location.replace('/'); }}>처음으로</button>
        </span>
      </header>
      {me.storage?.note && <div className="notice-bar">{me.storage.note}</div>}
      <main className="admin-main">
        {leader && <Board {...props} onPending={setPending} />}
        {!leader && tab === 'dept' && <Dept {...props} onPending={setPending} />}
        {!leader && tab === 'leaves' && <Leaves {...props} />}
        {!leader && tab === 'people' && <People {...props} />}
        {!leader && tab === 'outsource' && <Outsource {...props} />}
        {!leader && manage && (
          <div className="toolbar">
            <strong style={{ fontSize: 17, color: 'var(--navy)' }}>관리</strong>
            <div className="seg">
              <button className={tab === 'master' ? 'on' : ''} onClick={() => setTab('master')}>제품 · 라인</button>
              <button className={tab === 'import' ? 'on' : ''} onClick={() => setTab('import')}>엑셀 가져오기</button>
            </div>
          </div>
        )}
        {!leader && tab === 'import' && <Excel {...props} />}
        {!leader && tab === 'master' && <Master {...props} />}
      </main>
      {toast && <div className={`toast${toast.bad ? ' bad' : ''}`} role="status">{toast.text}</div>}
    </>
  );
}
