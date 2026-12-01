"""专家检测（Detector V31 侧车）模块。

边界：
  - 本模块**不依赖** event_detection：不读它的算法、不写它的 event_store。
  - 检测由外部 Detector 程序执行（子进程），本模块只负责调度、状态与产物读取。
  - 每次运行在 ``<data>/expert-runs/<run_id>/`` 下独立工作，CSV 与审核目录都在里面。

对外接口（由 ``create_router()`` 挂到 ``/api/expert``）：
  POST /runs                      起一次检测
  GET  /runs/{run_id}             状态 + 日志尾
  GET  /runs/{run_id}/events      reviewed_events.csv
  GET  /runs/{run_id}/report      comparison.html 及其同名产物
  POST /runs/{run_id}/cancel      取消
  GET  /runs                      历史任务列表
"""
from .runs import (
    MODES,
    detector_dir,
    events,
    get,
    interpreter,
    list_runs,
    report_file,
    request_cancel,
    runs_root,
    start,
    summary,
)
from .asgi import create_router

__all__ = [
    'MODES', 'create_router', 'detector_dir', 'events', 'get', 'interpreter',
    'list_runs', 'report_file', 'request_cancel', 'runs_root', 'start', 'summary',
]
