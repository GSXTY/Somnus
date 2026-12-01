"""专家检测的 HTTP 路由（挂到 /api/expert）。

只做调度与产物读取，检测本身在外部 Detector 进程里完成。
"""
from __future__ import annotations

from urllib.parse import unquote

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, JSONResponse

from . import runs

TAG = ['专家检测']


def create_router() -> APIRouter:
    router = APIRouter(prefix='/api/expert', tags=TAG)

    @router.post('/runs')
    async def start_run(request: Request):
        """接收 CSV 原始字节并启动一次检测，立即返回任务标识。"""
        raw = await request.body()
        if not raw:
            return JSONResponse({'error': '请求体为空：请把 CSV 原始字节放在 body 里。'}, status_code=400)
        filename = unquote(request.headers.get('x-filename', 'recording.csv'))
        mode = (request.headers.get('x-mode') or 'light').strip().lower()
        try:
            return runs.start(raw, filename, mode)
        except ValueError as exc:
            return JSONResponse({'error': str(exc)}, status_code=400)

    @router.get('/runs')
    async def list_all(limit: int = 20):
        return {'runs': runs.list_runs(limit)}

    @router.get('/runs/{run_id}')
    async def status(run_id: str):
        try:
            return runs.summary(run_id)
        except KeyError:
            return JSONResponse({'error': '任务不存在'}, status_code=404)

    @router.get('/runs/{run_id}/events')
    async def event_rows(run_id: str):
        try:
            return {'events': runs.events(run_id)}
        except KeyError:
            return JSONResponse({'error': '任务不存在'}, status_code=404)

    @router.get('/runs/{run_id}/report')
    async def report(run_id: str, name: str = 'comparison.html'):
        try:
            path, media = runs.report_file(run_id, name)
        except KeyError:
            return JSONResponse({'error': '报告不存在'}, status_code=404)
        return FileResponse(path, media_type=media)

    @router.post('/runs/{run_id}/cancel')
    async def cancel(run_id: str):
        try:
            return runs.request_cancel(run_id)
        except KeyError:
            return JSONResponse({'error': '任务不存在'}, status_code=404)

    return router
