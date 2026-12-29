# tests/rest_regress.py — REST 全量回归（隔离临时项目 + 临时端口；真实项目校验由 DEVBOARD_CHECK_REAL=1 显式开启）
# 用法：DEVBOARD_BASE=http://127.0.0.1:5180/api DEVBOARD_TMP=<dir> python tests/rest_regress.py
import json, urllib.request, urllib.error, urllib.parse, os, time, shutil, sys, tempfile

BASE = os.environ.get('DEVBOARD_BASE', 'http://127.0.0.1:5180/api')
TMP = os.environ.get('DEVBOARD_TMP', os.path.join(tempfile.gettempdir(), 'dev-board-regress'))

def call(method, path, body=None, raw=False, params=None):
    if params:
        path += '?' + urllib.parse.urlencode(params)
    data = None
    headers = {}
    if body is not None:
        if isinstance(body, bytes):
            data = body
        else:
            data = json.dumps(body).encode()
            headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as r:
            txt = r.read().decode('utf-8', 'replace')
            return r.status, (txt if raw else json.loads(txt))
    except urllib.error.HTTPError as e:
        txt = e.read().decode('utf-8', 'replace')
        try: return e.code, json.loads(txt)
        except Exception: return e.code, txt

fails = []
def check(name, cond, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name + ((' | ' + str(extra)) if extra else ''))
    if not cond: fails.append(name)

if os.path.isdir(TMP):
    shutil.rmtree(TMP, ignore_errors=True)
os.makedirs(TMP, exist_ok=True)

# 1. 项目
st, r = call('POST', '/projects', {'name': '回归临时项目', 'path': TMP})
check('创建项目', st == 200 and r.get('success'), r)
pid = r['data']['id']
check('创建项目即建 .dev-board 目录', os.path.isdir(os.path.join(TMP, '.dev-board')))
st, r = call('POST', '/projects', {'name': '重复路径', 'path': TMP})
check('重复路径被拒绝', st == 400, r)
st, r = call('POST', '/projects', {'name': '不存在目录', 'path': os.path.join(TMP, 'no-such-dir-xyz')})
check('不存在目录被拒绝', st == 400, r)

# 2. 需求（创建计划前必须先录入需求，计划需关联 requirement_ids）
st, r = call('POST', '/requirements', {'project_id': pid, 'id': 'REQ-REG-1', 'kind': 'requirement', 'title': '回归需求1', 'basis': '回归测试', 'impl_status': ''})
check('录入需求', st == 200 and r.get('success'), r)
req_id = r['data']['id'] if r.get('data') else 'REQ-REG-1'

# 3. 计划
st, r = call('POST', '/plans', {'project_id': pid, 'title': '回归计划A', 'category': '测试', 'priority': 'P1', 'status': 'planning',
    'requirement_ids': [req_id],
    'config': {'summary': '摘要A', 'acceptance': '验收A', 'checklist': [{'date': '2026-12-24', 'action': '步骤1'}], 'test_cases': ['TC-1']}})
check('创建计划', st == 200 and r['data']['id'], r)
plan_id = r['data']['id']
st, r = call('PUT', f'/plans/{plan_id}', {'project_id': pid, 'title': '回归计划A改', 'status': 'in_progress', 'config': {'summary': '摘要A2'}})
cfg = r['data']['config'] if st == 200 else {}
check('更新计划(config 浅合并保留 checklist/acceptance)', st == 200 and cfg.get('checklist') and cfg.get('acceptance') == '验收A', cfg)
st, r = call('POST', '/plans', {'project_id': pid, 'title': '回归计划B', 'category': '测试', 'status': 'planning', 'requirement_ids': [req_id], 'config': {'test_cases': ['TC-B1']}})
check('创建计划B', st == 200 and r.get('data', {}).get('id'), r)
plan2 = r['data']['id'] if st == 200 else plan_id
# 计划创建门槛（REQ-PLANTC-001）：缺 test_cases 的建计划请求必须被 400 拒绝
st, r = call('POST', '/plans', {'project_id': pid, 'title': '回归计划缺用例', 'category': '测试', 'status': 'planning', 'requirement_ids': [req_id]})
check('创建计划缺测试用例被拒(400, config.test_cases)', st == 400 and any(e.get('field') == 'config.test_cases' for e in (r.get('errors') or [])), r)
st, r = call('GET', '/plans', params={'project_id': pid, 'q': '回归', 'category': '测试', 'priority': 'P1', 'status': 'in_progress'})
check('计划模糊+分类+优先级+状态组合筛选', st == 200 and r['total'] == 1 and r['data'][0]['id'] == plan_id, r.get('total'))
st, r = call('GET', '/plans/categories', params={'project_id': pid})
check('计划分类清单', st == 200 and r['data'] == ['测试'], r.get('data'))

