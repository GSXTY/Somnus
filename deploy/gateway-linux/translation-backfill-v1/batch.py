"""Frozen current-inventory Chinese-display queue; never calls AI or edits originals."""
from contextlib import closing, contextmanager
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import time
import uuid

VERSION=1
CAP=100
PAGE=1000
KEYS=('origin_result_id','source_id','source_hash','input_hash')

class BatchError(ValueError):pass

def key(value):return tuple(value[name] for name in KEYS)
def identity(value):return {name:value[name] for name in KEYS}
def canonical(value):return json.dumps(value,sort_keys=True,ensure_ascii=True,separators=(',',':'))
def digest(value):return hashlib.sha256(canonical(value).encode()).hexdigest()

def ordinary(path,exists=True):
    path=Path(path)
    if not path.is_absolute():raise BatchError('absolute_server_path_required')
    for parent in (path,*path.parents):
        if parent.exists() and (parent.is_symlink() or getattr(parent.lstat(),'st_file_attributes',0)&0x400):raise BatchError('linked_path_forbidden')
    if exists and not path.is_file():raise BatchError('existing_regular_file_required')
    return path

@contextmanager
def database(path,write=False):
    path=ordinary(path)
    with closing(sqlite3.connect(path.as_uri()+('?mode=rw' if write else '?mode=ro'),uri=True,isolation_level=None,timeout=30)) as db:
        db.row_factory=sqlite3.Row;db.execute('PRAGMA busy_timeout=30000');db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
        try:yield db
        except BaseException:db.rollback();raise
        else:db.commit()

def binding(path):
    path=ordinary(path);stat=path.stat()
    return dict(path=str(path),device=stat.st_dev,inode=stat.st_ino)

def save(path,value):
    import tempfile
    path=ordinary(path,False)
    fd,temp=tempfile.mkstemp(prefix='.translation-batch-',dir=path.parent)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as stream:stream.write(canonical(value)+'\n');stream.flush();os.fsync(stream.fileno())
        os.chmod(temp,0o600);os.replace(temp,path)
    finally:
        if os.path.exists(temp):os.unlink(temp)

def read_snapshot(path,pipeline,sidecar):
    value=json.loads(ordinary(path).read_text(encoding='utf-8'))
    checksum=value.pop('checksum',None)
    if digest(value)!=checksum or value.get('version')!=VERSION or value.get('policy_id')!='app-display-zh-1':raise BatchError('batch_snapshot_invalid')
    if value.get('pipeline')!=binding(pipeline) or value.get('sidecar')!=binding(sidecar):raise BatchError('batch_belongs_to_another_database')
    if type(value.get('budget_target')) is not int or not 1<=value['budget_target']<=CAP:raise BatchError('invalid_frozen_budget')
    for entry in value.get('candidates',[]):
        if set(entry)!=set(KEYS) or any(not isinstance(entry[name],str) or not entry[name] for name in KEYS):raise BatchError('invalid_frozen_candidate')
    if not isinstance(value.get('selected'),list) or any(set(entry)!=set(KEYS) for entry in value['selected']):raise BatchError('invalid_frozen_selection')
    if not {key(entry) for entry in value['selected']}<={key(entry) for entry in value['candidates']}:raise BatchError('selection_outside_snapshot')
    value['checksum']=checksum;return value

def persist(path,value):
    value={name:item for name,item in value.items() if name!='checksum'}
    value['checksum']=digest(value);save(path,value);return value

def modules():
    from data_gateway.app_feedback_pipeline import translation_store as ts
    from data_gateway.app_feedback_pipeline.service import CURRENT_SQL
    from data_gateway.app_feedback_pipeline.store import SCOPE_FROM
    if ts.POLICY!='app-display-zh-1':raise BatchError('unsupported_translation_policy')
    return ts,CURRENT_SQL,SCOPE_FROM

