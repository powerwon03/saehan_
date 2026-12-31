'use client';
// 근무자 화면(휴대폰): 오늘 근무, 오늘 못 나와요, 대체 요청 응답, 휴무 신청, 월별 근무 기록.
import { useCallback, useEffect, useRef, useState } from 'react';
import { get, post, type Any } from '../client';
import { LANG_NAMES, LANGS, tr, weekday, type DictKey } from '@/lib/i18n';
import type { Lang } from '@/lib/types';
import { dow } from '@/lib/dates';
import { md } from '@/lib/labels';

type View =
  | { k: 'home' }
  | { k: 'leave' }
  | { k: 'history' }
  | { k: 'sub' }
  | { k: 'password' }
  | { k: 'done'; msg: DictKey; sub?: DictKey; undo?: boolean };

const RESULT_MSG: Record<string, DictKey> = { accepted: 'confirmed', taken: 'taken', declined: 'declinedMsg', expired: 'taken' };

export default function Worker() {
  const [v, setV] = useState<Any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [view, setView] = useState<View>({ k: 'home' });
  const [pick, setPick] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const [demo, setDemo] = useState(true);
  const [, setTick] = useState(0);
  const rev = useRef<number | null>(null);
  const fetchedAt = useRef(0);

  const load = useCallback(async () => {
    try {
      const r = await get('/api/worker');
      fetchedAt.current = Date.now();
      setV(r);
    } catch { /* 로그인이 풀렸으면 첫 화면으로 간다 */ }
  }, []);

  useEffect(() => {
    load();
    get('/api/me').then((m) => setDemo(!!m.session?.demo)).catch(() => {});
    // 4초마다 버전만 확인 — 요청이 오면 화면이 바로 바뀐다.
    const poll = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const r = await get('/api/rev');
        if (rev.current !== r.rev) { rev.current = r.rev; load(); }
      } catch { /* 다음에 다시 */ }
    }, 4000);
    const tick = setInterval(() => setTick((x) => x + 1), 10000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [load]);

  if (!v) return <div className="w-wrap loading">확인 중</div>;

  const lang: Lang = v.me.lang;
  const t = (key: DictKey, vars?: Record<string, string | number>) => tr(lang, key, vars);
  // 출근할 공장: 1공장(PET · PE) / 2공장
  const factory = (id: string, name: string) => (id === 'f1' ? t('factory1') : id === 'f1pe' ? `${t('factory1')} PE` : id === 'f2' ? t('factory2') : name);
  // 휴무 사유는 한국어 이름으로 저장하고, 화면에는 근무자의 언어로 보여 준다
  const WHY: [string, DictKey][] = [['병원', 'whyHospital'], ['경조사', 'whyFamily'], ['개인 사정', 'whyPersonal'], ['기타', 'whyOther']];
  const whyText = (kind: string) => { const k = WHY.find(([v]) => v === kind)?.[1]; return k ? t(k) : ''; };
  const fmt = (d: string) => `${md(d)} (${weekday(lang, dow(d))})`;
  const STATUS: Record<string, string> = { pending: t('pending'), approved: t('approved'), rejected: t('rejected') };
  const NOTICE: Record<string, DictKey> = { rest: 'noticeRest', back: 'noticeBack', work: 'noticeWork', cancel: 'noticeCancel' };
  const serverNow = () => Date.parse(v.now) + (Date.now() - fetchedAt.current);

  async function send(body: Any, done?: (result: string) => void) {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      const r = await post('/api/worker', body);
      if (r.view) { fetchedAt.current = Date.now(); setV(r.view); }
      done?.(r.result);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const error = err ? <p className="w-note warn">{err}</p> : null;
  const top = (
    <div className="w-top">
      <button className="w-link" onClick={async () => { await post('/api/logout', {}).catch(() => null); window.location.replace('/'); }}>{t('logout')}</button>
      <select className="w-lang" value={lang} onChange={(e) => send({ type: 'lang', lang: e.target.value })} aria-label="언어">
        {LANGS.map((l) => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}
      </select>
    </div>
  );
  const home = () => { setPick(null); setWhy(''); setView({ k: 'home' }); };

  if (view.k === 'done') {
    return (
      <div className="w-wrap">
        {top}
        <div className="w-result">
          <div className="w-check" aria-hidden />
          <div className="msg">{t(view.msg)}</div>
          {view.sub && <div className="sub">{t(view.sub)}</div>}
        </div>
        {view.undo && (
          <button className="w-btn outline" disabled={busy} onClick={() => send({ type: 'undo' }, () => setView({ k: 'done', msg: 'undone' }))}>{t('undo')}</button>
        )}
        <button className="w-btn primary" onClick={home}>{t('home')}</button>
        {error}
      </div>
    );
  }

  if (view.k === 'leave') {
    return (
      <div className="w-wrap">
        {top}
        <h1 className="w-title">{t('leave')}</h1>
        <div className="w-label">{t('leavePick')}</div>
        <div className="w-days">
          {v.leaveDays.map((x: Any) => {
            const asked = x.status === 'pending' || x.status === 'approved';
            return (
              <button key={x.date} disabled={!x.shift || asked} className={pick === x.date ? 'sel' : ''} onClick={() => setPick(x.date)}>
                <span className="dn">{+x.date.slice(8)}</span>
                <span className="dw">{weekday(lang, dow(x.date))}</span>
                <span className="ds">{asked ? t('pending') : x.shift ? t(x.shift) : '-'}</span>
              </button>
            );
          })}
        </div>
        {pick && (
          <>
            <div className="w-label">{t('leaveWhy')}</div>
            <div className="w-why">
              {WHY.map(([kind, key]) => (
                <button key={kind} className={why === kind ? 'sel' : ''} onClick={() => setWhy(kind)}>{t(key)}</button>
              ))}
            </div>
          </>
        )}
        <button className="w-btn primary" disabled={!pick || !why || busy}
          onClick={() => send({ type: 'leave', date: pick, kind: why }, () => { setPick(null); setWhy(''); setView({ k: 'done', msg: 'leaveSent', sub: 'leaveSentSub' }); })}>
          {pick ? (why ? `${fmt(pick)} ${t('leaveSend')}` : t('leaveWhy')) : t('leavePick')}
        </button>
        <button className="w-btn outline" onClick={home}>{t('home')}</button>
        {error}
      </div>
    );
  }

  // 한 달 근무표: 오늘부터 한 달 달력에 내 근무일(주간 · 야간)과 쉬는 날이 적혀 있다. 날짜를 누르면 아래에 그 날 할 수 있는 것이 나온다.
  //  · 근무일(내일부터): 「근무 안 됨」 = 휴무 신청(사유를 고르고 보낸다. 관리자가 승인한다)
  //  · 쉬는 날: 대체 근무 신청(주간 · 야간 큰 버튼. 누르면 바로 신청, 다시 누르면 취소)
  if (view.k === 'sub') {
    const picked = v.cal.find((x: Any) => x.date === pick);
    const first = dow(v.cal[0].date);
    const leaveTag = (x: Any) => (x.leaveStatus === 'pending' ? t('pending') : '');
    return (
      <div className="w-wrap">
        {top}
        <h1 className="w-title">{t('monthView')}</h1>
        <p className="w-note" style={{ textAlign: 'left', margin: '0 0 12px' }}>{t('calHint')}</p>
        <div className="w-cal-head">{[0, 1, 2, 3, 4, 5, 6].map((n) => <span key={n}>{weekday(lang, n)}</span>)}</div>
        <div className="w-days w-week w-cal">
          {Array.from({ length: first }, (_, i) => <span key={`b${i}`} />)}
          {v.cal.map((x: Any, i: number) => {
            const mark = x.status === 'work' ? t(x.shift) : x.companyRest ? t('companyRest') : x.status === 'leave' ? t('dayOff') : x.status === 'absent' ? t('absentMark') : t('off');
            const cls = [x.status === 'work' ? x.shift : 'rest', x.avail ? 'avail' : '', x.canAvail ? 'can' : '', x.leaveStatus === 'pending' ? 'asked' : '',
              i === 0 ? 'now' : '', pick === x.date ? 'sel' : ''].join(' ');
            return (
              <button key={x.date} className={`wd ${cls}`} onClick={() => { setPick(x.date); setWhy(''); }}>
                <span className="dw">{i === 0 ? t('todayMark') : ''}</span>
                <span className="dn">{i === 0 || x.date.slice(8) === '01' ? md(x.date) : +x.date.slice(8)}</span>
                <span className="ds">{x.avail ? [x.availNight ? `✓${t('night')}` : '', x.availDay ? `✓${t('day')}` : ''].filter(Boolean).join('\n') : [mark, leaveTag(x)].filter(Boolean).join('\n')}</span>
              </button>
            );
          })}
        </div>
        {!picked && <p className="w-sub-ask">{t('calPickDay')}</p>}
        {picked && (
          <div className="w-panel">
            <div className="w-panel-head">
              <strong>{fmt(picked.date)}</strong>
              {picked.status === 'work'
                ? <span><span className={`w-shift ${picked.shift}`}>{t(picked.shift)}</span> {factory(picked.factoryId, picked.factory)}</span>
                : <span className="muted">{picked.companyRest ? t('companyRest') : picked.status === 'leave' ? t('dayOff') : picked.status === 'absent' ? t('absentMark') : t('restDay')}</span>}
            </div>
            {/* 쉬는 날: 대체 근무 신청 */}
            {picked.canAvail && (
              <>
                <div className="w-label">{t('subApply')}</div>
                <div className="w-sub-row">
                  {(['night', 'day'] as const).map((sh) => {
                    const on = sh === 'day' ? picked.availDay : picked.availNight;
                    return (
                      <button key={sh} className={`${sh}${on ? ' on' : ''}`} aria-pressed={!!on} disabled={busy}
                        onClick={() => send({ type: 'avail', date: picked.date, shift: sh, on: !on })}>
                        <span className="ic" aria-hidden>{on ? '✓' : sh === 'day' ? '☀' : '☾'}</span>{t(sh)}
                      </button>
                    );
                  })}
                </div>
                <p className="w-note" style={{ margin: '8px 0 0' }}>{t('subApplyHint')}</p>
              </>
            )}
            {/* 근무일: 근무 안 됨 = 휴무 신청 */}
            {picked.canLeave && (
              <>
                <div className="w-label">{t('leave')} · {t('leaveWhy')}</div>
                <div className="w-why">
                  {WHY.map(([kind, key]) => (
                    <button key={kind} className={why === kind ? 'sel' : ''} onClick={() => setWhy(kind)}>{t(key)}</button>
                  ))}
                </div>
                <button className="w-btn danger" style={{ marginBottom: 0 }} disabled={!why || busy}
                  onClick={() => send({ type: 'leave', date: picked.date, kind: why }, () => setWhy(''))}>
                  {t('leaveSend')}
                </button>
              </>
            )}
            {picked.leaveStatus && picked.leaveStatus !== 'rejected' && !picked.companyRest && (
              <div className="w-leave-row" style={{ border: 0, padding: 0 }}>
                <span>{t('leave')}</span>
                <span className={`badge ${picked.leaveStatus === 'approved' ? 'badge-ok' : 'badge-wait'}`}>{STATUS[picked.leaveStatus]}</span>
                {picked.leaveStatus === 'pending' && <button className="btn btn-sm" disabled={busy} onClick={() => send({ type: 'leaveCancel', id: picked.leaveId })}>{t('cancelLeave')}</button>}
              </div>
            )}
          </div>
        )}
        {error}
        <button className="w-btn outline" style={{ marginTop: 14 }} onClick={home}>{t('home')}</button>
      </div>
    );
  }

  if (view.k === 'history') {
    return (
      <div className="w-wrap">
        {top}
        <h1 className="w-title">{t('history')}</h1>
        <div className="w-months">
          {v.months.map((m: Any, i: number) => (
            <div key={m.month} className={`w-month ${i === 0 ? 'now' : ''}`}>
              <div className="w-month-head">
                <span>{i === 0 ? t('histThisMonth') : t('histMonth', { y: m.month.slice(0, 4), m: +m.month.slice(5) })}</span>
                <strong>{t('histDays', { n: m.days })}</strong>
              </div>
              <div className="w-month-body">
                <span>{t('histShifts', { d: m.day, n: m.night })}</span>
                <span>{t('histHours', { n: m.hours })}</span>
                {m.subs > 0 && <span>{t('histSubs', { n: m.subs })}</span>}
                {m.missed > 0 && <span>{t('histOff', { n: m.missed })}</span>}
              </div>
            </div>
          ))}
        </div>
        <p className="w-note">{t('histNote')}</p>
        <button className="w-btn outline" onClick={home}>{t('home')}</button>
      </div>
    );
  }

  if (view.k === 'password') {
    return <PasswordView top={top} onDone={() => setView({ k: 'done', msg: 'undone' })} onHome={home} homeLabel={t('home')} />;
  }

  // 대체 요청이 오면 화면이 요청으로 바뀐다.
  const req = v.request;
  if (req) {
    const respond = (accept: boolean) => send({ type: 'respond', requestId: req.id, accept }, (r) => setView({ k: 'done', msg: RESULT_MSG[r] ?? 'taken' }));
    return (
      <div className="w-wrap">
        {top}
        <h1 className="w-title">{t('reqTitle')}</h1>
        <div className={`w-card ${req.shift}`}>
          <div className="w-row">{fmt(req.date)}</div>
          <div className="w-row"><span className="chip">{t(req.shift)}</span>{req.times.start} ~ {req.times.end}</div>
          <div className="w-row">{factory(req.place.factoryId, req.place.factory)} {req.place.code}</div>
        </div>
        <button className="w-btn primary big" disabled={busy} onClick={() => respond(true)}>{t('willGo')}</button>
        <button className="w-btn outline" disabled={busy} onClick={() => respond(false)}>{t('cantCome')}</button>
        {error}
        <p className="w-note">{t('minLeft', { n: Math.max(1, Math.ceil((Date.parse(req.expiresAt) - serverNow()) / 60000)) })}</p>
      </div>
    );
  }

  const today = v.today;
  const reported = today.status === 'absent' || today.status === 'leave';
  const place = today.place
    ? `${factory(today.place.factoryId, today.place.factory)} ${today.place.code}`
    : factory(today.factoryId, today.factory);
  return (
    <div className="w-wrap">
      {top}
      <div className="w-name">{t('hello', { name: v.me.name })}</div>
      {/* 일정이 바뀌었다는 알림: 회사 사정 휴무, 다시 나오는 날, 쉬는 날 근무, 대체 근무 취소. 「확인했어요」를 누르면 없어진다 */}
      {v.notices.map((n: Any) => (
        <div key={n.id} className={`w-notice ${n.kind}`} role="alert">
          <div className="w-notice-tag">{t('noticeTitle')}</div>
          <div className="w-notice-when">{fmt(n.date)} <span className={`w-shift ${n.shift}`}>{t(n.shift)}</span> {n.times.start} ~ {n.times.end}</div>
          <div className="w-notice-msg">{t(NOTICE[n.kind])}</div>
          <button className="w-btn primary" style={{ marginBottom: 0 }} disabled={busy} onClick={() => send({ type: 'noticeSeen', id: n.id })}>{t('noticeOk')}</button>
        </div>
      ))}
      <div className="w-label">{t('todayWork')} · {fmt(today.date)}</div>
      {reported ? (
        <div className="w-card off"><div className="w-big">{today.companyRest ? t('noticeRest') : t('alreadyReported')}</div></div>
      ) : today.shift ? (
        <div className={`w-card ${today.shift}`}>
          <span className="chip">{t(today.shift)}</span>
          <div className="w-time">{today.times.start} ~ {today.times.end}</div>
          <div className="w-place">{place}</div>
        </div>
      ) : (
        <div className="w-card off"><div className="w-big">{t('noWorkToday')}</div></div>
      )}
      {today.shift && !reported && (today.canReport
        ? <button className="w-btn danger big" disabled={busy} onClick={() => send({ type: 'report' }, () => setView({ k: 'done', msg: 'reported', sub: 'reportedSub', undo: true }))}>{t('cantGo')}</button>
        : <p className="w-note warn">{t('deadlinePassed')}</p>)}
      <div className="w-label" style={{ marginTop: 6 }}>{t('week')}</div>
      <div className="w-days w-week">
        {v.week.map((x: Any) => {
          const mark = x.status === 'work' ? t(x.shift) : x.companyRest ? t('companyRest') : x.status === 'leave' ? t('dayOff') : x.status === 'absent' ? t('absentMark') : t('off');
          const cls = [x.status === 'work' ? x.shift : 'rest', x.avail ? 'avail' : '', x.date === today.date ? 'now' : ''].join(' ');
          // 보기만 하는 칸이다. 대체 근무 신청은 아래 「대체 근무 신청」 창에서 한다
          return (
            <div key={x.date} className={`wd ${cls}`}>
              <span className="dw">{weekday(lang, dow(x.date))}</span>
              <span className="dn">{+x.date.slice(8)}</span>
              <span className="ds">{x.avail ? t('availMark') : mark}</span>
              <span className="df">{x.status === 'work'
                ? [factory(x.factoryId, x.factory), x.sub ? t('subWork') : ''].filter(Boolean).join('\n')
                : x.avail ? [x.availNight ? t('night') : '', x.availDay ? t('day') : ''].filter(Boolean).join('\n') : ''}</span>
            </div>
          );
        })}
      </div>
      <button className="w-btn primary two" onClick={() => { setPick(null); setWhy(''); setView({ k: 'sub' }); }}>
        <span>{t('monthView')}</span><small>{t('monthViewSub')}</small>
      </button>
      <button className="w-btn outline" onClick={() => setView({ k: 'leave' })}>{t('leave')}</button>
      {error}
      {v.leaves.length > 0 && (
        <div className="w-leaves">
          <div className="w-label">{t('myLeaves')}</div>
          {v.leaves.map((l: Any) => (
            <div key={l.id} className="w-leave-row">
              <span>{fmt(l.date)}{whyText(l.kind) && <span className="muted"> · {whyText(l.kind)}</span>}</span>
              <span className={`badge ${l.status === 'approved' ? 'badge-ok' : l.status === 'rejected' ? 'badge-danger' : 'badge-wait'}`}>{STATUS[l.status]}</span>
              {l.status === 'pending' && <button className="btn btn-sm" disabled={busy} onClick={() => send({ type: 'leaveCancel', id: l.id })}>{t('cancelLeave')}</button>}
            </div>
          ))}
        </div>
      )}
      <div className="w-foot">
        <button className="w-link" onClick={() => setView({ k: 'history' })}>{t('history')}</button>
        {!demo && <button className="w-link" onClick={() => setView({ k: 'password' })}>비밀번호 바꾸기</button>}
      </div>
    </div>
  );
}

/** 개인 비밀번호 정하기(숫자 4~8자리). 실제 회사에서만 보인다. */
function PasswordView({ top, onDone, onHome, homeLabel }: { top: React.ReactNode; onDone: () => void; onHome: () => void; homeLabel: string }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState(false);
  void onDone;
  return (
    <div className="w-wrap">
      {top}
      <h1 className="w-title">비밀번호 바꾸기</h1>
      <div className="w-label">숫자 4~8자리로 정해 주세요</div>
      {ok ? (
        <div className="w-result"><div className="w-check" aria-hidden /><div className="msg">비밀번호를 바꿨습니다</div></div>
      ) : (
        <form onSubmit={async (e) => {
          e.preventDefault();
          try { await post('/api/worker', { type: 'password', next: pw }); setOk(true); } catch (e2) { setErr((e2 as Error).message); }
        }}>
          <input type="password" inputMode="numeric" maxLength={8} value={pw} onChange={(e) => setPw(e.target.value.replace(/\D/g, ''))} autoFocus aria-label="새 비밀번호"
            style={{ width: '100%', minHeight: 54, fontSize: 24, textAlign: 'center', letterSpacing: 6, borderRadius: 12, border: '1.5px solid var(--border)', marginBottom: 10 }} />
          {err && <p className="w-note warn">{err}</p>}
          <button className="w-btn primary" disabled={pw.length < 4}>바꾸기</button>
        </form>
      )}
      <button className="w-btn outline" onClick={onHome}>{homeLabel}</button>
    </div>
  );
}
