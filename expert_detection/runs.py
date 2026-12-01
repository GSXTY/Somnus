"""运行外部 Detector V31 命令并暴露它发布的报告。

设计要点：
  - Somnus 不自带这套算法；用子进程调用 Detector 自己的 ``run_cli.py``，行为与它在
    命令行里跑完全一致（"现在检测都用 detector"）。
  - 每个任务在 ``<data>/expert-runs/<run_id>/`` 下工作：CSV 写进去，Detector 的
    审核目录也生成在里面，便于整体归档或删除。
  - Detector 的产物是 ``published_<stamp>/comparison.html`` 加若干 CSV/JSON；
    这里只负责找到它、把日志尾部回给界面、按文件名提供下载。
  - 不改 Detector 目录、不读它的 api_key.txt；密钥由 Detector 自己的规则决定。
"""
from __future__ import annotations

import csv
import os
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from server import paths

MODES = ('light', 'fast', 'deep')
DEFAULT_DETECTOR_DIR = Path(r'D:\VVFLY\analyze_test_data_csv\Detector_v31_release')
MAX_LINE = 400
MAX_LINES = 300


def detector_dir() -> Path | None:
    """Detector 目录：优先 EXPERT_DETECTOR_DIR，其次默认路径。"""
    configured = os.getenv('EXPERT_DETECTOR_DIR', '').strip()
    candidate = Path(configured).expanduser() if configured else DEFAULT_DETECTOR_DIR
    return candidate if (candidate / 'run_cli.py').is_file() else None


def interpreter() -> str | None:
    """运行 Detector 的 Python。打包后的后端里没有 python，必须外置。"""
    configured = os.getenv('EXPERT_PYTHON', '').strip()
    if configured:
        return configured if Path(configured).is_file() or shutil.which(configured) else None
    return shutil.which('python') or shutil.which('python3')


def runs_root() -> Path:
    root = paths.default_data_dir() / 'expert-runs'
    root.mkdir(parents=True, exist_ok=True)
    return root


def list_runs(limit: int = 20) -> list[dict[str, Any]]:
    """按时间倒序列出任务（内存里的优先，其次是磁盘上的历史目录）。"""
    seen: set[str] = set()
    result: list[dict[str, Any]] = []
    with _lock:
        live = list(_runs.values())
    for run in sorted(live, key=lambda item: item.started, reverse=True):
        seen.add(run.id)
        result.append(run.snapshot())
    if len(result) < limit:
        root = runs_root()
        for directory in sorted((p for p in root.iterdir() if p.is_dir()), reverse=True):
            if directory.name in seen:
                continue
            csv_files = sorted(directory.glob('*.csv'))
            saved = sorted(directory.rglob('comparison.html'), key=lambda p: p.stat().st_mtime)
            result.append({
                'id': directory.name,
                'mode': '',
                'status': 'done' if saved else 'unknown',
                'elapsed': 0,
                'file': csv_files[0].name if csv_files else '',
                'report': bool(saved),
                'historical': True,
            })
            if len(result) >= limit:
                break
    return result[:limit]


def request_cancel(run_id: str) -> dict[str, Any]:
    """请求取消：标记后终止子进程（已完成的任务保持原状态）。"""
    with _lock:
        run = _runs.get(run_id)
        process = run.process if run else None
    if run is None:
        raise KeyError(run_id)
    if run.status != 'running':
        return run.snapshot()
    run.cancel_requested = True
    if process is not None and process.poll() is None:
        try:
            process.terminate()
        except OSError:
            pass
    run.log('已请求取消')
    return run.snapshot()


def _safe_name(name: str) -> str:
    base = os.path.basename(name or 'recording.csv').strip() or 'recording.csv'
    cleaned = ''.join(ch for ch in base if ch not in '\\/:*?"<>|').strip('. ')
    return cleaned if cleaned.lower().endswith('.csv') else f'{cleaned or "recording"}.csv'


class Run:
    def __init__(self, run_id: str, directory: Path, mode: str, csv_path: Path) -> None:
        self.id = run_id
        self.directory = directory
        self.mode = mode
        self.csv_path = csv_path
        self.status = 'running'
        self.error = ''
        self.started = time.time()
        self.finished: float | None = None
        self.lines: list[str] = []
        self.report: Path | None = None
        self.process: subprocess.Popen[bytes] | None = None
        self.cancel_requested = False

    def log(self, line: str) -> None:
        text = line.rstrip()
        if not text:
            return
        self.lines.append(text[:MAX_LINE])
        del self.lines[:-MAX_LINES]

    def snapshot(self) -> dict[str, Any]:
        payload = {
            'id': self.id,
            'mode': self.mode,
            'status': self.status,
            'error': self.error,
            'started': self.started,
            'finished': self.finished,
            'elapsed': round((self.finished or time.time()) - self.started, 1),
            'log': self.lines[-40:],
            'report': bool(self.report),
            'file': self.csv_path.name,
        }
        return payload


_lock = threading.Lock()
_runs: dict[str, Run] = {}


def _publish(run: Run) -> None:
    found = sorted(run.directory.rglob('comparison.html'), key=lambda p: p.stat().st_mtime)
    if found:
        run.report = found[-1]