# 3. Bug
st, r = call('POST', '/bugs', {'project_id': pid, 'plan_id': plan_id, 'title': '回归Bug1', 'type': '界面', 'severity': 'high', 'status': 'open',
    'description': '描述', 'focus': True, 'focus_reason': '反复出现', 'related_bugs': ['BUG-X-1']})
check('创建 Bug', st == 200 and r['data']['focus'] is True and r['data']['related_bugs'] == ['BUG-X-1'], r)
bug_id = r['data']['id']
st, r = call('POST', '/bugs', {'project_id': pid, 'title': '无计划Bug', 'type': '界面', 'severity': 'low', 'status': 'open'})
bug2 = r['data']['id']
st, r = call('POST', '/bugs', {'project_id': pid, 'title': 'x', 'status': 'bogus'})
check('非法枚举被拒绝', st == 400, r)
st, r = call('POST', '/bugs', {'project_id': pid, 'title': 'x', 'unknown_field': 1})
check('未知字段被拒绝', st == 400, r)
st, r = call('POST', '/bugs', {'project_id': pid, 'title': 'x', 'status': 'transferred'})
check('新建 transferred 无 plan_id 被拒绝', st == 400, r)
st, r = call('PUT', f'/bugs/{bug2}', {'project_id': pid, 'status': 'transferred'})
check('改为 transferred 无 plan_id 被拒绝', st == 400, r)
st, r = call('PUT', f'/bugs/{bug2}', {'project_id': pid, 'status': 'transferred', 'plan_id': plan2})
check('改为 transferred 带 plan_id 成功', st == 200 and r['data']['status'] == 'transferred', r)
st, r = call('PUT', f'/bugs/{bug_id}', {'project_id': pid, 'status': 'transferred'})
check('已有 plan_id 时改 transferred 通过', st == 200 and r['data']['status'] == 'transferred', r)

st, r = call('GET', '/bugs', params={'project_id': pid, 'q': '回归', 'category': '界面', 'status': 'transferred', 'focus': 'true'})
check('Bug 模糊+分类+状态+focus 组合筛选', st == 200 and r['total'] == 1 and r['data'][0]['id'] == bug_id, r.get('total'))
st, r = call('GET', '/bugs', params={'project_id': pid, 'plan_id': plan_id})
check('Bug 按 plan_id 过滤', st == 200 and r['total'] == 1, r.get('total'))
st, r = call('GET', '/bugs/categories', params={'project_id': pid})
check('Bug 分类清单', st == 200 and r['data'] == ['界面'], r.get('data'))
st, r = call('GET', f'/bugs/{bug_id}', params={'project_id': pid})
check('获取单个 Bug', st == 200 and r['data']['id'] == bug_id, r)

# 4. 脚本 + 关联 + 执行
st, r = call('POST', '/scripts', {'project_id': pid, 'name': '回归脚本', 'type': 'other', 'command': 'node -e "console.log(123)"', 'params': {'a': 1}, 'timeout': 30})
check('创建脚本', st == 200, r)
sid = r['data']['id']
st, r = call('POST', '/links', {'project_id': pid, 'script_id': sid, 'source_type': 'bug', 'source_id': bug_id, 'relation_type': 'regression'})
check('创建关联', st == 200 and r['data'].get('source_title') == '回归Bug1' and r['data'].get('script_name') == '回归脚本', r)
lid = r['data']['id']
st, r = call('POST', '/links', {'project_id': pid, 'script_id': sid, 'source_type': 'bug', 'source_id': bug_id, 'relation_type': 'regression'})
check('重复关联幂等（不新增）', st == 200 and r['data']['id'] == lid, r)
st, r = call('POST', '/links', {'project_id': pid, 'script_id': sid, 'source_type': 'bug', 'source_id': 'no-such-bug', 'relation_type': 'regression'})
check('关联不存在对象被拒绝', st == 400, r)
st, r = call('GET', '/links', params={'project_id': pid, 'script_id': sid})
check('按 script_id 查关联', st == 200 and r['total'] == 1, r.get('total'))