def scan(db):
    ts,current,scope=modules()
    if db.execute('PRAGMA user_version').fetchone()[0]!=1:raise BatchError('unsupported_pipeline_schema')
    counts=dict(total_current=0,human_review=0,analysis_failed=0,analysis_needs_review=0,analysis_not_ready=0,analysis_ready_ai=0,already_chinese=0,invalid_ready_text=0,needs_translation=0)
    candidates=[];offset=0
    while True:
        rows=db.execute(current+'SELECT source_id,current_hash,result_id,effective_json,state,review_json FROM current WHERE feedback_date>=? ORDER BY source_id LIMIT ? OFFSET ?',(scope,PAGE,offset)).fetchall()
        for row in rows:
            counts['total_current']+=1
            if row['review_json']:
                counts['human_review']+=1;continue
            if row['state']!='ready':
                counts['analysis_failed' if row['state']=='failed' else 'analysis_needs_review' if row['state']=='needs_review' else 'analysis_not_ready']+=1;continue
            counts['analysis_ready_ai']+=1
            try:
                candidate=ts.eligible(row)
                if candidate:candidates.append(candidate);counts['needs_translation']+=1
                else:
                    value=json.loads(row['effective_json'] or '{}');title=value.get('title');summary=value.get('summary')
                    valid=bool(row['result_id']) and isinstance(title,str) and bool(title.strip()) and len(title)<=120 and isinstance(summary,str) and bool(summary.strip()) and len(summary)<=1200
                    counts['already_chinese' if valid and not ts.needs_chinese(title) and not ts.needs_chinese(summary) else 'invalid_ready_text']+=1
            except (ValueError,TypeError,KeyError):counts['invalid_ready_text']+=1
        offset+=len(rows)
        if len(rows)<PAGE:break
        if offset>1000000:raise BatchError('inventory_exceeds_reviewed_scan_bound')
    return counts,candidates

def ledger(db):
    ts,_,_=modules();ts.check_schema(db)
    row=db.execute("SELECT value_json FROM translation_meta WHERE key='budget'").fetchone()
    budget=json.loads(row[0]) if row else {}
    if set(budget)!={'approved_total','attempts_total'} or any(type(budget[k]) is not int or not 0<=budget[k]<=CAP for k in budget) or budget['attempts_total']>budget['approved_total']:
        raise BatchError('invalid_existing_lifetime_budget')
    jobs=[dict(row) for row in db.execute('SELECT * FROM translation_jobs')]
    results={}
    for row in db.execute('SELECT r.result_json,j.* FROM translation_results r JOIN translation_jobs j ON j.id=r.job_id ORDER BY r.generated_at DESC,r.id DESC'):
        row=dict(row);results.setdefault(key(row),row)
    return budget,jobs,results

def verified(row,candidate):
    if row is None:return False
    ts,_,_=modules()
    try:
        ts.validate_result(dict(json.loads(row['result_json']),id='snapshot-validation'),dict(id='snapshot-validation',input_json=json.dumps({name:candidate[name] for name in ('title','summary','translate_fields')})))
        return True
    except (ValueError,TypeError,KeyError):return False

def inspect(candidates,budget,jobs,results):
    bykey={key(job):job for job in jobs};reusable={}
    for result in results.values():reusable.setdefault((result['source_id'],result['input_hash']),result)
    counts=dict(translation_ready=0,reusable_translation=0,translation_queued=0,translation_processing=0,translation_needs_review=0,translation_failed=0,translation_stale=0,translation_blocked=0,new_paid_required=0)
    newpaid=[];newreuse=[]
    for candidate in candidates:
        ident=key(candidate);job=bykey.get(ident)
        if verified(results.get(ident),candidate):counts['translation_ready']+=1;continue
        if job:
            field={'queued':'translation_queued','processing':'translation_processing','needs_review':'translation_needs_review','failed':'translation_failed','stale':'translation_stale'}.get(job['state'],'translation_blocked')
            if field=='translation_queued' and (job['attempts']!=0 or job['provider_started']!=0):field='translation_blocked'
            counts[field]+=1;continue
        if verified(reusable.get((candidate['source_id'],candidate['input_hash'])),candidate):newreuse.append(candidate);counts['reusable_translation']+=1
        else:newpaid.append(candidate);counts['new_paid_required']+=1
    reserved=[job for job in jobs if job['state'] in ('queued','processing') and job['attempts']==0 and job['provider_started']==0]
    capacity=max(0,CAP-budget['attempts_total']-len(reserved))
    selectedpaid=newpaid[:capacity]
    target=max(budget['approved_total'],budget['attempts_total']+len(reserved)+len(selectedpaid))
    if target>CAP:raise BatchError('existing_reserved_queue_exceeds_lifetime_cap')
    return dict(counts=counts,selected=[*newreuse,*selectedpaid],budget_target=target,
        existing_reserved_attempts=len(reserved),new_paid_selected=len(selectedpaid),remaining_blocked_by_lifetime_cap=len(newpaid)-len(selectedpaid),
        reserved_job_ids=[job['id'] for job in reserved])

