"""Synthetic deployment checks: no production account, network or model access."""
from contextlib import ExitStack, closing
import copy
import ast
import io
import json
from pathlib import Path
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import upgrade as u
from source_patch import recipe, patched, PatchError, fingerprint
from unit_contract import gateway_config_source, python_config_command, environment_files, ContractError

PYTHON='/opt/somnus-gateway/venv/bin/python'
CONFIG='/etc/somnus-gateway/gateway.env'


def command(argv,executable=PYTHON):
    return ('{ path='+executable+' ; argv[]='+argv+' ; ignore_errors=no ; '
            'start_time=[Thu 2026-12-10 12:00:00 CST] ; stop_time=[n/a] ; pid=123 ; code=(null) ; status=0/0 }')


def official_gateway_argv():
    fallback=PYTHON+' -m data_gateway --config '+CONFIG
    template=Path(__file__).parent.parent/'templates/somnus-gateway.service'
    if template.is_file():
        actual=next(line.partition('=')[2] for line in template.read_text(encoding='utf-8').splitlines() if line.startswith('ExecStart='))
        if actual!=fallback:raise AssertionError('Official gateway template changed; review the contract fixture')
        return actual
    return fallback


def scheduler_values(facts,gateway_environment=''):
    worker=facts['worker_service'];timer=facts['worker_timer'];gateway=facts['service']
    values={(worker,'LoadState'):'loaded',(timer,'LoadState'):'loaded',
            (worker,'WorkingDirectory'):facts['code_root'],(worker,'User'):facts['service_user'],
            (worker,'ExecStart'):command(PYTHON+' -B -m data_gateway.app_feedback_pipeline --config '+CONFIG+' run-once'),
            (gateway,'ExecStart'):command(official_gateway_argv()),(gateway,'EnvironmentFiles'):gateway_environment}
    return lambda unit,prop:values.get((unit,prop),'')


