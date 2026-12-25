# tests/run_gate_smoke.py — 运行互斥/排队回归（隔离临时项目 + 临时端口）
# 用法：DEVBOARD_BASE=http://127.0.0.1:5183/api DEVBOARD_TMP=<dir> python tests/run_gate_smoke.py
import json, os, shutil, time, urllib.request, urllib.error, tempfile

BASE = os.environ.get('DEVBOARD_BASE', 'http://127.0.0.1:5183/api')
# 每次跑用独立目录：避免上一次异常中断留下的「已登记项目」让本轮创建失败
_TMP_BASE = os.environ.get('DEVBOARD_TMP', os.path.join(tempfile.gettempdir(), 'dev-board-gate'))
TMP = '%s-%d' % (_TMP_BASE, int(time.time()))


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {'Content-Type': 'application/json'} if data else {}
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read().decode('utf-8', 'replace'))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode('utf-8', 'replace'))


fails = []


def check(name, cond, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name + ((' | ' + str(extra)[:400]) if extra else ''))
    if not cond:
        fails.append(name)


# 等服务起来
ok = False
for _ in range(60):
    try:
        st, _r = call('GET', '/health')
        if st == 200:
            ok = True
            break
    except Exception:
        pass
    time.sleep(0.25)
check('服务健康', ok)
if not ok:
    raise SystemExit(1)

if os.path.isdir(TMP):
    shutil.rmtree(TMP, ignore_errors=True)
os.makedirs(TMP, exist_ok=True)

st, r = call('POST', '/projects', {'name': '运行互斥回归', 'path': TMP})
if st == 200 and r.get('success'):
    pid = r['data']['id']
else:
    # 目录被历史项目占用时复用那一条，保证回归可重跑
    _st, _list = call('GET', '/projects')
    hit = next((p for p in ((_list or {}).get('data') or []) if os.path.normcase(p.get('path', '')) == os.path.normcase(TMP)), None)
    pid = hit['id'] if hit else None
    r = r if pid else r
check('创建临时项目', bool(pid), r)

LONG = 'node -e "setTimeout(()=>console.log(\'gate-long done\'),5000)"'
QUICK = 'node -e "console.log(\'quick done\')"'

st, r = call('POST', '/scripts', {'project_id': pid, 'name': '门禁-长跑', 'type': 'other', 'command': LONG, 'timeout': 60})
check('注册长跑脚本', st == 200 and r.get('success'), r)
long_id = r['data']['id']
st, r = call('POST', '/scripts', {'project_id': pid, 'name': '门禁-短跑', 'type': 'other', 'command': QUICK, 'timeout': 60})
check('注册短跑脚本', st == 200 and r.get('success'), r)
quick_id = r['data']['id']

# 1) 首次触发 → running
st, r = call('POST', '/test-runs/run/' + long_id, {})
check('首次执行 running', st == 200 and r['data']['status'] == 'running', r)
run1 = r['data']['id']

# 2) 同脚本重复触发 → skipped（门禁互斥）
st, r = call('POST', '/test-runs/run/' + long_id, {})
check('同脚本重复触发被跳过', st == 200 and r['data']['status'] == 'skipped', r)
check('跳过原因写入输出', '已跳过' in (r['data'].get('output') or '') and run1 in (r['data'].get('output') or ''), r['data'].get('output'))

# 3) mode=wait → queued
st, r = call('POST', '/test-runs/run/' + long_id, {'mode': 'wait'})
check('mode=wait 进入排队', st == 200 and r['data']['status'] == 'queued', r)
run2 = r['data']['id']

# 4) 同项目别的脚本 → queued + queue_position
st, r = call('POST', '/test-runs/run/' + quick_id, {})
check('同项目其它脚本排队', st == 200 and r['data']['status'] == 'queued' and r['data'].get('queue_position') == 3, r)
run3 = r['data']['id']

# 5) 非法 mode → 400
st, r = call('POST', '/test-runs/run/' + quick_id, {'mode': 'parallel'})
check('非法 mode 被拒绝', st == 400 and not r.get('success'), r)

# 6) 等全部结束
deadline = time.time() + 60
rows = []
while time.time() < deadline:
    st, r = call('GET', '/test-runs?project_id=' + pid + '&include_output=1')
    rows = r.get('data') or []
    if rows and all(x['status'] not in ('running', 'queued', 'retrying') for x in rows):
        break
    time.sleep(1)

by_id = {x['id']: x for x in rows}
check('四个记录齐备', len(rows) == 4, [(x['id'], x['status']) for x in rows])
check('首个执行通过', by_id.get(run1, {}).get('status') == 'passed', by_id.get(run1))
check('wait 记录排队后通过', by_id.get(run2, {}).get('status') == 'passed', by_id.get(run2))
check('短跑脚本排队后通过', by_id.get(run3, {}).get('status') == 'passed', by_id.get(run3))
check('排队记录标注等待', '排队' in (by_id.get(run2, {}).get('output') or ''), by_id.get(run2, {}).get('output'))
check('排队串行：后一个开始时间不早于前一个结束',
      (by_id.get(run2, {}).get('started_at') or '') >= (by_id.get(run1, {}).get('finished_at') or ''),
      (by_id.get(run1, {}).get('finished_at'), by_id.get(run2, {}).get('started_at')))
check('跳过记录不算通过', sum(1 for x in rows if x['status'] == 'skipped') == 1, [(x['id'], x['status']) for x in rows])

st, r = call('DELETE', '/projects/' + pid)
check('删除临时项目', st == 200 and r.get('success'), r)
shutil.rmtree(TMP, ignore_errors=True)

print('\nFAILED: ' + ', '.join(fails) if fails else '\nALL PASS')
raise SystemExit(1 if fails else 0)
