"""Public app shell with private, same-origin API and WebSocket sessions."""
from pathlib import Path
import secrets
import os
import uvicorn
from starlette.requests import HTTPConnection, Request
from starlette.responses import HTMLResponse, PlainTextResponse, RedirectResponse
from starlette.staticfiles import StaticFiles
from app.main import app

dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
assets = StaticFiles(directory=dist)
cloud = bool(os.getenv("RENDER"))
code = os.environ["AQUASENSE_ACCESS_CODE"] if cloud else secrets.token_hex(6)
if cloud and len(code) < 16:
    raise RuntimeError("Set a longer AQUASENSE_ACCESS_CODE")
session = secrets.token_urlsafe(32)
if not cloud:
    Path("data").mkdir(exist_ok=True)
    Path("data/mobile-code.local").write_text(code, encoding="ascii")
banner = """
<form action="/unlock" method="post" style="background:#082037;color:white;padding:10px;display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:center;font:14px system-ui">
<span>Guest mode &middot; Connect nearby via Bluetooth or unlock your saved tank</span>
<input type="password" name="code" placeholder="Private access code" aria-label="Private access code" maxlength="128" required style="padding:6px;border-radius:6px;color:#102438;width:155px">
<button style="background:#087a9b;padding:6px 12px;border-radius:6px">Unlock</button>
</form>"""

async def public(scope, receive, send):
    if scope["type"] == "lifespan":
        return await app(scope, receive, send)
    conn = HTTPConnection(scope)
    path = scope["path"]
    origin = conn.headers.get("origin")
    same = origin == "https://" + conn.headers.get("host", "")
    signed = secrets.compare_digest(conn.cookies.get("__Host-aqua", "").encode(), session.encode())
    if scope["type"] == "websocket":
        if signed and same and path == "/ws/live":
            return await app(scope, receive, send)
        return await send({"type": "websocket.close"})
    method = scope["method"]
    if method in ("GET", "HEAD") and path in ("/", "/index.html"):
        html = (dist / "index.html").read_text(encoding="utf8")
        if not signed:
            html = html.replace('<div id="root">', banner + '<div id="root">')
        response = HTMLResponse(html, headers={"Cache-Control":"private, no-store", "X-Frame-Options":"DENY"})
    elif method in ("GET", "HEAD") and (path.startswith("/assets/") or path in ("/icon.svg","/sw.js","/manifest.webmanifest")):
        return await assets(scope, receive, send)
    elif path == "/unlock" and method == "POST" and same:
        from urllib.parse import parse_qs
        body = bytearray()
        async for chunk in Request(scope, receive).stream():
            body.extend(chunk)
            if len(body) > 512:
                return await PlainTextResponse("Too large",413)(scope,receive,send)
        value = parse_qs(body.decode("ascii","ignore")).get("code",[""])[0]
        if secrets.compare_digest(value.strip().encode(), code.encode()):
            response = RedirectResponse("/", 303)
            response.set_cookie("__Host-aqua", session, secure=True, httponly=True, samesite="lax", max_age=2592000)
        else:
            response = HTMLResponse('Invalid code. <a href="/">Try again</a>',403)
    elif cloud and method == "POST" and path == "/api/readings":
        return await app(scope, receive, send)
    elif path.startswith("/api/") and signed and (same or (origin is None and method == "GET")):
        return await app(scope, receive, send)
    else:
        response = PlainTextResponse("Private data",403)
    await response(scope, receive, send)

if __name__ == "__main__":
    uvicorn.run(public,host="127.0.0.1",port=8742,access_log=False)