class UnitContractTests(unittest.TestCase):
    def test_official_cli_template_without_environmentfiles(self):
        self.assertEqual(gateway_config_source(command(official_gateway_argv()),'',PYTHON,CONFIG),'cli_config')
        for args in [PYTHON+' -B -m data_gateway --config '+CONFIG,
                     PYTHON+' -m data_gateway --config '+CONFIG+' serve',
                     PYTHON+' -B -m data_gateway serve --config='+CONFIG]:
            self.assertEqual(gateway_config_source(command(args),'',PYTHON,CONFIG),'cli_config')

    def test_environmentfiles_exact_entries_and_optional_flags(self):
        for flag in ('yes','no'):
            value=CONFIG+' (ignore_errors='+flag+')'
            self.assertEqual(gateway_config_source(command(official_gateway_argv()),value,PYTHON,CONFIG),'environment_file')
        collision='/different'+CONFIG+' (ignore_errors=no)'
        self.assertEqual(gateway_config_source(command(official_gateway_argv()),collision,PYTHON,CONFIG),'cli_config')
        entries=environment_files('"/etc/somnus gateway/first.env" (ignore_errors=yes) '+CONFIG+' (ignore_errors=no)')
        self.assertEqual(entries,[('/etc/somnus gateway/first.env',True),(CONFIG,False)])

    def test_environmentfile_cannot_hide_wrong_missing_or_repeated_cli_config(self):
        suffixes=['--config /etc/other.env','--config '+CONFIG+' --config '+CONFIG,
                  '--config=','--config','--config --config '+CONFIG,'serve']
        for suffix in suffixes:
            with self.subTest(suffix=suffix),self.assertRaises(u.DeploymentError):
                gateway_config_source(command(PYTHON+' -m data_gateway '+suffix),CONFIG+' (ignore_errors=no)',PYTHON,CONFIG)

    def test_shell_modules_multiplicity_and_unknown_arguments_rejected(self):
        candidates=[command('/bin/sh -c "'+official_gateway_argv()+'"',executable='/bin/sh'),
                    command(PYTHON+' -m unrelated --config '+CONFIG),
                    command(official_gateway_argv())+' '+command(official_gateway_argv()),
                    command(official_gateway_argv()+' init-admin'),
                    command(PYTHON+' -B -B -m data_gateway --config '+CONFIG),
                    command(official_gateway_argv()+' ; /bin/echo ignored'),
                    official_gateway_argv()]
        for value in candidates:
            with self.subTest(value=value),self.assertRaises(u.DeploymentError):
                gateway_config_source(value,'',PYTHON,CONFIG)

    def test_quoted_and_c_escaped_paths_preserve_exact_argument_boundaries(self):
        python='/opt/somnus gateway/venv/bin/python';config='/etc/somnus gateway/gateway.env'
        for shown_python,shown_config in [(json.dumps(python),json.dumps(config)),
                                          (python.replace(' ','\\x20'),config.replace(' ','\\x20'))]:
            text=command(shown_python+' -B -m data_gateway --config '+shown_config,executable=shown_python)
            self.assertEqual(gateway_config_source(text,json.dumps(config)+' (ignore_errors=no)',python,config),'environment_file')
        with self.assertRaises(u.DeploymentError):
            gateway_config_source(command(PYTHON+' -m data_gateway --config "'+CONFIG),'',PYTHON,CONFIG)

    def test_worker_real_r4_template_shape_and_metadata(self):
        text=command(PYTHON+' -B -m data_gateway.app_feedback_pipeline --config '+CONFIG+' run-once')
        self.assertTrue(python_config_command(text,PYTHON,CONFIG,'data_gateway.app_feedback_pipeline',action='run-once')['expected_config'])
        with self.assertRaises(u.DeploymentError):
            python_config_command(text.replace('run-once','serve'),PYTHON,CONFIG,'data_gateway.app_feedback_pipeline',action='run-once')

    def test_malformed_environmentfiles_and_fixed_boolean_diagnostics(self):
        for text in [CONFIG,CONFIG+' (ignore_errors=maybe)',CONFIG+' (ignore_errors=no) '+CONFIG+' (ignore_errors=yes)']:
            with self.assertRaises(u.DeploymentError):environment_files(text)
        with self.assertRaises(ContractError) as failure:
            gateway_config_source(command(PYTHON+' -m data_gateway --config /etc/other.env'),CONFIG+' (ignore_errors=no)',PYTHON,CONFIG)
        diagnostics=failure.exception.diagnostics
        self.assertTrue(diagnostics['single_command']);self.assertTrue(diagnostics['expected_python'])
        self.assertTrue(diagnostics['expected_module']);self.assertFalse(diagnostics['expected_config'])
        self.assertTrue(all(type(value) is bool for value in diagnostics.values()))
        self.assertNotIn('/etc/',json.dumps(diagnostics))


