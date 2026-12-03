"""Read-only DB preflight. Never print URL, schema or rows."""
from pathlib import Path
import re, sys
from urllib.parse import urlsplit
from agent_core.sql_access import SqlSettings, run, schema
try:
    checked, tables_file = map(Path, sys.argv[1:])
    urls=[]
    for line in checked.read_text().splitlines():
        if not line.strip().startswith('#') and '=' in line:
            key,value=line.split('=',1)
            if key.strip()=='ANALYTICS_DB_URL':urls.append(value.strip().strip('"\x27'))
    assert len(urls)==1 and urlsplit(urls[0]).scheme in ('mysql','mysql+pymysql')
    tables=tuple(line.strip() for line in tables_file.read_text().splitlines() if line.strip())
    assert tables and len(tables)<=100 and len(tables)==len(set(tables))
    assert all(re.fullmatch(r'[a-z_][a-z0-9_]*',table) for table in tables)
    settings=SqlSettings(urls[0],max_rows=1,timeout_seconds=15,allowed_tables=tables,audit_path=None)
    found={item['table'].lower() for item in schema(settings,limit_tables=100)}
    assert set(tables).issubset(found)
    run('SELECT 1 FROM `'+tables[0]+'` LIMIT 1',settings)
    from agent_core.workbench import dashboard
    overview=dashboard({'source':['live'],'model':['all']},settings=settings,aggregate_only=True)
    assert overview.get('source',{}).get('mode')=='live' and overview['source'].get('connected') is True
    assert overview.get('users')==[] and overview.get('alerts')==[]
except Exception:
    raise SystemExit('Read-only database preflight failed. Private URL/schema/rows intentionally not printed.') from None
print('Read-only database preflight PASS: allowlisted schema, bounded SELECT and aggregate live dashboard available.')
