#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""圣托里尼 · 在线双人房间服务。

一个进程内的权威房间服务器：负责静态页面、WebSocket 房间、合法走法校验、
断线重连（令牌）与双方确认的再战。只依赖 Tornado 与 Python 标准库。

启动：
    python server.py
环境变量：
    PORT  监听端口，默认 8765
    HOST  监听地址，默认 0.0.0.0
"""

from __future__ import annotations

import json
import logging
import os
import secrets
import time
from pathlib import Path
from urllib.parse import urlparse

import tornado.httpserver
import tornado.ioloop
import tornado.web
import tornado.websocket

BASE_DIR = Path(__file__).resolve().parent
INDEX_FILE = BASE_DIR / "index.html"

SIZE = 5
ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
ROOM_LENGTH = 6
ROOM_IDLE_SECONDS = 30 * 60
MAX_MESSAGE_BYTES = 8192
MAX_ROOMS = 5000

CIRCLED = ["①", "②"]
PLAYERS = ["红方", "蓝方"]
DIRS8 = [
    (-1, -1), (-1, 0), (-1, 1),
    (0, -1),            (0, 1),
    (1, -1),   (1, 0),  (1, 1),
]
DIRS4 = [(-1, 0), (1, 0), (0, -1), (0, 1)]

logger = logging.getLogger("santorini")


class ActionError(Exception):
    """可以直接展示给玩家的操作错误。"""


# ────────────────────────────────────────────────────────────
# 游戏规则（与前端离线版完全一致）
# ────────────────────────────────────────────────────────────
def initial_state() -> dict:
    return {
        "board": [[0] * SIZE for _ in range(SIZE)],
        # 一基坐标为：红方 (2,2)、(4,4)；蓝方 (2,4)、(4,2)。
        "pieces": [
            {"id": "r1", "player": 0, "r": 1, "c": 1},
            {"id": "r2", "player": 0, "r": 3, "c": 3},
            {"id": "b1", "player": 1, "r": 1, "c": 3},
            {"id": "b2", "player": 1, "r": 3, "c": 1},
        ],
        "turn": 0,
        "phase": "select",
        "selectedId": None,
        "winner": None,
        "winReason": None,
        "moveCount": 0,
        "lastFrom": None,
        "log": [{
            "tone": "system",
            "badge": "始",
            "text": "红方先行。选择一枚己方棋子开始行动。",
        }],
    }


def public_game(game: dict) -> dict:
    """返回给浏览器的状态，去掉仅服务端使用的字段。"""
    return {
        "board": game["board"],
        "pieces": game["pieces"],
        "turn": game["turn"],
        "phase": game["phase"],
        "selectedId": game["selectedId"],
        "winner": game["winner"],
        "winReason": game["winReason"],
        "moveCount": game["moveCount"],
        "log": game["log"],
    }


def in_bounds(r: int, c: int) -> bool:
    return 0 <= r < SIZE and 0 <= c < SIZE


def coord_label(r: int, c: int) -> str:
    return f"{chr(65 + c)}{r + 1}"


def piece_index(game: dict, piece: dict) -> int:
    same_side = [p for p in game["pieces"] if p["player"] == piece["player"]]
    return same_side.index(piece)


def piece_short(game: dict, piece: dict) -> str:
    return f"{PLAYERS[piece['player']][0]}{CIRCLED[piece_index(game, piece)]}"


def build_options_for(r: int, c: int, pieces: list[dict], board: list[list[int]]) -> list[dict]:
    occupied = {(p["r"], p["c"]) for p in pieces}
    options = []
    for dr, dc in DIRS4:
        nr, nc = r + dr, c + dc
        if not in_bounds(nr, nc):
            continue
        if (nr, nc) in occupied:
            continue
        level = board[nr][nc]
        if level >= 4:
            continue
        options.append({"r": nr, "c": nc, "level": level, "cap": level == 3})
    return options


def legal_moves_for(piece: dict, board: list[list[int]], pieces: list[dict]) -> list[dict]:
    from_level = board[piece["r"]][piece["c"]]
    if from_level >= 3:
        return []

    moves = []
    occupied = {(p["r"], p["c"]) for p in pieces}
    for dr, dc in DIRS8:
        nr, nc = piece["r"] + dr, piece["c"] + dc
        if not in_bounds(nr, nc) or (nr, nc) in occupied:
            continue

        target_level = board[nr][nc]
        if target_level >= 4:                      # 封顶格不可进入
            continue
        if target_level - from_level > 1:          # 最多上升一层
            continue

        if target_level == 3:                      # 登上第三层，立即获胜
            moves.append({"r": nr, "c": nc, "win": True})
            continue

        # 落点必须还能建造；移动后没有合法建造格的落点不可走。
        moved_pieces = [
            ({**p, "r": nr, "c": nc} if p["id"] == piece["id"] else p)
            for p in pieces
        ]
        if build_options_for(nr, nc, moved_pieces, board):
            moves.append({"r": nr, "c": nc, "win": False})
    return moves


def has_any_legal_move(player: int, board: list[list[int]], pieces: list[dict]) -> bool:
    return any(
        p["player"] == player and bool(legal_moves_for(p, board, pieces))
        for p in pieces
    )


def apply_move(game: dict, seat: int, piece_id: str, r: int, c: int) -> None:
    if game["phase"] == "over":
        raise ActionError("对局已经结束。")
    if game["turn"] != seat:
        raise ActionError("还没轮到你行动。")
    if game["phase"] != "select":
        raise ActionError("现在需要先完成建造。")
    if type(r) is not int or type(c) is not int or not in_bounds(r, c):
        raise ActionError("落点位置不合法。")

    piece = next((p for p in game["pieces"] if p["id"] == piece_id), None)
    if piece is None or piece["player"] != seat:
        raise ActionError("不可操作这枚棋子。")

    moves = legal_moves_for(piece, game["board"], game["pieces"])
    target = next((m for m in moves if m["r"] == r and m["c"] == c), None)
    if target is None:
        raise ActionError("这一步走不了：只能走到相邻空格，最多上升一层，并且移动后必须可以建造。")

    origin = (piece["r"], piece["c"])
    piece["r"], piece["c"] = r, c

    if target["win"]:
        game["phase"] = "over"
        game["winner"] = seat
        game["winReason"] = "summit"
        game["selectedId"] = None
        game["lastFrom"] = None
        game["moveCount"] += 1
        game["log"].append({
            "tone": "red" if seat == 0 else "blue",
            "badge": PLAYERS[seat][0],
            "text": f"{piece_short(game, piece)} {coord_label(*origin)}→{coord_label(r, c)}，登上第三层，赢得对局！",
        })
        return

    game["phase"] = "build"
    game["selectedId"] = piece["id"]
    game["lastFrom"] = [origin[0], origin[1]]


def apply_build(game: dict, seat: int, r: int, c: int) -> None:
    if game["phase"] == "over":
        raise ActionError("对局已经结束。")
    if game["turn"] != seat:
        raise ActionError("还没轮到你行动。")
    if game["phase"] != "build":
        raise ActionError("请先选择并移动一枚棋子。")
    if type(r) is not int or type(c) is not int or not in_bounds(r, c):
        raise ActionError("建造位置不合法。")

    piece = next((p for p in game["pieces"] if p["id"] == game["selectedId"]), None)
    if piece is None or piece["player"] != seat:
        raise ActionError("当前没有可以建造的棋子。")

    options = build_options_for(piece["r"], piece["c"], game["pieces"], game["board"])
    option = next((o for o in options if o["r"] == r and o["c"] == c), None)
    if option is None:
        raise ActionError("这一格不可建造：只能选择棋子上下左右相邻的空格。")

    previous_level = game["board"][r][c]
    new_level = previous_level + 1
    game["board"][r][c] = new_level

    last_from = game.get("lastFrom")
    if last_from:
        from_coord = coord_label(last_from[0], last_from[1])
    else:
        from_coord = coord_label(piece["r"], piece["c"])
    to_coord = coord_label(piece["r"], piece["c"])
    action_text = "封顶" if new_level == 4 else f"建至 {new_level} 层"

    game["log"].append({
        "tone": "red" if seat == 0 else "blue",
        "badge": PLAYERS[seat][0],
        "text": f"{piece_short(game, piece)} {from_coord}→{to_coord}，在 {coord_label(r, c)} {action_text}。",
    })

    game["moveCount"] += 1
    game["phase"] = "select"
    game["selectedId"] = None
    game["lastFrom"] = None

    next_player = 1 - seat
    if not has_any_legal_move(next_player, game["board"], game["pieces"]):
        game["phase"] = "over"
        game["winner"] = seat
        game["winReason"] = "trapped"
        game["log"].append({
            "tone": "system",
            "badge": "终",
            "text": f"{PLAYERS[next_player]}两枚棋子都无路可走，{PLAYERS[seat]}获胜。",
        })
    else:
        game["turn"] = next_player


# ────────────────────────────────────────────────────────────
# 房间与 WebSocket
# ────────────────────────────────────────────────────────────
class Room:
    def __init__(self, code: str) -> None:
        self.code = code
        self.game = initial_state()
        self.rematch = [False, False]
        # 每个座位保存 token（用于断线重连）和当前 WebSocket 处理器。
        self.seats: list[dict | None] = [None, None]
        self.last_active = time.time()

    def presence(self) -> list[bool]:
        return [
            seat is not None and seat["ws"] is not None
            for seat in self.seats
        ]

    def seat_for_token(self, token: str) -> int | None:
        if not isinstance(token, str) or not token:
            return None
        for index, seat in enumerate(self.seats):
            if seat is None:
                continue
            if secrets.compare_digest(seat["token"], token):
                return index
        return None

    def seat_count(self) -> int:
        return sum(seat is not None for seat in self.seats)


ROOMS: dict[str, Room] = {}


def make_token() -> str:
    return secrets.token_urlsafe(24)


def normalize_code(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = "".join(ch for ch in value.strip().upper() if ch.isalnum())
    if len(cleaned) != ROOM_LENGTH:
        return None
    if any(ch not in ROOM_ALPHABET for ch in cleaned):
        return None
    return cleaned


def generate_room_code() -> str:
    for _ in range(200):
        code = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(ROOM_LENGTH))
        if code not in ROOMS:
            return code
    raise RuntimeError("生成唯一房间号失败，请稍后重试。")


def cleanup_rooms(now: float | None = None) -> None:
    """清理双方都离线超过 30 分钟的房间。"""
    now = time.time() if now is None else now
    for code, room in list(ROOMS.items()):
        if not any(room.presence()) and now - room.last_active > ROOM_IDLE_SECONDS:
            ROOMS.pop(code, None)


def safe_send(ws: "GameSocket | None", payload: dict) -> bool:
    if ws is None:
        return False
    try:
        ws.write_message(payload)
        return True
    except (tornado.websocket.WebSocketClosedError, RuntimeError):
        return False


def presence_payload(room: Room) -> dict:
    return {
        "room": room.code,
        "state": public_game(room.game),
        "seats": room.presence(),
        "rematch": list(room.rematch),
        "seatCount": room.seat_count(),
    }


def joined_payload(room: Room, seat: int) -> dict:
    return {
        "type": "room_joined",
        "room": room.code,
        "seat": seat,
        "token": room.seats[seat]["token"],
        **presence_payload(room),
    }


def broadcast_sync(room: Room) -> None:
    payload = {"type": "sync", **presence_payload(room)}
    for seat in room.seats:
        if seat is not None and seat["ws"] is not None:
            safe_send(seat["ws"], payload)


class GameSocket(tornado.websocket.WebSocketHandler):
    def initialize(self) -> None:
        self.room_code: str | None = None
        self.seat: int | None = None
        self.token: str | None = None

    def open(self, *args, **kwargs) -> None:
        self.room_code = None
        self.seat = None
        self.token = None

    def check_origin(self, origin: str) -> bool:
        # 没有 Origin 的非浏览器客户端（如自动化测试）直接允许。
        # 浏览器只允许与 Host 同源，避免其他站点替访客发起房间操作。
        if not origin:
            return True
        parsed = urlparse(origin)
        return parsed.netloc.lower() == self.request.host.lower()

    def send_payload(self, payload: dict) -> None:
        safe_send(self, payload)

    def send_error(self, message: str) -> None:
        self.send_payload({"type": "error", "message": message})

    def send_resume_failed(self, message: str) -> None:
        self.send_payload({"type": "resume_failed", "message": message})

    # ── 接收消息 ────────────────────────────────────────────
    def on_message(self, raw: str) -> None:
        if len(raw.encode("utf-8", "ignore")) > MAX_MESSAGE_BYTES:
            self.send_error("消息过长。")
            return
        try:
            data = json.loads(raw)
        except (ValueError, TypeError):
            self.send_error("消息格式不正确。")
            return
        if not isinstance(data, dict):
            self.send_error("消息格式不正确。")
            return

        message_type = data.get("type")
        try:
            if message_type == "ping":
                self.send_payload({"type": "pong"})
            elif message_type == "create":
                self.handle_create()
            elif message_type == "join":
                self.handle_join(data)
            elif message_type == "resume":
                self.handle_resume(data)
            elif message_type == "move":
                self.handle_move(data)
            elif message_type == "build":
                self.handle_build(data)
            elif message_type == "rematch":
                self.handle_rematch()
            elif message_type == "leave":
                self.handle_leave()
            else:
                self.send_error("未知指令。")
        except ActionError as exc:
            self.send_error(str(exc))
        except Exception:  # noqa: BLE001 - 网络服务的最外层兜底
            logger.exception("处理 WebSocket 消息时出错")
            self.send_error("服务器处理请求时出错，请重试。")

    # ── 房间操作 ────────────────────────────────────────────
    def handle_create(self) -> None:
        if self.room_code is not None:
            raise ActionError("当前连接已经在房间中。")
        cleanup_rooms()
        if len(ROOMS) >= MAX_ROOMS:
            raise ActionError("当前房间数量已达上限，请稍后再试。")

        code = generate_room_code()
        room = Room(code)
        token = make_token()
        room.seats[0] = {"token": token, "ws": self}
        ROOMS[code] = room

        self.room_code = code
        self.seat = 0
        self.token = token
        self.send_payload(joined_payload(room, 0))

    def handle_join(self, data: dict) -> None:
        if self.room_code is not None:
            raise ActionError("当前连接已经在房间中。")
        code = normalize_code(data.get("code"))
        if code is None:
            raise ActionError("房间号应为 6 位字母数字，请检查后重试。")

        room = ROOMS.get(code)
        if room is None:
            raise ActionError("房间不存在，请检查房间号。")

        # 加入时如果携带了有效令牌，直接按重连处理。
        token = data.get("token")
        existing_seat = room.seat_for_token(token) if isinstance(token, str) else None
        if existing_seat is not None:
            self.attach(room, existing_seat, token)
            return

        if room.seats[1] is not None:
            raise ActionError("房间已满，只支持两位玩家。")

        new_token = make_token()
        room.seats[1] = {"token": new_token, "ws": self}
        room.last_active = time.time()
        self.room_code = code
        self.seat = 1
        self.token = new_token

        self.send_payload(joined_payload(room, 1))
        broadcast_sync(room)

    def handle_resume(self, data: dict) -> None:
        if self.room_code is not None:
            raise ActionError("当前连接已经在房间中。")
        code = normalize_code(data.get("room"))
        token = data.get("token")
        room = ROOMS.get(code) if code else None
        if room is None or not isinstance(token, str) or not token:
            self.send_resume_failed("房间不存在或已过期，请重新创建或加入。")
            return
        seat = room.seat_for_token(token)
        if seat is None:
            self.send_resume_failed("身份校验失败，请重新加入房间。")
            return
        self.attach(room, seat, token)

    def attach(self, room: Room, seat: int, token: str) -> None:
        seat_obj = room.seats[seat]
        if seat_obj is None:
            self.send_resume_failed("房间座位已失效，请重新加入。")
            return

        old_ws = seat_obj["ws"]
        if old_ws is not None and old_ws is not self:
            # 同一位玩家在另一个窗口打开了同一房间：让旧窗口退出，避免两边
            # 争抢同一条连接；旧窗口收到 replaced 后不会再自动重连。
            old_ws.room_code = None
            old_ws.seat = None
            old_ws.token = None
            safe_send(old_ws, {
                "type": "replaced",
                "message": "本房间已在另一个窗口打开，当前窗口已退出联机。",
            })
            try:
                old_ws.close(code=4001, reason="Replaced by a newer connection")
            except Exception:  # noqa: BLE001
                pass

        seat_obj["ws"] = self
        self.room_code = room.code
        self.seat = seat
        self.token = token
        room.last_active = time.time()

        self.send_payload(joined_payload(room, seat))
        broadcast_sync(room)

    def current_room(self) -> Room:
        if self.room_code is None or self.seat is None:
            raise ActionError("请先创建或加入房间。")
        room = ROOMS.get(self.room_code)
        if room is None:
            raise ActionError("房间已关闭。")
        seat_obj = room.seats[self.seat]
        if seat_obj is None or seat_obj["ws"] is not self:
            raise ActionError("房间连接已失效，请重新进入。")
        return room

    def require_both_online(self, room: Room) -> None:
        if not all(room.presence()):
            raise ActionError("等待对手加入或重新连接后再行动。")

    def handle_move(self, data: dict) -> None:
        room = self.current_room()
        self.require_both_online(room)
        piece_id = data.get("pieceId")
        to = data.get("to")
        if not isinstance(piece_id, str) or not isinstance(to, dict):
            raise ActionError("移动指令格式不正确。")
        r, c = to.get("r"), to.get("c")
        apply_move(room.game, self.seat, piece_id, r, c)
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_build(self, data: dict) -> None:
        room = self.current_room()
        self.require_both_online(room)
        r, c = data.get("r"), data.get("c")
        apply_build(room.game, self.seat, r, c)
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_rematch(self) -> None:
        room = self.current_room()
        if room.game["phase"] != "over":
            raise ActionError("对局结束后才能申请再来一局。")
        room.rematch[self.seat] = True
        if all(room.rematch):
            room.game = initial_state()
            room.rematch = [False, False]
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_leave(self) -> None:
        code = self.room_code
        room = ROOMS.pop(code, None) if code else None

        if room is not None:
            for index, seat in enumerate(room.seats):
                if seat is None or seat["ws"] is None or seat["ws"] is self:
                    continue
                safe_send(seat["ws"], {
                    "type": "room_closed",
                    "message": "对方已退出房间，房间已关闭。",
                })

        self.room_code = None
        self.seat = None
        self.token = None
        self.send_payload({"type": "left"})

    def on_close(self) -> None:
        code = self.room_code
        seat_index = self.seat
        # 先清空自身绑定，保证旧连接被替换时不会影响新连接。
        self.room_code = None
        self.seat = None
        self.token = None

        if code is None or seat_index is None:
            return
        room = ROOMS.get(code)
        if room is None:
            return
        seat = room.seats[seat_index]
        if seat is not None and seat["ws"] is self:
            seat["ws"] = None
            room.last_active = time.time()
            broadcast_sync(room)


# ────────────────────────────────────────────────────────────
# HTTP 处理器
# ────────────────────────────────────────────────────────────
class IndexHandler(tornado.web.RequestHandler):
    def get(self) -> None:
        try:
            html = INDEX_FILE.read_text(encoding="utf-8")
        except OSError:
            raise tornado.web.HTTPError(500, reason="index.html is missing")
        self.set_header("Content-Type", "text/html; charset=utf-8")
        self.set_header("Cache-Control", "no-store, max-age=0")
        self.set_header("X-Content-Type-Options", "nosniff")
        self.finish(html)


class HealthHandler(tornado.web.RequestHandler):
    def get(self) -> None:
        self.set_header("Content-Type", "application/json; charset=utf-8")
        self.set_header("Cache-Control", "no-store")
        self.finish({"ok": True, "rooms": len(ROOMS)})


def make_app() -> tornado.web.Application:
    cleanup_rooms()
    return tornado.web.Application(
        [
            (r"/", IndexHandler),
            (r"/index\.html", IndexHandler),
            (r"/ws", GameSocket),
            (r"/healthz", HealthHandler),
        ],
        websocket_ping_interval=20,
        websocket_ping_timeout=30,
        websocket_max_message_size=MAX_MESSAGE_BYTES,
        compress_response=True,
        default_handler_class=NotFoundHandler,
    )


class NotFoundHandler(tornado.web.RequestHandler):
    def prepare(self) -> None:
        self.set_status(404)
        self.set_header("Content-Type", "application/json; charset=utf-8")
        self.finish({"ok": False, "error": "not_found"})


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    port = int(os.environ.get("PORT", "8765"))
    host = os.environ.get("HOST", "0.0.0.0")

    app = make_app()
    server = tornado.httpserver.HTTPServer(app, xheaders=True)
    server.listen(port, address=host)

    periodic = tornado.ioloop.PeriodicCallback(cleanup_rooms, 60_000)
    periodic.start()

    logger.info("Santorini online server listening on http://localhost:%s (bind %s)", port, host)
    try:
        tornado.ioloop.IOLoop.current().start()
    except KeyboardInterrupt:
        logger.info("Server stopped.")


if __name__ == "__main__":
    main()