class PatchTests(unittest.TestCase):
    def test_cross_version_empty_fields_and_native_dump_are_irrelevant(self):
        modern=ast.parse('class C:\n    def f(self,*,a,b=None):\n        return b"value", ...\n')
        legacy=copy.deepcopy(modern)
        for node in ast.walk(legacy):
            for name in ('type_params','type_ignores'):
                if name in node._fields:
                    node._fields=tuple(field for field in node._fields if field!=name)
                    if hasattr(node,name):delattr(node,name)
        for node in ast.walk(modern):
            if isinstance(node,(ast.ClassDef,ast.FunctionDef)):
                if 'type_params' not in node._fields:node._fields=(*node._fields,'type_params')
                node.type_params=[]
        with patch('ast.dump',side_effect=AssertionError('Native dump must not be used')):
            self.assertEqual(fingerprint(legacy),fingerprint(modern))
            plan=recipe('X=1\n','X=2\n');self.assertEqual(plan['version'],2)
            self.assertIn('X=2',patched('X=1\n',plan))

    def test_nonempty_unknown_fields_and_list_none_positions_are_preserved(self):
        original=ast.parse('def f(*,a,b=None):\n    return False,0,"",b"x",...\n')
        changed=copy.deepcopy(original);node=changed.body[0]
        node._fields=(*node._fields,'future_semantics');node.future_semantics='nonempty'
        self.assertNotEqual(fingerprint(original),fingerprint(changed))
        changed=copy.deepcopy(original);changed.body[0].args.kw_defaults.reverse()
        self.assertNotEqual(fingerprint(original),fingerprint(changed))
        plan=recipe('X=1\n','X=2\n');plan['version']=1
        with self.assertRaises(PatchError):patched('X=1\n',plan)

    def test_method_patch_preserves_extra_hook_and_is_idempotent(self):
        old='"""module"""\nclass Service:\n    def item(self):\n        return 1\n'
        new='"""module"""\nimport json\nclass Service:\n    def item(self):\n        return 2\n    def translation(self):\n        return 3\n'
        plan=recipe(old,new);current=old+'\n# later unrelated installation\nUNRELATED_HOOK = True\n'
        result=patched(current,plan)
        self.assertIn('UNRELATED_HOOK = True',result)
        self.assertIn('return 2',result)
        self.assertIn('def translation',result)
        self.assertEqual(patched(result,plan),result)

    def test_unknown_installed_method_is_rejected(self):
        old='def f():\n    return 1\n';new='def f():\n    return 2\n'
        with self.assertRaises(PatchError):patched(old.replace('return 1','return 9'),recipe(old,new))

    def test_unknown_unchanged_dependency_is_rejected(self):
        old='A=1\ndef f():\n    return A\n';new=old.replace('return A','return 2')
        with self.assertRaises(PatchError):patched(old.replace('A=1','A=9'),recipe(old,new))


