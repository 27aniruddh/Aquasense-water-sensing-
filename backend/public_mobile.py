"""Serve the frontend and the public AquaSense API."""
from pathlib import Path

import uvicorn
from starlette.responses import HTMLResponse
from starlette.staticfiles import StaticFiles

from app.main import app

dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
assets = StaticFiles(directory=dist)


async def public(scope, receive, send):
    if scope["type"] == "lifespan":
        return await app(scope, receive, send)

    path = scope["path"]
    if (
        scope["type"] == "http"
        and scope["method"] in ("GET", "HEAD")
        and path in ("/", "/index.html")
    ):
        response = HTMLResponse(
            (dist / "index.html").read_text(encoding="utf8"),
            headers={"Cache-Control": "private, no-store", "X-Frame-Options": "DENY"},
        )
    elif (
        scope["type"] == "http"
        and scope["method"] in ("GET", "HEAD")
        and (
            path.startswith("/assets/")
            or path in ("/icon.svg", "/sw.js", "/manifest.webmanifest")
        )
    ):
        return await assets(scope, receive, send)
    else:
        return await app(scope, receive, send)

    await response(scope, receive, send)


if __name__ == "__main__":
    uvicorn.run(public, host="127.0.0.1", port=8742, access_log=False)
