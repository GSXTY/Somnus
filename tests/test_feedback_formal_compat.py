"""Pure code transformations used by the preserved-runtime formal freeze."""
import types
import unittest
from tools.update_feedback_mcp_formal import find, replace_method, extend_proxy

class FormalCompatibilityTests(unittest.TestCase):
    def test_method_overlay_keeps_all_other_code_and_signature(self):
        old=compile('class AssistantService:\n def start_company_web_runtime(self,remote=None): return "old"\n def unrelated(self): return "keep"\n','old.py','exec')
        new=compile('class AssistantService:\n def start_company_web_runtime(self,remote=None): return "new"\n','new.py','exec')
        replacement=find(new,'AssistantService.start_company_web_runtime')
        patched=replace_method(old,'AssistantService.start_company_web_runtime',replacement)
        self.assertEqual(find(patched,'AssistantService.unrelated'),find(old,'AssistantService.unrelated'))
        self.assertEqual(find(patched,'AssistantService.start_company_web_runtime'),replacement)
        old_scope={};new_scope={};exec(old,old_scope);exec(patched,new_scope)
        self.assertEqual(old_scope['AssistantService']().start_company_web_runtime(),'old')
        self.assertEqual(new_scope['AssistantService']().start_company_web_runtime(),'new')
        self.assertEqual(new_scope['AssistantService']().unrelated(),'keep')
    def test_proxy_extension_changes_one_closed_allowlist_only(self):
        old=compile('ROOTS={"overview","items","service-status","assignees"}\nother="keep"\n','proxy.py','exec')
        patched=extend_proxy(old);scope={};exec(patched,scope)
        self.assertEqual(scope['ROOTS'],{'overview','items','service-status','assignees','operation-records'})
        self.assertEqual(scope['other'],'keep');self.assertEqual(old.co_code,patched.co_code)
        with self.assertRaises(ValueError):extend_proxy(compile('ROOTS={"other"}','unknown.py','exec'))

if __name__=='__main__':unittest.main()