class UpgradeTests(unittest.TestCase):
    def setUp(self):
        temporary=tempfile.TemporaryDirectory();self.addCleanup(temporary.cleanup)
        self.root=Path(temporary.name);self.code=self.root/'app';self.code.mkdir();self.backups=self.root/'backups';self.backups.mkdir()
        self.env=self.root/'gateway.env';self.env.write_text('SYNTHETIC=1\n')
        self.facts=dict(code_root=str(self.code),backup_root=str(self.backups),service='gateway.service',
                        worker_service='worker.service',worker_timer='worker.timer',env_file=str(self.env))
        for key in ('pipeline_db','handling_db','accounts_db','feedback_db'):
            path=self.root/(key+'.sqlite3');self.facts[key]=str(path)
            with closing(sqlite3.connect(path)) as db:
                db.execute('CREATE TABLE facts(value INTEGER)');db.execute('INSERT INTO facts VALUES (1)');db.commit()
        targets={}
        for name in u.TARGETS:
            path=self.code/name;path.parent.mkdir(parents=True,exist_ok=True)
            if name in u.PATCHED:path.write_bytes(b'before=1\n')
            targets[name]=b'after=2\n'
        self.plan=dict(targets=targets,configs=[str(self.env)],sidecar=str(self.root/'pipeline.display-zh.sqlite3'),
                       already_applied=False,expected={str(self.code/name):u.disk_hash(self.code/name) for name in u.TARGETS})
        self.plan['expected'][str(self.env)]=u.sha(self.env)
        self.stack=ExitStack();self.addCleanup(self.stack.close)
        self.commands=[]
        self.stack.enter_context(patch.object(u,'run',side_effect=lambda command,**kw:self.commands.append(command)))
        self.stack.enter_context(patch.object(u,'unit_active',return_value=True))
        self.stack.enter_context(patch.object(u,'worker_running',return_value=False))
        self.stack.enter_context(patch.object(u,'health'))
        def write(path,data,mode=0o644):
            path=Path(path);path.parent.mkdir(exist_ok=True,parents=True);path.write_bytes(data)
        self.stack.enter_context(patch.object(u,'atomic_write',side_effect=write))
        self.stack.enter_context(patch.object(u,'save_json',side_effect=lambda path,value:write(path,(json.dumps(value)+'\n').encode())))

    def test_apply_backs_up_all_databases_and_private_config_without_model_calls(self):
        result=u.apply(self.facts,self.plan);backup=Path(result['backup'])
        self.assertTrue(result['applied']);self.assertFalse(result['paid_requests_started'])
        self.assertEqual((backup/'config-0').read_bytes(),self.env.read_bytes())
        self.assertTrue(all((backup/(key+'.sqlite3')).exists() for key in ('pipeline_db','handling_db','accounts_db','feedback_db')))
        self.assertTrue(all((self.code/name).read_bytes()==b'after=2\n' for name in u.TARGETS))
        self.assertFalse(any('kill' in str(command) for command in self.commands))
        self.assertIn(['systemctl','start','worker.timer'],self.commands)

    def test_health_failure_rolls_back_source_and_keeps_database_records(self):
        with patch.object(u,'health',side_effect=[u.DeploymentError('test health failure'),None]):
            with self.assertRaises(u.DeploymentError):u.apply(self.facts,self.plan)
        for name in u.PATCHED:self.assertEqual((self.code/name).read_bytes(),b'before=1\n')
        for name in u.ADDED:self.assertFalse((self.code/name).exists())
        self.assertEqual(self.env.read_text(),'SYNTHETIC=1\n')

    def test_rollback_preserves_records_added_since_install(self):
        result=u.apply(self.facts,self.plan);backup=Path(result['backup'])
        with closing(sqlite3.connect(self.facts['pipeline_db'])) as db:
            db.execute('INSERT INTO facts VALUES (99)');db.commit()
        u.rollback(self.facts,backup)
        with closing(sqlite3.connect(self.facts['pipeline_db'])) as db:
            self.assertEqual(db.execute('SELECT value FROM facts ORDER BY value').fetchall(),[(1,),(99,)])
        self.assertEqual((self.code/u.PATCHED[0]).read_bytes(),b'before=1\n')

    def test_later_change_blocks_rollback_before_any_service_action(self):
        result=u.apply(self.facts,self.plan);backup=Path(result['backup'])
        (self.code/u.PATCHED[0]).write_text('another_owner=True\n');self.commands.clear()
        with self.assertRaises(u.DeploymentError):u.rollback(self.facts,backup)
        self.assertEqual(self.commands,[])

    def test_worker_busy_timeout_restores_timer_without_killing(self):
        ticks=iter([0,1,2,3])
        with patch.object(u,'worker_running',return_value=True):
            with self.assertRaises(u.DeploymentError):u.quiesce(self.facts,True,timeout=1,clock=lambda:next(ticks),sleep=lambda _:None)
        self.assertEqual(self.commands,[['systemctl','stop','worker.timer'],['systemctl','start','worker.timer']])

    def test_concurrent_change_after_preflight_rejected(self):
        (self.code/u.PATCHED[0]).write_text('newer=True\n')
        with self.assertRaises(u.DeploymentError):u.apply(self.facts,self.plan)
        self.assertEqual(self.commands,[])

    def test_default_check_is_read_only_and_never_calls_paid_cli(self):
        before={str(path):path.read_bytes() for path in self.root.rglob('*') if path.is_file()}
        with patch.object(u,'os',SimpleNamespace(name='posix',geteuid=lambda:0)),patch.object(u,'integrity'),\
             patch.object(u,'discover_facts',return_value=self.facts),patch.object(u,'preflight',return_value=self.plan),\
             patch.object(u,'pipeline_cli',side_effect=AssertionError('No paid action')),patch('sys.stdout',io.StringIO()) as output:
            u.main([]);packet=json.loads(output.getvalue())
        self.assertTrue(packet['check']);self.assertFalse(packet['paid_requests_started'])
        self.assertEqual(before,{str(path):path.read_bytes() for path in self.root.rglob('*') if path.is_file()})

    def test_status_counts_and_remaining_budget_redact_source_data(self):
        packet=u.safe_status(dict(policy_id='app-display-zh-1',budget=dict(approved_total=1,attempts_total=1),
                                  counts=dict(ready=1),origin_result_id='PRIVATE',summary='PRIVATE',api_key='PRIVATE'))
        self.assertEqual(packet['remaining_budget'],0);self.assertEqual(packet['counts']['ready'],1)
        self.assertEqual(packet['counts']['queued'],0);self.assertNotIn('PRIVATE',json.dumps(packet))

    def test_repeated_pilot_never_enqueues_another_record(self):
        plan=copy.deepcopy(self.plan);plan['already_applied']=True
        actions=[]
        def cli(facts,action,extra=()):
            actions.append(action)
            if action=='translate-status':return dict(budget=dict(approved_total=1,attempts_total=1),counts=dict(ready=1))
            if action=='translate-enqueue':self.fail('Repeated pilot must not add a queued record')
            return dict(state='idle')
        with patch.object(u,'pipeline_cli',side_effect=cli):
            first=u.pilot(self.facts,plan);second=u.pilot(self.facts,plan)
        self.assertEqual(first['enqueue']['enqueued'],0);self.assertEqual(second['enqueue']['enqueued'],0)
        self.assertNotIn('translate-enqueue',actions)

    def test_default_check_uses_actual_template_contract_with_no_environmentfile(self):
        facts=dict(self.facts,python=PYTHON,env_file=CONFIG,service_user='somnus-gateway')
        before={str(path):path.read_bytes() for path in self.root.rglob('*') if path.is_file()}
        with patch.object(u,'os',SimpleNamespace(name='posix',geteuid=lambda:0)),patch.object(u,'integrity'),\
             patch.object(u,'discover_facts',return_value=facts),patch.object(u,'unit_property',side_effect=scheduler_values(facts)),\
             patch.object(u,'database_contract',return_value=self.plan['sidecar']),patch.object(u,'proposed_sources',return_value=self.plan['targets']),\
             patch.object(u,'staging_check'),patch.object(u,'private_configs',return_value=[self.env]),\
             patch.object(u,'pipeline_cli',side_effect=AssertionError('No paid action')),patch('sys.stdout',io.StringIO()) as output:
            u.main([]);packet=json.loads(output.getvalue())
        self.assertTrue(packet['check']);self.assertEqual(packet['config_loading_method'],'cli_config')
        self.assertEqual(before,{str(path):path.read_bytes() for path in self.root.rglob('*') if path.is_file()})


