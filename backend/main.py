"""
Krikbuzz Live — Python FastAPI backend mirror implementing the exact same REST,
WebSocket replay, auth/role, rate-limit, moderation, and simulator contract as
server.ts.

Run locally:
  uvicorn backend.main:app --reload --port 8000
"""

from contextlib import asynccontextmanager
import asyncio
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import time
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware

from backend.schemas import (
    AskRequest,
    AuthResponse,
    ChatRequest,
    LoginRequest,
    PredictionRequest,
    SignupRequest,
    SimulateRequest,
)

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "krikbuzz.json"
SIGNING_SECRET = os.getenv("SESSION_SECRET") or secrets.token_hex(32)
CHAT_LIMIT_MAX = 5
CHAT_LIMIT_WINDOW_S = 10.0

ABUSE_RE = re.compile(
    r"\b(fuck|fucking|shit|bitch|bastard|asshole|cunt|kill yourself|chutiya|madarchod|behenchod)\b",
    re.IGNORECASE,
)

class MatchHub:
    """In-memory per-match WebSocket fan-out hub (no Redis required)."""

    def __init__(self) -> None:
        self.rooms: Dict[str, set[WebSocket]] = {}

    def register(self, match_id: str, ws: WebSocket) -> None:
        self.rooms.setdefault(match_id, set()).add(ws)

    def unregister(self, match_id: str, ws: WebSocket) -> None:
        room = self.rooms.get(match_id)
        if room:
            room.discard(ws)

    async def publish(self, match_id: str, payload: Dict[str, Any]) -> None:
        room = list(self.rooms.get(match_id, set()))
        if not room:
            return
        encoded = json.dumps(payload)
        dead: List[WebSocket] = []

        async def _send(socket: WebSocket) -> None:
            try:
                await socket.send_text(encoded)
            except Exception:
                dead.append(socket)

        await asyncio.gather(*(_send(ws) for ws in room), return_exceptions=True)
        for ws in dead:
            self.unregister(match_id, ws)


hub = MatchHub()
chat_windows: Dict[str, List[float]] = {}
_sim_task: Optional[asyncio.Task[None]] = None


def _load_db() -> Dict[str, Any]:
    if not DATA_FILE.exists():
        return {
            "users": [],
            "matches": [
                {
                    "id": "demo",
                    "title": "IND vs AUS · 3rd T20I",
                    "status": "live",
                    "totalOvers": 6,
                    "currentInnings": 1,
                    "nextSeq": 1,
                    "matchCycle": 1,
                }
            ],
            "balls": [],
            "predictions": [],
            "chat": [],
            "summaries": [],
        }
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))


def _save_db(db: Dict[str, Any]) -> None:
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = DATA_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(db), encoding="utf-8")
    tmp.replace(DATA_FILE)


def _hash_password(password: str, salt: Optional[str] = None) -> tuple[str, str]:
    salt_hex = salt or secrets.token_hex(16)
    dk = hashlib.scrypt(password.encode(), salt=salt_hex.encode(), n=16384, r=8, p=1, dklen=64)
    return dk.hex(), salt_hex


def _sign_token(user: Dict[str, Any]) -> str:
    payload = {
        "sub": user["id"],
        "email": user["email"],
        "name": user["name"],
        "role": user["role"],
        "exp": int(time.time() * 1000) + 7 * 86400 * 1000,
    }
    encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    sig = base64.urlsafe_b64encode(
        hmac.new(SIGNING_SECRET.encode(), encoded.encode(), hashlib.sha256).digest()
    ).decode().rstrip("=")
    return f"{encoded}.{sig}"