def summary(counts,detail,budget):
    unresolved=counts['needs_translation']-detail['counts']['translation_ready']
    return dict(scope='current_ready_ai_results_only',inventory=counts,translation=detail['counts'],budget=budget,
        proposed_absolute_budget=detail['budget_target'],existing_reserved_attempts=detail['existing_reserved_attempts'],
        additional_paid_attempts_selected=detail['new_paid_selected'],remaining_blocked_by_lifetime_cap=detail['remaining_blocked_by_lifetime_cap'],
        remaining_current_ready_ai_summaries=unresolved,
        current_ready_ai_complete=unresolved==0 and counts['invalid_ready_text']==0,
        all_feedback_complete=unresolved==0 and not any(counts[k] for k in ('invalid_ready_text','human_review','analysis_failed','analysis_needs_review','analysis_not_ready')),
        paid_requests_started_by_runner=False)

def plan(pipeline):
    ts,_,_=modules();sidecar=ts.database_path(pipeline)
    with database(pipeline) as source,database(sidecar) as dest:
        counts,candidates=scan(source);budget,jobs,results=ledger(dest);detail=inspect(candidates,budget,jobs,results)
    return dict(action='plan',snapshot_frozen=False,**summary(counts,detail,budget))

def apply(pipeline,snapshot):
    ts,_,_=modules();sidecar=ts.database_path(pipeline);snapshot=ordinary(snapshot,False)
    with database(pipeline,True) as source,database(sidecar,True) as dest:
        counts,candidates=scan(source);budget,jobs,results=ledger(dest);detail=inspect(candidates,budget,jobs,results)
        current={key(c):c for c in candidates}
        if snapshot.exists():frozen=read_snapshot(snapshot,pipeline,sidecar)
        else:
            if detail['budget_target']==0:raise BatchError('pilot_budget_required_before_backfill')
            frozen=dict(version=VERSION,policy_id=ts.POLICY,batch_id=uuid.uuid4().hex,created_at=int(time.time()),pipeline=binding(pipeline),sidecar=binding(sidecar),
                candidates=[identity(c) for c in candidates],selected=[identity(c) for c in detail['selected']],budget_target=detail['budget_target'],
                reserved_job_ids=detail['reserved_job_ids'],initial_counts=counts,initial_budget=budget,initial_blocked_by_lifetime_cap=detail['remaining_blocked_by_lifetime_cap'])
            frozen=persist(snapshot,frozen)
        selected={key(c) for c in frozen['selected']}
        known=set(frozen['reserved_job_ids'])
        if any(job['state'] in ('queued','processing') and job['attempts']==0 and job['provider_started']==0 and job['id'] not in known and key(job) not in selected for job in jobs):
            raise BatchError('outside_batch_pending_queue_changed')
        chosen=[current[key(c)] for c in frozen['selected'] if key(c) in current]
        budget_target=max(budget['approved_total'],frozen['budget_target'])
        if budget_target>CAP:raise BatchError('lifetime_cap_exceeded')
        class BoundStore(ts.TranslationStore):
            @contextmanager
            def db(self,**kwargs):yield dest
        store=BoundStore.__new__(BoundStore);store.database=sidecar;store.clock=time.time
        created=0
        # One sidecar transaction, with the same pipeline->sidecar lock order as the worker.
        # Original enqueue is reused, preserving idempotency, reuse validation and absolute budgets.
        if chosen:
            for offset in range(0,len(chosen),20):created+=store.enqueue(chosen[offset:offset+20],budget_target,limit=20)['enqueued']
        elif budget_target>budget['approved_total']:store.enqueue([],budget_target,limit=20)
    return dict(action='apply',snapshot_frozen=True,new_jobs_enqueued=created,batch_id=frozen['batch_id'],
        excluded_changed_since_snapshot=len(frozen['selected'])-len(chosen),worker='existing_minute_timer',**status(pipeline,snapshot))

def status(pipeline,snapshot=None):
    ts,_,_=modules();sidecar=ts.database_path(pipeline)
    with database(pipeline) as source,database(sidecar) as dest:
        counts,candidates=scan(source);budget,jobs,results=ledger(dest);detail=inspect(candidates,budget,jobs,results)
        result=summary(counts,detail,budget)
        if snapshot is not None and Path(snapshot).exists():
            frozen=read_snapshot(snapshot,pipeline,sidecar);current={key(c):c for c in candidates};bound=[current[key(c)] for c in frozen['candidates'] if key(c) in current]
            scoped=inspect(bound,budget,jobs,results)
            result['frozen_batch']=dict(batch_id=frozen['batch_id'],frozen_absolute_budget=frozen['budget_target'],candidates=len(frozen['candidates']),selected_new_jobs=len(frozen['selected']),
                translation=scoped['counts'],changed_since_snapshot=len(frozen['candidates'])-len(bound),
                new_candidates_outside_snapshot=len(candidates)-len(bound),initial_blocked_by_lifetime_cap=frozen['initial_blocked_by_lifetime_cap'],
                complete=len(frozen['candidates'])==scoped['counts']['translation_ready'])
        return result