class CrossVersionAstTests(unittest.TestCase):
    def test_old_and_new_empty_ast_fields_have_identical_wire_format(self):
        text='"module docs"\nclass X:\n def f(self, *, x, y=None):\n  return {None: (False, 0, "")}\n'
        current=ast.parse(text);legacy=copy.deepcopy(current)
        for node in ast.walk(legacy):
            if hasattr(node,'type_params'):
                node._fields=tuple(name for name in node._fields if name!='type_params')
                delattr(node,'type_params')
        self.assertEqual(fingerprint(current),fingerprint(legacy))
        missing_empty=copy.deepcopy(current)
        for node in ast.walk(missing_empty):
            for name in tuple(node._fields):
                value=getattr(node,name,None)
                if value is None or isinstance(value,list) and not value:
                    node._fields=tuple(field for field in node._fields if field!=name)
                    if hasattr(node,name):delattr(node,name)
        self.assertEqual(fingerprint(current),fingerprint(missing_empty))

    def test_nonempty_unknown_fields_and_semantic_defaults_are_not_ignored(self):
        tree=ast.parse('def f(*, x):\n return 0\n');changed=copy.deepcopy(tree)
        changed.body[0]._fields=(*changed.body[0]._fields,'future_contract_field')
        changed.body[0].future_contract_field=[ast.Constant(value='nonempty')]
        self.assertNotEqual(fingerprint(tree),fingerprint(changed))
        self.assertNotEqual(fingerprint(tree),fingerprint(ast.parse('def f(*, x=None):\n return 0\n')))
        for value in ('False','0','""','None'):
            self.assertNotEqual(fingerprint(ast.parse('x='+value)),fingerprint(ast.parse('x=1')))
        plan=recipe('x=1\n','x=2\n')
        self.assertEqual(plan['version'],2)
        self.assertEqual(patched('x=1\n',plan),'x=2\n')
        plan['version']=1
        with self.assertRaises(PatchError):patched('x=1\n',plan)


if __name__=='__main__':unittest.main()