def _verify_token(token: str) -> Dict[str, Any]:
    if "." not in token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token.")
    encoded, sig = token.split(".", 1)
    expected = base64.urlsafe_b64encode(
        hmac.new(SIGNING_SECRET.encode(), encoded.encode(), hashlib.sha256).digest()
    ).decode().rstrip("=")
    if not hmac.compare_digest(sig, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token.")
    padded = encoded + "=" * (-len(encoded) % 4)
    payload = json.loads(base64.urlsafe_b64decode(padded))
    if time.time() * 1000 > payload.get("exp", 0):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token expired.")
    return payload


def get_current_user(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Bearer token required.")
    return _verify_token(authorization.removeprefix("Bearer ").strip())


def require_admin(user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
    if user.get("role") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin role required.")
    return user


def _bucket(runs: int) -> str:
    return "0-5" if runs <= 5 else "6-10" if runs <= 10 else "11+"


def _score(pred: str, actual: str) -> int:
    order = ["0-5", "6-10", "11+"]
    diff = abs(order.index(pred) - order.index(actual))
    return 10 if diff == 0 else 3 if diff == 1 else 0


async def _simulate_ball(match_id: str, outcome: Optional[str] = None) -> Dict[str, Any]:
    db = _load_db()
    match = next((m for m in db["matches"] if m["id"] == match_id), None)
    if not match:
        raise HTTPException(status_code=404, detail="Match not found.")

    runs_map = {"dot": 0, "1": 1, "2": 2, "3": 3, "4": 4, "6": 6, "wide": 1, "noball": 1, "wicket": 0}
    chosen = outcome or secrets.choice(["dot", "1", "1", "2", "4", "6", "wide", "wicket"])
    legal = chosen not in ("wide", "noball")
    total_runs = runs_map.get(chosen, 0)
    seq = int(match.get("nextSeq", 1))
    cycle = int(match.get("matchCycle", 1))
    innings = int(match.get("currentInnings", 1))
    legal_so_far = sum(
        1 for b in db["balls"] if b["matchId"] == match_id and b.get("cycle") == cycle and b["innings"] == innings and b["legal"]
    )
    over = legal_so_far // 6
    ball_in_over = (legal_so_far % 6) + (1 if legal else 0)
    ball = {
        "type": "ball",
        "matchId": match_id,
        "seq": seq,
        "cycle": cycle,
        "innings": innings,
        "over": over,
        "ballInOver": ball_in_over,
        "displayOver": f"{over}.{ball_in_over}",
        "legal": legal,
        "runsBat": 0 if not legal else total_runs,
        "extras": 1 if not legal else 0,
        "extraType": chosen if not legal else "none",
        "totalRuns": total_runs,
        "isWicket": chosen == "wicket",
        "dismissalText": "b Starc" if chosen == "wicket" else None,
        "striker": "Virat Kohli",
        "nonStriker": "Suryakumar Yadav",
        "bowler": "Mitchell Starc",
        "battingTeam": "IND" if innings == 1 else "AUS",
        "bowlingTeam": "AUS" if innings == 1 else "IND",
        "commentary": f"{chosen.upper()} on {over}.{ball_in_over}.",
        "commentaryPending": False,
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    db["balls"].append(ball)
    match["nextSeq"] = seq + 1

    if legal and ball_in_over == 6:
        over_runs = sum(
            b["totalRuns"] for b in db["balls"]
            if b["matchId"] == match_id and b.get("cycle") == cycle and b["innings"] == innings and b["over"] == over
        )
        actual_bucket = _bucket(over_runs)
        for p in db["predictions"]:
            if p["matchId"] == match_id and p.get("cycle") == cycle and p["innings"] == innings and p["over"] == over and not p["scored"]:
                p["scored"] = True
                p["actualRuns"] = over_runs
                p["actualBucket"] = actual_bucket
                p["pointsAwarded"] = _score(p["bucket"], actual_bucket)

    _save_db(db)
    await hub.publish(match_id, ball)
    return ball


async def _demo_loop() -> None:
    interval = max(1.0, float(os.getenv("SIMULATOR_INTERVAL_MS", "2800")) / 1000.0)
    while True:
        await asyncio.sleep(interval)
        try:
            await _simulate_ball("demo")
        except Exception:
            pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _sim_task
    _sim_task = asyncio.create_task(_demo_loop())
    try:
        yield
    finally:
        if _sim_task:
            _sim_task.cancel()


app = FastAPI(title="Krikbuzz Live API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip()],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/auth/signup", response_model=AuthResponse, status_code=201)
def signup(payload: SignupRequest):
    db = _load_db()
    email = payload.email.strip().lower()
    if any(u["email"] == email for u in db["users"]):
        raise HTTPException(status_code=409, detail="Email already exists.")
    pw_hash, salt = _hash_password(payload.password)
    user = {
        "id": f"usr-{secrets.token_hex(6)}",
        "email": email,
        "name": payload.name.strip(),
        "role": "fan",
        "passwordHash": pw_hash,
        "salt": salt,
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    db["users"].append(user)
    _save_db(db)
    public = {k: user[k] for k in ("id", "email", "name", "role", "createdAt")}
    return {"token": _sign_token(user), "user": public}


@app.post("/api/auth/login", response_model=AuthResponse)
def login(payload: LoginRequest):
    db = _load_db()
    email = payload.email.strip().lower()
    user = next((u for u in db["users"] if u["email"] == email), None)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    derived, _ = _hash_password(payload.password, user["salt"])
    if not hmac.compare_digest(derived, user["passwordHash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    public = {k: user[k] for k in ("id", "email", "name", "role", "createdAt")}
    return {"token": _sign_token(user), "user": public}


@app.get("/api/matches")
def list_matches():
    db = _load_db()
    return {"matches": db["matches"]}


@app.get("/api/matches/{match_id}/balls")
def get_balls(match_id: str, since: int = Query(default=0, ge=0)):
    db = _load_db()
    balls = sorted(
        [b for b in db["balls"] if b["matchId"] == match_id and b["seq"] > since],
        key=lambda x: x["seq"],
    )
    return {"balls": balls}


@app.websocket("/ws")
async def match_ws(ws: WebSocket, matchId: str = "demo", since: int = 0):
    await ws.accept()
    db = _load_db()
    hub.register(matchId, ws)
    try:
        replay = sorted(
            [b for b in db["balls"] if b["matchId"] == matchId and b["seq"] > since],
            key=lambda x: x["seq"],
        )
        for ball in replay:
            await ws.send_text(json.dumps({**ball, "type": "ball", "replayed": True}))
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        hub.unregister(matchId, ws)


@app.post("/api/matches/{match_id}/predictions", status_code=201)
def create_prediction(match_id: str, payload: PredictionRequest, user: Dict[str, Any] = Depends(get_current_user)):
    db = _load_db()
    match = next((m for m in db["matches"] if m["id"] == match_id), None)
    if not match:
        raise HTTPException(status_code=404, detail="Match not found.")
    cycle = match.get("matchCycle", 1)
    if any(
        b["matchId"] == match_id and b.get("cycle") == cycle and b["innings"] == payload.innings and b["over"] == payload.over
        for b in db["balls"]
    ):
        raise HTTPException(status_code=409, detail="Over already started; predictions locked.")
    if any(
        p["matchId"] == match_id and p.get("cycle") == cycle and p["userId"] == user["sub"] and p["innings"] == payload.innings and p["over"] == payload.over
        for p in db["predictions"]
    ):
        raise HTTPException(status_code=409, detail="Duplicate prediction for this over.")
    record = {
        "id": f"prd-{secrets.token_hex(5)}",
        "matchId": match_id,
        "cycle": cycle,
        "userId": user["sub"],
        "userName": user["name"],
        "innings": payload.innings,
        "over": payload.over,
        "bucket": payload.bucket,
        "scored": False,
        "actualRuns": None,
        "actualBucket": None,
        "pointsAwarded": 0,
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    db["predictions"].append(record)
    _save_db(db)
    return {"prediction": record}


@app.get("/api/matches/{match_id}/leaderboard")
def leaderboard(match_id: str):
    db = _load_db()
    totals: Dict[str, Dict[str, Any]] = {}
    for p in db["predictions"]:
        if p["matchId"] != match_id:
            continue
        entry = totals.setdefault(
            p["userId"],
            {"userId": p["userId"], "userName": p["userName"], "points": 0, "predictions": 0, "exactHits": 0, "adjacentHits": 0},
        )
        entry["predictions"] += 1
        if p["scored"]:
            entry["points"] += p["pointsAwarded"]
            if p["pointsAwarded"] == 10:
                entry["exactHits"] += 1
            elif p["pointsAwarded"] == 3:
                entry["adjacentHits"] += 1
    ranked = sorted(totals.values(), key=lambda x: (-x["points"], -x["exactHits"], x["userName"]))
    return {"leaderboard": [{**e, "rank": idx + 1} for idx, e in enumerate(ranked)]}


@app.post("/api/matches/{match_id}/chat", status_code=201)
async def post_chat(match_id: str, payload: ChatRequest, user: Dict[str, Any] = Depends(get_current_user)):
    now = time.monotonic()
    recent = [ts for ts in chat_windows.get(user["sub"], []) if ts > now - CHAT_LIMIT_WINDOW_S]
    if len(recent) >= CHAT_LIMIT_MAX:
        raise HTTPException(status_code=429, detail="Rate limit reached (5 messages per 10 seconds).")
    recent.append(now)
    chat_windows[user["sub"]] = recent

    if ABUSE_RE.search(payload.text):
        raise HTTPException(status_code=422, detail="Message blocked for abusive or offensive language.")

    db = _load_db()
    msg = {
        "id": f"chat-{secrets.token_hex(5)}",
        "matchId": match_id,
        "userId": user["sub"],
        "userName": user["name"],
        "role": user["role"],
        "text": payload.text.strip(),
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    db["chat"].append(msg)
    _save_db(db)
    await hub.publish(match_id, {"type": "chat", "message": msg})
    return {"message": msg}


@app.post("/api/matches/{match_id}/ask")
def ask_match(match_id: str, payload: AskRequest):
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=502, detail="GEMINI_API_KEY is not configured.")
    db = _load_db()
    balls = [b for b in db["balls"] if b["matchId"] == match_id]
    from google import genai  # type: ignore

    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=(
            "Answer strictly using these recorded deliveries JSON. "
            "If the data cannot answer, reply: 'I cannot answer that from the stored match data.'\n"
            f"Balls: {json.dumps(balls[-120:])}\nQuestion: {payload.question}"
        ),
    )
    return {"answer": response.text or "I cannot answer that from the stored match data."}


@app.post("/api/matches/{match_id}/simulate", status_code=201)
async def simulate_route(
    match_id: str,
    payload: SimulateRequest = SimulateRequest(),
    _admin: Dict[str, Any] = Depends(require_admin),
):
    ball = await _simulate_ball(match_id, payload.outcome)
    return {"ball": ball}
