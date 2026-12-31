from app.main import app
from starlette.staticfiles import StaticFiles
from starlette.requests import HTTPConnection
from starlette.responses import RedirectResponse,PlainTextResponse
import secrets,uvicorn
key=secrets.token_urlsafe(24)
print(key,flush=True)
app.mount("/", StaticFiles(directory="../frontend/dist",html=True))
async def share(scope,receive,send):
    if scope["type"] in ("http","websocket"):
        req=HTTPConnection(scope)
        if scope["type"]=="http" and scope["path"]=="/open/"+key:
            r=RedirectResponse("/",303)
            r.set_cookie("access",key,httponly=True,secure=True,samesite="lax")
            r.headers["Referrer-Policy"]="no-referrer"
            return await r(scope,receive,send)
        if req.cookies.get("access")!=key or req.headers.get("origin","https://"+req.headers["host"])!="https://"+req.headers["host"]:
            if scope["type"]=="websocket":
                return await send({"type":"websocket.close"})
            return await PlainTextResponse("Private dashboard",403)(scope,receive,send)
    await app(scope,receive,send)
uvicorn.run(share,host="127.0.0.1",port=8741,access_log=False)