st, r = call('POST', f'/test-runs/run/{sid}')
check('执行脚本', st == 200 and r['data']['status'] == 'running', r)
run_id = r['data']['id']
rr = None
for _ in range(30):
    time.sleep(0.5)
    st, rr = call('GET', f'/test-runs/{run_id}', params={'project_id': pid, 'include_output': 1})
    if rr['data']['status'] != 'running': break
check('脚本执行完成且输出正常', rr['data']['status'] == 'passed' and rr['data']['exit_code'] == 0 and '123' in (rr['data']['output'] or ''), (rr['data']['status'], rr['data']['exit_code'], (rr['data']['output'] or '')[:60]))
st, r = call('GET', '/test-runs', params={'project_id': pid})
check('测试记录列表带 script_name', st == 200 and r['total'] >= 1 and r['data'][0].get('script_name') == '回归脚本', r.get('total'))
# 列表瘦身：默认不带 output
st, r = call('GET', '/test-runs', params={'project_id': pid})
check('列表默认无 output', all('output' not in x for x in r['data']), 'output 泄漏')

# 5. 附件
boundary = '----wbregress'
body = (f'--{boundary}\r\nContent-Disposition: form-data; name="project_id"\r\n\r\n{pid}\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="owner_type"\r\n\r\nbug\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="owner_id"\r\n\r\n{bug_id}\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="note.txt"\r\nContent-Type: text/plain\r\n\r\n').encode() + b'hello attachment' + f'\r\n--{boundary}--\r\n'.encode()
req = urllib.request.Request(BASE + '/attachments', data=body, method='POST', headers={'Content-Type': f'multipart/form-data; boundary={boundary}'})
try:
    with urllib.request.urlopen(req) as resp:
        up = json.loads(resp.read().decode())
except urllib.error.HTTPError as e:
    up = {'error': e.read().decode()}
check('上传附件', isinstance(up, dict) and up.get('success'), str(up)[:160])
att = up['data']['id'] if isinstance(up, dict) and up.get('success') else None
if att:
    st, r = call('GET', '/attachments', params={'project_id': pid, 'owner_type': 'bug', 'owner_id': bug_id})
    check('附件列表', st == 200 and len(r['data']) == 1 and r['data'][0]['filename'] == 'note.txt', r)
    st, txt = call('GET', f'/attachments/{att}/download', raw=True, params={'project_id': pid})
    check('附件下载内容一致', st == 200 and txt == 'hello attachment', repr(txt))
    check('附件落盘在项目目录', os.path.isdir(os.path.join(TMP, '.dev-board', 'uploads')) and len(os.listdir(os.path.join(TMP, '.dev-board', 'uploads'))) >= 1)

# 6. 删除
if att:
    st, r = call('DELETE', f'/attachments/{att}', {'project_id': pid})
    check('删除附件', st == 200, r)
st, r = call('DELETE', f'/links/{lid}', {'project_id': pid})
check('删除关联', st == 200, r)
st, r = call('DELETE', f'/scripts/{sid}', {'project_id': pid})
check('删除脚本', st == 200, r)
st, r = call('DELETE', f'/bugs/{bug_id}', {'project_id': pid})
check('删除 Bug', st == 200, r)
st, r = call('DELETE', f'/bugs/{bug2}', {'project_id': pid})
check('删除 Bug2', st == 200, r)
st, r = call('DELETE', f'/plans/{plan_id}', {'project_id': pid})
check('删除计划', st == 200, r)
st, r = call('DELETE', f'/plans/{plan2}', {'project_id': pid})
check('删除计划2', st == 200, r)
st, r = call('DELETE', f'/projects/{pid}')
check('删除项目（保留 .dev-board）', st == 200 and os.path.isdir(os.path.join(TMP, '.dev-board')), r)

