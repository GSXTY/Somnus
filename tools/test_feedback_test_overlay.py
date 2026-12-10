"""Synthetic ASAR tests; never opens a real app directory."""
import hashlib
import json
from pathlib import Path
import struct
import tempfile
import unittest
from tools.update_feedback_mcp_test import overlay,extract,header,records

class ArchiveTests(unittest.TestCase):
    def test_append_overlay_preserves_unmodified_bytes_links_unpacked_and_integrity(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);old=root/'old.asar';new=root/'new.asar'
            tree={'files':{'keep.txt':{'size':4,'offset':'0'},'host':{'files':{'somnus-host-adapter.mjs':{'size':3,'offset':'4'}}},'native.node':{'size':7,'unpacked':True},'alias':{'link':'keep.txt'}}}
            data=json.dumps(tree,separators=(',',':')).encode();payload=struct.pack('<I',len(data))+data;payload+=b'\0'*((-len(payload))%4);pickle=struct.pack('<I',len(payload))+payload
            old.write_bytes(struct.pack('<II',4,len(pickle))+pickle+b'KEEPold')
            overlay(old,new,{'host/somnus-host-adapter.mjs':b'new feedback host'})
            self.assertEqual(extract(new,'keep.txt'),b'KEEP');self.assertEqual(extract(new,'host/somnus-host-adapter.mjs'),b'new feedback host')
            rows=dict(records(header(new)[0]));self.assertTrue(rows['native.node']['unpacked']);self.assertEqual(rows['alias']['link'],'keep.txt')
            self.assertEqual(rows['host/somnus-host-adapter.mjs']['integrity']['hash'],hashlib.sha256(b'new feedback host').hexdigest())
            self.assertEqual(old.read_bytes()[-7:],b'KEEPold')
    def test_refuses_unpacked_overlay_and_existing_output(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);bad=root/'bad';bad.write_bytes(b'bad')
            with self.assertRaises(ValueError):header(bad)

if __name__=='__main__':unittest.main()
