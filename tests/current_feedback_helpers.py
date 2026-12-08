"""Synthetic test setup through supported public manual workflow APIs."""
import uuid

def mutate(store,token,ident,action,**fields):
    state=store.handling(token,ident)
    return store.handling_mutate(token,ident,dict(action=action,
        expected_version=state['handling']['version'],
        expected_source_hash=state['source']['source_hash'],
        operation_id=uuid.uuid4().hex,**fields))

def assign(store,token,ident,assignee_id):
    return mutate(store,token,ident,'assign',assignee_id=assignee_id)

def status(store,token,ident,value,reason=None):
    current=store.handling(token,ident)['handling']['status']
    if current in ('closed','resolved') and current!=value:
        mutate(store,token,ident,'reopen',reason='Synthetic verified reopening')
    if value=='in_progress':
        return mutate(store,token,ident,'claim')
    fields={'status':value}
    if value=='resolved':fields['resolution']=reason or 'Synthetic verified resolution'
    elif value=='closed':fields.update(reason=reason or 'Synthetic closure',closed_reason='other')
    elif value=='deferred':fields['reason']=reason or 'Synthetic pending evidence'
    result=mutate(store,token,ident,'update',**fields)
    return dict(result,issue=store.issue(token,ident)['issue'])

def create(store,token,body,admin=None):
    """No fabricated initial processing state; explicitly apply requested fixtures."""
    body=dict(body);owner=body.pop('assignee_id',None);note=body.pop('notes','');resolution=body.pop('resolution','');state=body.pop('status','new')
    result=store.create(token,body);ident=result['issue']['id']
    if result['created']:
        if owner:assign(store,admin or token,ident,owner)
        if note:mutate(store,admin or token,ident,'follow_up',note=note)
        if state!='new':status(store,admin or token,ident,state,resolution)
    return dict(result,issue=store.issue(token,ident)['issue'])