# 7/8. 真实项目只读校验（可选：默认关闭，DEVBOARD_CHECK_REAL=1 时校验本机真实项目）
CHECK_REAL = os.environ.get('DEVBOARD_CHECK_REAL') == '1'
if CHECK_REAL:
    st, r = call('GET', '/projects')
    real = [p for p in r['data'] if p['name'] == '我的传奇']
    check('真实项目存在且统计量级正确', bool(real) and real[0]['planCount'] >= 100 and real[0]['bugCount'] >= 100 and real[0]['scriptCount'] >= 13, real)
    if real:
        st, r = call('GET', '/links', params={'project_id': real[0]['id']})
        check('真实项目悬挂关联已清理', st == 200 and r['total'] == 0, r)
        rpid = real[0]['id']
        st, r = call('GET', '/docs', params={'project_id': rpid, 'limit': 5})
        check('资料-文档列表分页', st == 200 and r['total'] >= 100 and len(r['data']) == 5 and 'content' not in r['data'][0], r.get('total'))
        st, r = call('GET', '/docs/categories', params={'project_id': rpid})
        check('资料-文档分类带 success', st == 200 and len(r.get('data') or []) >= 7, r.get('data'))
        doc_id = None
        st, r = call('GET', '/docs', params={'project_id': rpid, 'q': 'PRD'})
        doc_id = r['data'][0]['id'] if r['data'] else None
        st, r = call('GET', f'/docs/{doc_id}', params={'project_id': rpid})
        check('资料-文档详情含全文', st == 200 and len(r['data']['content']) > 10000, len(r['data'].get('content', '')))
        st, r = call('GET', '/acceptance', params={'project_id': rpid, 'series': 'B'})
        check('资料-验收系列筛选', st == 200 and r['total'] >= 14 and all(x['series'] == 'B' for x in r['data']), r.get('total'))
        st, r = call('GET', '/acceptance/A1', params={'project_id': rpid})
        check('资料-验收详情按 key', st == 200 and r['data']['id'] == 'A1' and 'test_file' in r['data'], r['data'].get('key'))
        st, r = call('GET', '/requirements', params={'project_id': rpid, 'kind': 'pending'})
        check('资料-需求类型筛选', st == 200 and r['total'] >= 0, r.get('total'))
        st, r = call('GET', '/requirements/MAP-001', params={'project_id': rpid})
        check('资料-需求详情含互链', st == 200 and isinstance(r['data']['acceptance_ids'], list) and isinstance(r['data']['plan_ids'], list), r['data'].get('acceptance_ids'))
    else:
        print('SKIP 资料库真实项目只读校验（未找到真实项目）')
else:
    print('SKIP 真实项目只读校验（默认关闭；设置 DEVBOARD_CHECK_REAL=1 可开启）')

# 9. 目录浏览（项目路径选择器）
st, r = call('GET', '/files/drives')
check('目录浏览-盘符列表', st == 200 and r.get('success') is True and isinstance(r.get('data'), list), r.get('data'))
st, r = call('GET', '/files/browse', params={'path': TMP})
check('目录浏览-列出子目录', st == 200 and r.get('success') is True and any(x.get('name') == '.dev-board' for x in (r.get('data') or [])), len(r.get('data') or []))
st, r = call('GET', '/files/browse', params={'path': os.path.join(TMP, 'no-such-dir-xyz')})
check('目录浏览-不存在目录返回 404', st == 404 and r.get('success') is False, r)
st, r = call('GET', '/files/browse', params={'path': ''})
check('目录浏览-缺 path 返回 400', st == 400 and r.get('success') is False, r)

# 清理临时项目（避免注册库残留导致下次 path 冲突）
call('DELETE', f'/projects/{pid}', {'project_id': pid})

print()
print('FAILED:', fails if fails else 'none')
sys.exit(1 if fails else 0)
