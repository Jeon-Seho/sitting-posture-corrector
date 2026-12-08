"""기존 PoseGood REST 및 WebSocket API와 통신한다."""

import json
import re
from time import monotonic
from urllib.parse import urlsplit

import httpx
from websockets.asyncio.client import connect


class ServerError(Exception):
    pass


class Server:
    def __init__(self, http: httpx.AsyncClient, email: str, password: str, origin=None):
        # 측정 사이에도 HTTP 클라이언트를 공유해 갱신할 때마다 바뀌는 쿠키를 유지한다.
        self.http = http
        self.credentials = {"email": email, "password": password}
        self.origin = origin
        self.access_token = None
        self.user_id = None
        self.expires_at = 0.0

    async def create_session(self, session_id, baseline):
        rules = (await self._authorized("GET", "workspace"))["rules"]
        policy = {
            "hold_ms": round(rules["holdSeconds"] * 1000),
            "recovery_ms": round(rules["recoverSeconds"] * 1000),
            "reminder_ms": round(rules["realertSeconds"] * 1000),
            "threshold": rules["threshold"],
        }
        await self._authorized("PUT", f"sessions/{session_id}", json={"policy": policy, "baseline": baseline})
        return self.access_token

    async def _authorized(self, method, path, **kwargs):
        for attempt in range(2):
            token = await self._token()
            headers = {"Authorization": f"Bearer {token}", "X-PoseGood-User-Id": self.user_id}
            response = await self.http.request(method, path, headers=headers, **kwargs)
            if response.status_code != 401 or attempt == 1:
                return self._data(response, path)
            self.expires_at = 0.0

    async def _token(self):
        if self.access_token is not None and monotonic() < self.expires_at:
            return self.access_token
        if self.access_token is not None:
            response = await self.http.post("auth/refresh")
            if response.status_code != 401:
                return self._save_token(self._data(response, "auth/refresh"))
        response = await self.http.post("auth/login", json=self.credentials)
        return self._save_token(self._data(response, "auth/login"))

    def _save_token(self, data):
        user_id = data.get("user_id")
        if not isinstance(user_id, str) or not re.fullmatch(r"[0-9]+", user_id):
            raise ServerError("인증 응답에 유효한 user_id가 없습니다")
        self.access_token = data["access_token"]
        self.user_id = user_id
        self.expires_at = monotonic() + max(0, data["expires_in"] - 15)
        return self.access_token

    @staticmethod
    def _data(response, path):
        if not response.is_success:
            detail = f"요청 경로={path} HTTP {response.status_code}"
            try:
                body = response.json()
            except ValueError:
                body = None
            code = body.get("code") if isinstance(body, dict) else None
            if isinstance(code, str) and re.fullmatch(r"[A-Z][A-Z0-9_]{0,63}", code):
                detail += f" {code}"
            raise ServerError(detail)
        return response.json() if response.content else None

    def realtime(self):
        base = urlsplit(str(self.http.base_url))
        scheme = "wss" if base.scheme == "https" else "ws"
        url = base._replace(scheme=scheme, path=base.path.rstrip("/") + "/realtime").geturl()
        return connect(url, origin=self.origin, user_agent_header=self.http.headers.get("User-Agent"),
                       open_timeout=5, close_timeout=2)


async def send(socket, message):
    await socket.send(json.dumps(message, allow_nan=False, separators=(",", ":")))


async def receive(socket):
    message = json.loads(await socket.recv())
    if not isinstance(message, dict):
        raise ServerError("실시간 응답은 객체 형식이어야 합니다")
    return message