def _pump(run: Run, process: subprocess.Popen[str], log_path: Path) -> None:
    """等待进程并把日志尾行同步到任务状态。

    stdout/stderr 直接写文件，不走管道：Detector 在长录制上会连续输出阶段行，
    管道 + CREATE_NO_WINDOW 的组合曾让子进程停在启动阶段（CPU 不增长）。
    """
    try:
        code = process.wait()
    finally:
        if log_path.is_file():
            try:
                for line in log_path.read_text(encoding='utf-8', errors='replace').splitlines():
                    run.log(line)
            except OSError:
                pass
        run.finished = time.time()
        _publish(run)
        if code == 0 and run.report is not None:
            run.status = 'done'
        else:
            run.status = 'failed'
            if not run.error:
                run.error = 'Detector 未能完成（见任务目录里的 detector.log）'


def start(csv_bytes: bytes, filename: str, mode: str) -> dict[str, Any]:
    """写盘并在后台启动一次 Detector 审核，立即返回任务标识。"""
    if mode not in MODES:
        raise ValueError('检测模式无效')
    if not csv_bytes:
        raise ValueError('空文件')
    # 防御：只接受看起来像 CSV 的内容，避免把错误响应写进文件后让 Detector 卡住。
    if csv_bytes[:2048].count(b'\n') < 1 or len(csv_bytes) < 1024:
        raise ValueError('收到的内容不像 CSV 文件（请先在页面里打开 CSV）')
    detector = detector_dir()
    if detector is None:
        raise ValueError('找不到 Detector 目录（设置 EXPERT_DETECTOR_DIR）')
    python = interpreter()
    if python is None:
        raise ValueError('找不到 Python 解释器（设置 EXPERT_PYTHON）')

    run_id = time.strftime('%Y%m%d-%H%M%S-') + uuid.uuid4().hex[:6]
    directory = runs_root() / run_id
    directory.mkdir(parents=True, exist_ok=True)
    csv_path = directory / _safe_name(filename)
    csv_path.write_bytes(csv_bytes)

    run = Run(run_id, directory, mode, csv_path)
    run.log(f'Detector: {detector}')
    run.log(f'输入: {csv_path.name}（{len(csv_bytes)} 字节）· 模式 {mode}')
    env = {
        **os.environ,
        'PYTHONIOENCODING': 'utf-8',
        'PYTHONDONTWRITEBYTECODE': '1',
        'PYTHONUTF8': '1',
    }
    creation = 0x00000008 if os.name == 'nt' else 0  # CREATE_NO_WINDOW
    log_path = directory / 'detector.log'
    log_file = log_path.open('w', encoding='utf-8')
    try:
        process = subprocess.Popen(
            [python, str(detector / 'run_cli.py'), str(csv_path), '--mode', mode],
            cwd=str(detector), env=env, stdout=log_file, stderr=subprocess.STDOUT,
            creationflags=creation,
        )
        run.process = process
    except OSError as error:
        log_file.close()
        run.status = 'failed'
        run.error = f'无法启动 Detector：{error}'
        run.finished = time.time()
        with _lock:
            _runs[run.id] = run
        return run.snapshot()
    finally:
        # 子进程持有写句柄；父进程的句柄可以立刻关闭。
        log_file.close()

    threading.Thread(target=_pump, args=(run, process, log_path), daemon=True,
                     name=f'expert-{run.id}').start()
    with _lock:
        _runs[run.id] = run
    return run.snapshot()


def get(run_id: str) -> Run:
    with _lock:
        run = _runs.get(run_id)
    if run is not None:
        return run
    # 进程重启后，磁盘上仍有历史任务；只做只读恢复，不假装在跑。
    directory = runs_root() / run_id
    if not directory.is_dir():
        raise KeyError(run_id)
    csv_files = sorted(directory.glob('*.csv'))
    restored = Run(run_id, directory, 'light', csv_files[0] if csv_files else directory / 'recording.csv')
    restored.status = 'done'
    restored.started = directory.stat().st_mtime
    restored.finished = restored.started
    _publish(restored)
    if restored.report is None:
        restored.status = 'failed'
        restored.error = '该任务目录里没有 comparison.html'
    return restored


def report_file(run_id: str, name: str = 'comparison.html') -> tuple[Path, str]:
    run = get(run_id)
    if run.report is None:
        raise KeyError('report')
    folder = run.report.parent
    requested = (folder / os.path.basename(name)).resolve()
    if folder.resolve() not in requested.parents and requested != folder.resolve():
        raise KeyError('report')
    if not requested.is_file():
        raise KeyError('report')
    suffix = requested.suffix.lower()
    kind = {'.html': 'text/html; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
            '.json': 'application/json; charset=utf-8'}.get(suffix, 'application/octet-stream')
    return requested, kind


def events(run_id: str, limit: int = 500) -> list[dict[str, str]]:
    """把 reviewed_events.csv 读成行对象（只含正式事件）。"""
    run = get(run_id)
    if run.report is None:
        return []
    target = run.report.parent / 'reviewed_events.csv'
    if not target.is_file():
        return []
    with target.open('r', encoding='utf-8-sig', newline='') as stream:
        return [dict(row) for _, row in zip(range(limit), csv.DictReader(stream))]


def summary(run_id: str) -> dict[str, Any]:
    run = get(run_id)
    payload = run.snapshot()
    if run.report is not None:
        payload['files'] = sorted(p.name for p in run.report.parent.iterdir() if p.is_file())
    return payload
