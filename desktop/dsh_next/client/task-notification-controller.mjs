export const TASK_NOTIFICATION_PREFERENCE = 'dsh.ui-user-questions.notifications';
const SESSION = /^[A-Za-z0-9_-]{1,120}$/;
const TERMINAL = { completed: 'completed', error: 'failed', aborted: 'cancelled', blocked: 'blocked', 'max-tokens': 'blocked' };
const COUNTER = Symbol.for('somnus.task-notification.document-counter');
const nextId = () => {
  const value=Number.isSafeInteger(globalThis[COUNTER])?globalThis[COUNTER]+1:1;
  globalThis[COUNTER]=value;
  return `task-${value}`;
};

/** One document owns reminders, never transcript text or approval decisions. */
export function createTaskNotificationController({ storage, notify = async () => 'unsupported', close = () => {}, now = Date.now } = {}) {
  let enabled = true, preferenceError = !storage, nativeUnavailable = false, active = true;
  try { enabled = storage?.getItem(TASK_NOTIFICATION_PREFERENCE) !== 'disabled'; } catch { preferenceError = true; }
  const listeners = new Set(), items = new Map(), seen = new Set(), turns = new Map();
  let snapshot;
  const publish = () => {
    snapshot = { enabled, preferenceError, nativeUnavailable, items: [...items.values()].sort((a,b) => Number(b.pending)-Number(a.pending) || b.time-a.time) };
    for (const listener of listeners) listener();
  };
  const quiet = new Map();
  const safeClose = id => { try { Promise.resolve(close(id)).catch(()=>{}); } catch {} };
  const announce = item => {
    if (!enabled || !active) return;
    const last = quiet.get(item.sessionId) ?? -Infinity;
    if (!item.pending && now()-last < 5000) return;
    quiet.set(item.sessionId, now());
    const current=()=>active&&enabled&&items.get(item.key)?.id===item.id;
    Promise.resolve().then(() => current() ? notify({ id:item.id, sessionId:item.sessionId, kind:item.kind }) : 'cancelled').then(result => {
      if (!current()) { safeClose(item.id); return; }
      if (result === 'unsupported' || result === 'failed') { nativeUnavailable = true; publish(); }
    }).catch(() => { if (active) { nativeUnavailable = true; publish(); } });
  };
  const insert = (key, sessionId, kind, pending, announceNow) => {
    if (!SESSION.test(sessionId) || items.has(key)) return;
    const item = { key, id:nextId(), sessionId, kind, pending, unread:true, time:now(), unavailable:false };
    items.set(key,item);
    // Completed history is bounded. Live requests are never evicted by completions.
    const completed = [...items.values()].filter(value => !value.pending);
    if (completed.length > 50) { items.delete(completed[0].key); safeClose(completed[0].id); }
    publish();
    if (announceNow) announce(item);
  };
  publish();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setEnabled(value) {
      enabled = value === true;
      try { storage?.setItem(TASK_NOTIFICATION_PREFERENCE,enabled?'enabled':'disabled'); preferenceError = !storage; }
      catch { preferenceError = true; }
      if (!enabled) for (const item of items.values()) safeClose(item.id);
      publish();
    },
    /** Only the patched live-event append path calls this; baseline/history never does. */
    observeTurn(event) {
      if (!active || !event || !SESSION.test(event.sessionId) || !Number.isSafeInteger(event.turn) || event.turn<0 || !Number.isSafeInteger(event.seq) || event.seq<0) return;
      const key = `${event.sessionId}:${event.turn}`;
      if (event.type === 'turn/start') { turns.set(key,true); return; }
      if (event.type !== 'turn/end' || !turns.has(key) || seen.has(key)) return;
      turns.delete(key); seen.add(key);
      if (seen.size>500) seen.delete(seen.values().next().value);
      const kind = TERMINAL[event.reason];
      if (!kind) return; // Unknown, repair, fork and interrupted endings never claim success.
      insert(`turn:${key}`,event.sessionId,kind,false,true);
    },
    /** Pending state comes from the original approval/question owners, not a new approval path. */
    observeStatus(statuses, { baseline = false, present } = {}) {
      if (!active || !(statuses instanceof Map)) return;
      const keys = new Set();
      for (const [sessionId,state] of statuses) {
        const pending = state?.pendingInteraction;
        if (!pending || typeof pending.key!=='string' || pending.key.length>300 || !SESSION.test(sessionId)) continue;
        const key=`pending:${sessionId}:${pending.key}`; keys.add(key);
        insert(key,sessionId,pending.kind==='approval'?'approval':'confirmation',true,!baseline);
      }
      for (const [key,item] of items) {
        if (item.pending && !keys.has(key)) { items.delete(key); safeClose(item.id); }
        else if (present && !present.has(item.sessionId)) { items.set(key,{...item,unavailable:true,pending:false}); safeClose(item.id); }
      }
      publish();
    },
    markRead(key) { const item=items.get(key); if (item && !item.pending) { items.set(key,{...item,unread:false}); safeClose(item.id); publish(); } },
    dismiss(key) { const item=items.get(key); if (item && !item.pending) { items.delete(key); safeClose(item.id); publish(); } },
    find(id) { return [...items.values()].find(item => item.id===id); },
    onNativeFailure(id) { if(active&&this.find(id)) {nativeUnavailable=true;publish();} },
    failedNavigation(key) { const item=items.get(key); if (item) { items.set(key,{...item,unavailable:true}); publish(); } },
    dispose() { active=false; for (const item of items.values()) safeClose(item.id); listeners.clear(); items.clear(); turns.clear(); seen.clear(); },
  };
}
