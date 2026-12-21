#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""圣托里尼 · 在线双人房间服务。

一个进程内的权威房间服务器：负责静态页面、账号注册登录、Elo 天梯、
WebSocket 房间、合法走法校验、断线重连与双方确认的再战。

启动：
    python server.py
环境变量：
    PORT          监听端口，默认 8765
    HOST          监听地址，默认 0.0.0.0
    SANTORINI_DB  本机 SQLite 文件路径，默认 ./santorini.db
    SANTORINI_CLOCK_MS  常规战每人思考时间（毫秒），默认 180000
    SANTORINI_BLITZ_CLOCK_MS  闪电战每人思考时间（毫秒），默认 60000
    SANTORINI_ADMIN_USERNAMES  管理员用户名列表，英文逗号分隔
    SANTORINI_AVATAR_UPLOAD  设为 1 才启用头像上传，默认暂停
    DATABASE_URL  PostgreSQL 连接串；配置后账号与积分存到 Postgres
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse

import tornado.httpserver
import tornado.ioloop
import tornado.web
import tornado.websocket

try:  # 本机使用 SQLite 时不依赖 psycopg；线上配置 DATABASE_URL 时才需要。
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # pragma: no cover - 取决于部署环境
    psycopg = None
    dict_row = None

BASE_DIR = Path(__file__).resolve().parent
INDEX_FILE = BASE_DIR / "index.html"
DB_FILE = Path(os.environ.get("SANTORINI_DB", str(BASE_DIR / "santorini.db"))).expanduser()
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
IS_POSTGRES = bool(DATABASE_URL)

SIZE = 5
ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
ROOM_LENGTH = 6
ROOM_IDLE_SECONDS = 30 * 60
MAX_MESSAGE_BYTES = 8192
MAX_ROOMS = 5000
MAX_API_BODY = 4096

START_RATING = 1200
ELO_K = 32
MIN_RATING = 100
SESSION_TTL_SECONDS = 30 * 24 * 60 * 60
PASSWORD_ITERATIONS = 200_000
USERNAME_RE = re.compile(r"^[A-Za-z0-9_\u4e00-\u9fff]{3,16}$")
AUTH_RATE_WINDOW = 60
AUTH_RATE_LIMIT = 30
AUTH_RATE: dict[str, list[float]] = {}
def _env_clock_ms(name: str, default: int) -> int:
    try:
        return max(1000, int(os.environ.get(name, str(default))))
    except ValueError:
        return default


STANDARD_CLOCK_MS = _env_clock_ms("SANTORINI_CLOCK_MS", 3 * 60 * 1000)
BLITZ_CLOCK_MS = _env_clock_ms("SANTORINI_BLITZ_CLOCK_MS", 60 * 1000)
MODE_CONFIG = {
    "standard": {"label": "常规战", "clockMs": STANDARD_CLOCK_MS},
    "blitz": {"label": "闪电战", "clockMs": BLITZ_CLOCK_MS},
}
ADMIN_USERNAMES = {
    name.strip().lower()
    for name in os.environ.get("SANTORINI_ADMIN_USERNAMES", "").split(",")
    if name.strip()
}
ONLINE_TTL_SECONDS = 90
AVATAR_MAX_BYTES = 2 * 1024 * 1024
AVATAR_MAX_BODY_BYTES = 4 * 1024 * 1024
# 头像上传暂时停用；配置 SANTORINI_AVATAR_UPLOAD=1 可重新启用。
AVATAR_UPLOAD_ENABLED = os.environ.get("SANTORINI_AVATAR_UPLOAD", "0") == "1"
AVATAR_EXTENSIONS = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}
DISCUSSION_PAGE_SIZE = 15
DISCUSSION_CATEGORIES = ("general", "rules", "strategy", "review", "feedback")
DISCUSSION_TITLE_LIMIT = 80
DISCUSSION_BODY_LIMIT = 5000
DISCUSSION_REPLY_LIMIT = 2000
# 最近活跃的登录用户；由页面心跳、API 鉴权和 WebSocket 鉴权共同刷新。
ONLINE_PRESENCE: dict[int, float] = {}

CIRCLED = ["①", "②"]
PLAYERS = ["红方", "蓝方"]
DIRS8 = [
    (-1, -1), (-1, 0), (-1, 1),
    (0, -1),            (0, 1),
    (1, -1),   (1, 0),  (1, 1),
]
DIRS4 = [(-1, 0), (1, 0), (0, -1), (0, 1)]

APP_VERSION = "1.8"
logger = logging.getLogger("santorini")


def touch_online_user(user_id: int) -> None:
    ONLINE_PRESENCE[user_id] = time.time()


def normalize_mode(value: object) -> str | None:
    return value if isinstance(value, str) and value in MODE_CONFIG else None


def mode_clock_ms(mode: str) -> int:
    return int(MODE_CONFIG.get(mode, MODE_CONFIG["standard"])["clockMs"])


class ActionError(Exception):
    """可以直接展示给玩家的操作错误。"""


class AuthRequiredError(Exception):
    """WebSocket 请求缺少有效登录状态。"""


class ApiError(Exception):
    """HTTP API 错误，携带状态码与可直接展示的说明。"""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


# ────────────────────────────────────────────────────────────
# 账号、会话与数据库（SQLite 本机 / PostgreSQL 线上）
# ────────────────────────────────────────────────────────────
def sql_query(statement: str) -> str:
    """把统一的问号占位符转换为当前数据库驱动的写法。"""
    return statement.replace("?", "%s") if IS_POSTGRES else statement


def connect_db():
    if IS_POSTGRES:
        if psycopg is None:
            raise RuntimeError("DATABASE_URL 已配置，但缺少 psycopg 驱动，请安装 requirements.txt。")
        return psycopg.connect(DATABASE_URL, row_factory=dict_row, connect_timeout=10)
    conn = sqlite3.connect(str(DB_FILE), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


@contextmanager
def db_session():
    conn = connect_db()
    try:
        yield conn
        conn.commit()
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        conn.close()


def init_db() -> None:
    if not IS_POSTGRES:
        DB_FILE.parent.mkdir(parents=True, exist_ok=True)

    id_clause = "SERIAL PRIMARY KEY" if IS_POSTGRES else "INTEGER PRIMARY KEY AUTOINCREMENT"
    with db_session() as conn:
        if not IS_POSTGRES:
            conn.execute("PRAGMA journal_mode = WAL")
        conn.execute(sql_query(f"""
            CREATE TABLE IF NOT EXISTS users (
                id {id_clause},
                username TEXT NOT NULL,
                username_key TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                rating INTEGER NOT NULL DEFAULT {START_RATING},
                games INTEGER NOT NULL DEFAULT 0,
                wins INTEGER NOT NULL DEFAULT 0,
                losses INTEGER NOT NULL DEFAULT 0,
                created_at BIGINT NOT NULL,
                is_admin INTEGER NOT NULL DEFAULT 0,
                is_banned INTEGER NOT NULL DEFAULT 0,
                avatar_mime TEXT,
                avatar_data TEXT,
                avatar_updated_at BIGINT NOT NULL DEFAULT 0
            )
        """))
        conn.execute(sql_query("""
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                created_at BIGINT NOT NULL,
                expires_at BIGINT NOT NULL
            )
        """))
        conn.execute(sql_query("CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)"))
        conn.execute(sql_query(f"""
            CREATE TABLE IF NOT EXISTS discussions (
                id {id_clause},
                author_id INTEGER,
                author_name TEXT NOT NULL,
                category TEXT NOT NULL,
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                created_at BIGINT NOT NULL,
                updated_at BIGINT NOT NULL,
                reply_count INTEGER NOT NULL DEFAULT 0,
                last_activity_at BIGINT NOT NULL
            )
        """))
        conn.execute(sql_query("CREATE INDEX IF NOT EXISTS idx_discussions_activity ON discussions(last_activity_at)"))
        conn.execute(sql_query("CREATE INDEX IF NOT EXISTS idx_discussions_category ON discussions(category)"))
        conn.execute(sql_query(f"""
            CREATE TABLE IF NOT EXISTS discussion_replies (
                id {id_clause},
                discussion_id INTEGER NOT NULL,
                author_id INTEGER,
                author_name TEXT NOT NULL,
                body TEXT NOT NULL,
                created_at BIGINT NOT NULL
            )
        """))
        conn.execute(sql_query("CREATE INDEX IF NOT EXISTS idx_discussion_replies_thread ON discussion_replies(discussion_id, id)"))
        conn.execute(sql_query(f"""
            CREATE TABLE IF NOT EXISTS game_replays (
                id {id_clause},
                room_code TEXT,
                mode TEXT NOT NULL DEFAULT 'standard',
                red_user_id INTEGER,
                red_name TEXT NOT NULL,
                blue_user_id INTEGER,
                blue_name TEXT NOT NULL,
                red_rating_before INTEGER,
                red_rating_after INTEGER,
                blue_rating_before INTEGER,
                blue_rating_after INTEGER,
                winner_seat INTEGER,
                win_reason TEXT,
                move_count INTEGER NOT NULL DEFAULT 0,
                step_count INTEGER NOT NULL DEFAULT 0,
                steps_json TEXT NOT NULL,
                created_at BIGINT NOT NULL
            )
        """))
        conn.execute(sql_query("CREATE INDEX IF NOT EXISTS idx_game_replays_red ON game_replays(red_user_id, created_at)"))
        conn.execute(sql_query("CREATE INDEX IF NOT EXISTS idx_game_replays_blue ON game_replays(blue_user_id, created_at)"))
        conn.execute(sql_query("CREATE INDEX IF NOT EXISTS idx_game_replays_created ON game_replays(created_at)"))
        # 兼容旧数据库：补充管理员与封禁字段。
        if IS_POSTGRES:
            conn.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin INTEGER NOT NULL DEFAULT 0")
            conn.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS is_banned INTEGER NOT NULL DEFAULT 0")
            conn.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_mime TEXT")
            conn.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_data TEXT")
            conn.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_updated_at BIGINT NOT NULL DEFAULT 0")
        else:
            columns = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
            if "is_admin" not in columns:
                conn.execute("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0")
            if "is_banned" not in columns:
                conn.execute("ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0")
            if "avatar_mime" not in columns:
                conn.execute("ALTER TABLE users ADD COLUMN avatar_mime TEXT")
            if "avatar_data" not in columns:
                conn.execute("ALTER TABLE users ADD COLUMN avatar_data TEXT")
            if "avatar_updated_at" not in columns:
                conn.execute("ALTER TABLE users ADD COLUMN avatar_updated_at BIGINT NOT NULL DEFAULT 0")
        for admin_key in ADMIN_USERNAMES:
            conn.execute(
                sql_query("UPDATE users SET is_admin = 1 WHERE username_key = ?"),
                (admin_key,),
            )
        admin_total = conn.execute(
            sql_query("SELECT COUNT(*) AS total FROM users WHERE is_admin = 1")
        ).fetchone()
        if int(admin_total["total"]) == 0:
            first_user = conn.execute(
                sql_query("SELECT id FROM users ORDER BY id ASC LIMIT 1")
            ).fetchone()
            if first_user is not None:
                conn.execute(
                    sql_query("UPDATE users SET is_admin = 1 WHERE id = ?"),
                    (int(first_user["id"]),),
                )


def normalize_username(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    username = value.strip()
    if not USERNAME_RE.fullmatch(username):
        return None
    return username


def validate_password(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    if not 6 <= len(value) <= 72:
        return None
    return value


def password_hash(password: str, salt_hex: str) -> str:
    salt = bytes.fromhex(salt_hex)
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PASSWORD_ITERATIONS).hex()


def verify_password(password: str, salt_hex: str, expected_hash: str) -> bool:
    try:
        actual = password_hash(password, salt_hex)
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(actual, expected_hash)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def row_to_user(row) -> dict:
    keys = row.keys() if hasattr(row, "keys") else ()
    avatar_updated_at = int(row["avatar_updated_at"]) if "avatar_updated_at" in keys else 0
    return {
        "id": int(row["id"]),
        "username": row["username"],
        "rating": int(row["rating"]),
        "games": int(row["games"]),
        "wins": int(row["wins"]),
        "losses": int(row["losses"]),
        "is_admin": bool(row["is_admin"]),
        "is_banned": bool(row["is_banned"]),
        "avatar_updated_at": avatar_updated_at,
    }


def public_user(user: dict) -> dict:
    avatar_updated_at = int(user.get("avatar_updated_at") or 0)
    return {
        "id": user["id"],
        "username": user["username"],
        "rating": user["rating"],
        "games": user["games"],
        "wins": user["wins"],
        "losses": user["losses"],
        "isAdmin": bool(user.get("is_admin", False)),
        "isBanned": bool(user.get("is_banned", False)),
        "avatarUrl": f"/api/avatar/{user['id']}?v={avatar_updated_at}" if avatar_updated_at > 0 else "",
    }


def issue_session(conn, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = int(time.time())
    conn.execute(
        sql_query("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"),
        (token_digest(token), user_id, now, now + SESSION_TTL_SECONDS),
    )
    conn.execute(sql_query("DELETE FROM sessions WHERE expires_at <= ?"), (now,))
    return token


def user_for_token(token: object) -> dict | None:
    if not isinstance(token, str) or not 16 <= len(token) <= 256:
        return None
    with db_session() as conn:
        row = conn.execute(
            sql_query("""
                SELECT u.id, u.username, u.rating, u.games, u.wins, u.losses,
                       u.is_admin, u.is_banned, u.avatar_updated_at
                FROM sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.token_hash = ? AND s.expires_at > ?
            """),
            (token_digest(token), int(time.time())),
        ).fetchone()
    if row is None or row["is_banned"]:
        return None
    user = row_to_user(row)
    touch_online_user(user["id"])
    return user


def is_unique_violation(exc: Exception) -> bool:
    return "unique" in str(exc).lower() or "duplicate key" in str(exc).lower()


def register_account(data: dict) -> tuple[int, dict]:
    username = normalize_username(data.get("username"))
    if username is None:
        raise ApiError(400, "用户名需为 3–16 位中文、字母、数字或下划线。")
    password = validate_password(data.get("password"))
    if password is None:
        raise ApiError(400, "密码长度需为 6–72 位。")

    salt = secrets.token_hex(16)
    hashed = password_hash(password, salt)
    now = int(time.time())
    try:
        with db_session() as conn:
            conn.execute(
                sql_query("""
                    INSERT INTO users (username, username_key, password_hash, salt, rating, games, wins, losses, created_at)
                    VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?)
                """),
                (username, username.lower(), hashed, salt, START_RATING, now),
            )
            admin_total = conn.execute(
                sql_query("SELECT COUNT(*) AS total FROM users WHERE is_admin = 1")
            ).fetchone()
            if int(admin_total["total"]) == 0 or username.lower() in ADMIN_USERNAMES:
                conn.execute(
                    sql_query("UPDATE users SET is_admin = 1 WHERE username_key = ?"),
                    (username.lower(),),
                )
            row = conn.execute(sql_query("SELECT * FROM users WHERE username_key = ?"), (username.lower(),)).fetchone()
            user = row_to_user(row)
            token = issue_session(conn, user["id"])
    except Exception as exc:
        if is_unique_violation(exc):
            raise ApiError(409, "该用户名已被注册，换一个试试。") from exc
        raise
    return 201, {"ok": True, "token": token, "user": public_user(user)}


def login_account(data: dict) -> tuple[int, dict]:
    raw_username = data.get("username")
    raw_password = data.get("password")
    if not isinstance(raw_username, str) or not isinstance(raw_password, str):
        raise ApiError(401, "用户名或密码不正确。")
    username_key = raw_username.strip().lower()
    with db_session() as conn:
        row = conn.execute(sql_query("SELECT * FROM users WHERE username_key = ?"), (username_key,)).fetchone()
        if row is None or not verify_password(raw_password, row["salt"], row["password_hash"]):
            raise ApiError(401, "用户名或密码不正确。")
        if row["is_banned"]:
            raise ApiError(403, "该账号已被封禁。")
        if username_key in ADMIN_USERNAMES and not row["is_admin"]:
            conn.execute(
                sql_query("UPDATE users SET is_admin = 1 WHERE id = ?"),
                (int(row["id"]),),
            )
            row = conn.execute(sql_query("SELECT * FROM users WHERE id = ?"), (int(row["id"]),)).fetchone()
        user = row_to_user(row)
        token = issue_session(conn, user["id"])
    return 200, {"ok": True, "token": token, "user": public_user(user)}


def revoke_session(token: object) -> None:
    if not isinstance(token, str) or not token:
        return
    with db_session() as conn:
        conn.execute(sql_query("DELETE FROM sessions WHERE token_hash = ?"), (token_digest(token),))


def delete_account(user_id: int, password: object) -> tuple[int, dict]:
    """验证当前密码后永久删除账号及其全部会话。"""
    if not isinstance(password, str) or not password:
        raise ApiError(400, "请输入当前密码。")
    if len(password) > 72:
        raise ApiError(403, "密码不正确，注销已取消。")
    with db_session() as conn:
        row = conn.execute(sql_query("SELECT * FROM users WHERE id = ?"), (user_id,)).fetchone()
        if row is None:
            raise ApiError(404, "账号不存在或已经注销。")
        if not verify_password(password, row["salt"], row["password_hash"]):
            raise ApiError(403, "密码不正确，注销已取消。")
        conn.execute(sql_query("DELETE FROM sessions WHERE user_id = ?"), (user_id,))
        conn.execute(sql_query("UPDATE discussions SET author_id = NULL, author_name = ? WHERE author_id = ?"), ("已注销用户", user_id))
        conn.execute(sql_query("UPDATE discussion_replies SET author_id = NULL, author_name = ? WHERE author_id = ?"), ("已注销用户", user_id))
        conn.execute(sql_query("UPDATE game_replays SET red_user_id = NULL, red_name = ? WHERE red_user_id = ?"), ("已注销用户", user_id))
        conn.execute(sql_query("UPDATE game_replays SET blue_user_id = NULL, blue_name = ? WHERE blue_user_id = ?"), ("已注销用户", user_id))
        conn.execute(sql_query("DELETE FROM users WHERE id = ?"), (user_id,))
    ONLINE_PRESENCE.pop(user_id, None)
    try:
        evict_account_connections(user_id)
    except Exception:  # noqa: BLE001 - 账号已从数据库删除，内存连接清理失败记录日志即可
        logger.exception("清理已注销账号的连接失败")
    return 200, {"ok": True}


def fetch_leaderboard() -> list[dict]:
    with db_session() as conn:
        rows = conn.execute(sql_query("""
            SELECT username, rating, games, wins, losses, is_admin
            FROM users
            WHERE games > 0 AND is_banned = 0
            ORDER BY rating DESC, games DESC, wins DESC, username_key ASC
            LIMIT 50
        """)).fetchall()
    return [
        {
            "rank": index + 1,
            "username": row["username"],
            "rating": int(row["rating"]),
            "games": int(row["games"]),
            "wins": int(row["wins"]),
            "losses": int(row["losses"]),
            "isAdmin": bool(row["is_admin"]),
        }
        for index, row in enumerate(rows)
    ]


def fetch_user_replays(user_id: int) -> list[dict]:
    with db_session() as conn:
        rows = conn.execute(
            sql_query("""
                SELECT id, mode, red_user_id, red_name, blue_user_id, blue_name,
                       red_rating_before, red_rating_after, blue_rating_before, blue_rating_after,
                       winner_seat, win_reason, move_count, step_count, created_at
                FROM game_replays
                WHERE red_user_id = ? OR blue_user_id = ?
                ORDER BY created_at DESC, id DESC
                LIMIT 30
            """),
            (user_id, user_id),
        ).fetchall()
    replays = []
    for row in rows:
        is_red = row["red_user_id"] is not None and int(row["red_user_id"]) == user_id
        my_seat = 0 if is_red else 1
        opponent_name = row["blue_name"] if my_seat == 0 else row["red_name"]
        winner_seat = row["winner_seat"]
        if winner_seat is None:
            result = "draw"
        else:
            result = "win" if int(winner_seat) == my_seat else "loss"
        replays.append({
            "id": int(row["id"]),
            "mode": row["mode"],
            "opponentName": opponent_name,
            "mySeat": my_seat,
            "result": result,
            "winnerSeat": int(winner_seat) if winner_seat is not None else None,
            "winReason": row["win_reason"],
            "moveCount": int(row["move_count"]),
            "stepCount": int(row["step_count"]),
            "playedAt": int(row["created_at"]),
            "myRatingBefore": int(row["red_rating_before"] if my_seat == 0 else row["blue_rating_before"]),
            "myRatingAfter": int(row["red_rating_after"] if my_seat == 0 else row["blue_rating_after"]),
            "opponentRatingBefore": int(row["blue_rating_before"] if my_seat == 0 else row["red_rating_before"]),
            "opponentRatingAfter": int(row["blue_rating_after"] if my_seat == 0 else row["red_rating_after"]),
        })
    return replays


def fetch_game_replay(replay_id: int, user: dict) -> dict:
    with db_session() as conn:
        row = conn.execute(
            sql_query("SELECT * FROM game_replays WHERE id = ?"), (replay_id,)
        ).fetchone()
    if row is None:
        raise ApiError(404, "复盘不存在或已删除。")
    is_red = row["red_user_id"] is not None and int(row["red_user_id"]) == user["id"]
    is_blue = row["blue_user_id"] is not None and int(row["blue_user_id"]) == user["id"]
    if not (is_red or is_blue or user.get("is_admin")):
        raise ApiError(403, "只能查看自己的对局复盘。")
    try:
        steps = json.loads(row["steps_json"] or "[]")
    except (TypeError, ValueError):
        steps = []
    if not isinstance(steps, list):
        steps = []

    def player_json(name: str, user_id, rating_before, rating_after, is_me: bool) -> dict:
        return {
            "id": int(user_id) if user_id is not None else None,
            "name": name,
            "ratingBefore": int(rating_before) if rating_before is not None else None,
            "ratingAfter": int(rating_after) if rating_after is not None else None,
            "isMe": bool(is_me),
        }

    winner_seat = row["winner_seat"]
    return {
        "id": int(row["id"]),
        "mode": row["mode"],
        "playedAt": int(row["created_at"]),
        "winnerSeat": int(winner_seat) if winner_seat is not None else None,
        "winReason": row["win_reason"],
        "moveCount": int(row["move_count"]),
        "stepCount": len(steps),
        "red": player_json(
            row["red_name"], row["red_user_id"], row["red_rating_before"], row["red_rating_after"], is_red
        ),
        "blue": player_json(
            row["blue_name"], row["blue_user_id"], row["blue_rating_before"], row["blue_rating_after"], is_blue
        ),
        "steps": steps,
    }


def clean_discussion_text(value: object, min_length: int, max_length: int, message: str) -> str:
    if not isinstance(value, str):
        raise ApiError(400, message)
    text = value.strip()
    if len(text) < min_length or len(text) > max_length:
        raise ApiError(400, message)
    return text


def discussion_public(row, include_body: bool = True) -> dict:
    item = {
        "id": int(row["id"]),
        "authorId": int(row["author_id"]) if row["author_id"] is not None else None,
        "authorName": row["author_name"],
        "authorIsAdmin": bool(row["author_is_admin"]),
        "category": row["category"],
        "title": row["title"],
        "createdAt": int(row["created_at"]),
        "updatedAt": int(row["updated_at"]),
        "replyCount": int(row["reply_count"]),
        "lastActivityAt": int(row["last_activity_at"]),
    }
    if include_body:
        item["body"] = row["body"]
    else:
        body = row["body"]
        item["excerpt"] = body[:170] + ("…" if len(body) > 170 else "")
    return item


def fetch_discussions(category: str, sort: str, page: int) -> dict:
    where = ""
    params: list = []
    if category != "all":
        where = "WHERE d.category = ?"
        params.append(category)
    order = "d.last_activity_at DESC, d.updated_at DESC, d.reply_count DESC, d.id DESC" if sort == "active" else "d.created_at DESC, d.id DESC"
    with db_session() as conn:
        total_row = conn.execute(
            sql_query(f"SELECT COUNT(*) AS total FROM discussions d {where}"), tuple(params)
        ).fetchone()
        total = int(total_row["total"]) if total_row is not None else 0
        offset = (page - 1) * DISCUSSION_PAGE_SIZE
        rows = conn.execute(
            sql_query(f"""
                SELECT d.id, d.author_id, d.author_name, d.category, d.title, d.body,
                       d.created_at, d.updated_at, d.reply_count, d.last_activity_at,
                       COALESCE(u.is_admin, 0) AS author_is_admin
                FROM discussions d
                LEFT JOIN users u ON u.id = d.author_id
                {where}
                ORDER BY {order}
                LIMIT ? OFFSET ?
            """),
            tuple(params + [DISCUSSION_PAGE_SIZE, offset]),
        ).fetchall()
    total_pages = max(1, (total + DISCUSSION_PAGE_SIZE - 1) // DISCUSSION_PAGE_SIZE)
    return {
        "category": category,
        "sort": sort,
        "page": page,
        "pageSize": DISCUSSION_PAGE_SIZE,
        "total": total,
        "totalPages": total_pages,
        "discussions": [discussion_public(row, include_body=False) for row in rows],
    }


def fetch_discussion(discussion_id: int) -> dict:
    with db_session() as conn:
        row = conn.execute(
            sql_query("""
                SELECT d.id, d.author_id, d.author_name, d.category, d.title, d.body,
                       d.created_at, d.updated_at, d.reply_count, d.last_activity_at,
                       COALESCE(u.is_admin, 0) AS author_is_admin
                FROM discussions d
                LEFT JOIN users u ON u.id = d.author_id
                WHERE d.id = ?
            """),
            (discussion_id,),
        ).fetchone()
        if row is None:
            raise ApiError(404, "讨论不存在或已删除。")
        replies = conn.execute(
            sql_query("""
                SELECT r.id, r.author_id, r.author_name, r.body, r.created_at,
                       COALESCE(u.is_admin, 0) AS author_is_admin
                FROM discussion_replies r
                LEFT JOIN users u ON u.id = r.author_id
                WHERE r.discussion_id = ?
                ORDER BY r.id ASC
            """),
            (discussion_id,),
        ).fetchall()
    discussion = discussion_public(row, include_body=True)
    discussion["replies"] = [
        {
            "id": int(reply["id"]),
            "authorId": int(reply["author_id"]) if reply["author_id"] is not None else None,
            "authorName": reply["author_name"],
            "authorIsAdmin": bool(reply["author_is_admin"]),
            "body": reply["body"],
            "createdAt": int(reply["created_at"]),
        }
        for reply in replies
    ]
    return discussion


def create_discussion(user: dict, data: dict) -> tuple[int, dict]:
    category = data.get("category")
    if category not in DISCUSSION_CATEGORIES:
        raise ApiError(400, "讨论分区不正确。")
    title = clean_discussion_text(data.get("title"), 4, DISCUSSION_TITLE_LIMIT, "标题长度需为 4–80 个字符。")
    title = " ".join(title.split())
    body = clean_discussion_text(data.get("body"), 10, DISCUSSION_BODY_LIMIT, "正文长度需为 10–5000 个字符。")
    now = int(time.time())
    with db_session() as conn:
        statement = """
            INSERT INTO discussions
                (author_id, author_name, category, title, body, created_at, updated_at, reply_count, last_activity_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
        """
        params = (user["id"], user["username"], category, title, body, now, now, now)
        if IS_POSTGRES:
            row = conn.execute(sql_query(statement + " RETURNING id"), params).fetchone()
            discussion_id = int(row["id"])
        else:
            cursor = conn.execute(sql_query(statement), params)
            discussion_id = int(cursor.lastrowid)
    return 201, {"ok": True, "id": discussion_id}


def create_discussion_reply(user: dict, discussion_id: int, data: dict) -> tuple[int, dict]:
    body = clean_discussion_text(data.get("body"), 2, DISCUSSION_REPLY_LIMIT, "回复长度需为 2–2000 个字符。")
    now = int(time.time())
    with db_session() as conn:
        exists = conn.execute(
            sql_query("SELECT id FROM discussions WHERE id = ?"), (discussion_id,)
        ).fetchone()
        if exists is None:
            raise ApiError(404, "讨论不存在或已删除。")
        statement = """
            INSERT INTO discussion_replies (discussion_id, author_id, author_name, body, created_at)
            VALUES (?, ?, ?, ?, ?)
        """
        params = (discussion_id, user["id"], user["username"], body, now)
        if IS_POSTGRES:
            row = conn.execute(sql_query(statement + " RETURNING id"), params).fetchone()
            reply_id = int(row["id"])
        else:
            cursor = conn.execute(sql_query(statement), params)
            reply_id = int(cursor.lastrowid)
        conn.execute(
            sql_query("""
                UPDATE discussions
                SET reply_count = reply_count + 1, updated_at = ?, last_activity_at = ?
                WHERE id = ?
            """),
            (now, now, discussion_id),
        )
    return 201, {"ok": True, "id": reply_id, "discussionId": discussion_id}


def enforce_auth_rate(ip: str) -> None:
    """对注册与登录做简单的内存限流，降低暴力尝试风险。"""
    now = time.time()
    if len(AUTH_RATE) > 5000:
        for key in list(AUTH_RATE):
            AUTH_RATE[key] = [stamp for stamp in AUTH_RATE[key] if now - stamp < AUTH_RATE_WINDOW]
            if not AUTH_RATE[key]:
                AUTH_RATE.pop(key, None)
    bucket = AUTH_RATE.setdefault(ip or "unknown", [])
    bucket[:] = [stamp for stamp in bucket if now - stamp < AUTH_RATE_WINDOW]
    if len(bucket) >= AUTH_RATE_LIMIT:
        raise ApiError(429, "尝试次数过多，请稍后再试。")
    bucket.append(now)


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


def replay_snapshot(game: dict) -> dict:
    """复盘用的精简局面快照，不包含日志和动画临时字段。"""
    return {
        "board": [row[:] for row in game["board"]],
        "pieces": [
            {"id": piece["id"], "player": piece["player"], "r": piece["r"], "c": piece["c"]}
            for piece in game["pieces"]
        ],
        "turn": game["turn"],
        "phase": game["phase"],
        "winner": game["winner"],
        "winReason": game["winReason"],
        "moveCount": game["moveCount"],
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
    def __init__(self, code: str, mode: str = "standard") -> None:
        self.code = code
        self.mode = mode if mode in MODE_CONFIG else "standard"
        self.game = initial_state()
        self.replay_steps: list[dict] = [replay_snapshot(self.game)]
        self.rematch = [False, False]
        # 每个座位保存房间重连令牌、账号信息与当前 WebSocket 处理器。
        self.seats: list[dict | None] = [None, None]
        self.last_active = time.time()
        self.rated_current_game = False
        self.last_result: dict | None = None
        self.draw_offer: int | None = None
        initial_clock = float(mode_clock_ms(self.mode))
        self.clocks: list[float] = [initial_clock, initial_clock]
        # 当前正在计时的一方从这一刻开始扣时；None 表示时钟暂停。
        self.clock_running_since: float | None = None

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
# 匹配大厅：等待中的连接，按进入顺序配对；同一时间一个账号只保留一个排队项。
MATCH_QUEUE: list[dict] = []


def online_stats() -> dict:
    """在线人数 = 最近活跃的去重账号数；对局中人数 = 未结束双人房间中已连接座位的账号数。"""
    now = time.time()
    for user_id, last_seen in list(ONLINE_PRESENCE.items()):
        if now - last_seen > ONLINE_TTL_SECONDS:
            ONLINE_PRESENCE.pop(user_id, None)
    online_ids = set(ONLINE_PRESENCE.keys())
    in_game_ids: set[int] = set()
    for room in ROOMS.values():
        if room.game.get("phase") == "over":
            continue
        seats = room.seats
        if not all(seat is not None for seat in seats):
            continue
        for seat in seats:
            if seat["ws"] is not None:
                in_game_ids.add(seat["user_id"])
    return {
        "online": len(online_ids),
        "inGame": len(in_game_ids),
        "rooms": len(ROOMS),
        "queued": len(MATCH_QUEUE),
    }


def clock_should_run(room: Room) -> bool:
    if room.game["phase"] == "over":
        return False
    for seat in room.seats:
        if seat is None or seat.get("ws") is None or not seat.get("ready"):
            return False
    return True


def refresh_clock(room: Room, now: float | None = None) -> None:
    """把已流逝的时间结算给当前行动方，并按双方是否就位启动或暂停时钟。"""
    now = time.time() if now is None else now
    if room.clock_running_since is not None and room.game["phase"] != "over":
        seat = room.game["turn"]
        elapsed_ms = max(0.0, (now - room.clock_running_since) * 1000.0)
        room.clocks[seat] = max(0.0, room.clocks[seat] - elapsed_ms)
    room.clock_running_since = now if clock_should_run(room) else None


def clock_payload(room: Room) -> dict:
    return {
        "initialMs": mode_clock_ms(room.mode),
        "remainingMs": [round(room.clocks[0], 2), round(room.clocks[1], 2)],
        "turn": room.game["turn"],
        "running": room.clock_running_since is not None and room.game["phase"] != "over",
    }


def make_token() -> str:
    return secrets.token_urlsafe(24)


def make_seat(user: dict, room_token: str, ws: "GameSocket") -> dict:
    return {
        "token": room_token,
        "ws": ws,
        # 只有双方都进入对局页后时钟才开始走表，避免在大厅跳转期间扣时。
        "ready": False,
        "user_id": user["id"],
        "name": user["username"],
        "rating": user["rating"],
        "games": user["games"],
        "wins": user["wins"],
        "losses": user["losses"],
    }


def refresh_seat_identity(seat: dict, user: dict) -> None:
    seat["name"] = user["username"]
    seat["rating"] = user["rating"]
    seat["games"] = user["games"]
    seat["wins"] = user["wins"]
    seat["losses"] = user["losses"]


def seat_public(seat: dict | None) -> dict | None:
    if seat is None:
        return None
    return {
        "name": seat["name"],
        "rating": seat["rating"],
        "games": seat["games"],
        "wins": seat["wins"],
        "losses": seat["losses"],
    }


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


def finalize_rated_game(room: Room) -> None:
    """一局结束时按 Elo 更新双方评分。每局只结算一次，未完成的对局不计分。"""
    if room.game["phase"] != "over" or room.rated_current_game:
        return
    room.rated_current_game = True
    final_snapshot = replay_snapshot(room.game)
    if not room.replay_steps or room.replay_steps[-1] != final_snapshot:
        room.replay_steps.append(final_snapshot)
    seat0, seat1 = room.seats
    winner_seat = room.game.get("winner")
    is_draw = winner_seat is None and room.game.get("winReason") == "draw"
    if (
        seat0 is None or seat1 is None or
        seat0["user_id"] == seat1["user_id"] or
        (winner_seat not in (0, 1) and not is_draw)
    ):
        room.last_result = None
        return

    try:
        with db_session() as conn:
            row0 = conn.execute(sql_query("SELECT * FROM users WHERE id = ?"), (seat0["user_id"],)).fetchone()
            row1 = conn.execute(sql_query("SELECT * FROM users WHERE id = ?"), (seat1["user_id"],)).fetchone()
            if row0 is None or row1 is None:
                room.last_result = None
                return

            rating0 = int(row0["rating"])
            rating1 = int(row1["rating"])
            expected0 = 1.0 / (1.0 + 10 ** ((rating1 - rating0) / 400.0))
            score0 = 0.5 if is_draw else (1.0 if winner_seat == 0 else 0.0)
            new0 = max(MIN_RATING, int(round(rating0 + ELO_K * (score0 - expected0))))
            new1 = max(MIN_RATING, int(round(rating1 + ELO_K * ((1.0 - score0) - (1.0 - expected0)))))
            wins0 = 1 if winner_seat == 0 else 0
            wins1 = 1 if winner_seat == 1 else 0

            conn.execute(
                sql_query("""
                    UPDATE users
                    SET rating = ?, games = games + 1, wins = wins + ?, losses = losses + ?
                    WHERE id = ?
                """),
                (new0, wins0, wins1, seat0["user_id"]),
            )
            conn.execute(
                sql_query("""
                    UPDATE users
                    SET rating = ?, games = games + 1, wins = wins + ?, losses = losses + ?
                    WHERE id = ?
                """),
                (new1, wins1, wins0, seat1["user_id"]),
            )
            steps_json = json.dumps(room.replay_steps, ensure_ascii=False, separators=(",", ":"))
            conn.execute(
                sql_query("""
                    INSERT INTO game_replays
                        (room_code, mode, red_user_id, red_name, blue_user_id, blue_name,
                         red_rating_before, red_rating_after, blue_rating_before, blue_rating_after,
                         winner_seat, win_reason, move_count, step_count, steps_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """),
                (
                    room.code,
                    room.mode,
                    seat0["user_id"],
                    row0["username"],
                    seat1["user_id"],
                    row1["username"],
                    rating0,
                    new0,
                    rating1,
                    new1,
                    winner_seat,
                    room.game.get("winReason"),
                    int(room.game.get("moveCount") or 0),
                    len(room.replay_steps),
                    steps_json,
                    int(time.time()),
                ),
            )

        totals0 = {"rating": new0, "games": int(row0["games"]) + 1, "wins": int(row0["wins"]) + wins0, "losses": int(row0["losses"]) + wins1}
        totals1 = {"rating": new1, "games": int(row1["games"]) + 1, "wins": int(row1["wins"]) + wins1, "losses": int(row1["losses"]) + wins0}
        seat0.update(totals0)
        seat1.update(totals1)
        room.last_result = {
            "winnerSeat": winner_seat,
            "changes": [
                {
                    "seat": 0,
                    "name": row0["username"],
                    "before": rating0,
                    "delta": new0 - rating0,
                    "rating": new0,
                },
                {
                    "seat": 1,
                    "name": row1["username"],
                    "before": rating1,
                    "delta": new1 - rating1,
                    "rating": new1,
                },
            ],
        }
    except Exception:  # noqa: BLE001 - 评分写入失败也应继续广播对局结果
        logger.exception("更新 Elo 评分失败")
        room.last_result = None


def queued_entry_for_ws(ws: "GameSocket") -> dict | None:
    for entry in MATCH_QUEUE:
        if entry["ws"] is ws:
            return entry
    return None


def waiting_count(mode: str) -> int:
    return sum(1 for entry in MATCH_QUEUE if entry.get("mode", "standard") == mode)


def broadcast_queue_status() -> None:
    for entry in MATCH_QUEUE:
        mode = entry.get("mode", "standard")
        safe_send(entry["ws"], {
            "type": "queue_status",
            "waiting": waiting_count(mode),
            "mode": mode,
        })


def remove_from_queue(ws: "GameSocket") -> bool:
    removed = False
    for entry in list(MATCH_QUEUE):
        if entry["ws"] is ws:
            MATCH_QUEUE.remove(entry)
            removed = True
    if removed:
        broadcast_queue_status()
    return removed


def remove_account_from_queue(user_id: int, keep_ws: "GameSocket | None" = None) -> bool:
    """同一账号从其他窗口重新进入匹配时，让旧窗口退出队列。"""
    removed = False
    for entry in list(MATCH_QUEUE):
        if entry["user"]["id"] != user_id or entry["ws"] is keep_ws:
            continue
        MATCH_QUEUE.remove(entry)
        removed = True
        old_ws = entry["ws"]
        safe_send(old_ws, {
            "type": "queue_replaced",
            "message": "该账号已在另一个窗口进入匹配，当前窗口已退出匹配大厅。",
        })
        try:
            old_ws.close(code=4002, reason="Queue replaced by a newer connection")
        except Exception:  # noqa: BLE001
            pass
    if removed:
        broadcast_queue_status()
    return removed


def safe_send(ws: "GameSocket | None", payload: dict) -> bool:
    if ws is None:
        return False
    try:
        ws.write_message(payload)
        return True
    except (tornado.websocket.WebSocketClosedError, RuntimeError):
        return False


def evict_account_connections(
    user_id: int,
    notice_type: str = "account_deleted",
    message: str = "账号已注销。",
    close_code: int = 4003,
    reason: str = "Account deleted",
    opponent_message: str = "对手已注销账号，房间已关闭。",
) -> None:
    """清理该账号的排队项和房间，并通知同一房间的对手。"""
    queue_removed = False
    for entry in list(MATCH_QUEUE):
        if entry["user"]["id"] != user_id:
            continue
        MATCH_QUEUE.remove(entry)
        queue_removed = True
        ws = entry["ws"]
        safe_send(ws, {"type": notice_type, "message": message})
        try:
            ws.close(code=close_code, reason=reason)
        except Exception:  # noqa: BLE001
            pass
    if queue_removed:
        broadcast_queue_status()

    for code, room in list(ROOMS.items()):
        seats = room.seats
        if not any(seat is not None and seat.get("user_id") == user_id for seat in seats):
            continue
        ROOMS.pop(code, None)
        for seat in seats:
            if seat is None:
                continue
            ws = seat.get("ws")
            if ws is None:
                continue
            is_deleted_account = seat.get("user_id") == user_id
            if is_deleted_account:
                safe_send(ws, {"type": notice_type, "message": message})
            else:
                safe_send(ws, {"type": "room_closed", "message": opponent_message})
            # 先解除房间绑定，避免随后的 on_close 再次操作已删除的房间或重复广播。
            if getattr(ws, "room_code", None) == code:
                ws.room_code = None
                ws.seat = None
                ws.token = None
                ws.account = None
            if is_deleted_account:
                try:
                    ws.close(code=close_code, reason=reason)
                except Exception:  # noqa: BLE001
                    pass
            seat["ws"] = None


def presence_payload(room: Room) -> dict:
    refresh_clock(room)
    return {
        "room": room.code,
        "mode": room.mode,
        "state": public_game(room.game),
        "seats": room.presence(),
        "players": [seat_public(room.seats[0]), seat_public(room.seats[1])],
        "rematch": list(room.rematch),
        "seatCount": room.seat_count(),
        "lastResult": room.last_result,
        "drawOffer": room.draw_offer,
        "clock": clock_payload(room),
    }


def joined_payload(room: Room, seat: int) -> dict:
    return {
        "type": "room_joined",
        "room": room.code,
        "seat": seat,
        "roomToken": room.seats[seat]["token"],
        **presence_payload(room),
    }


def broadcast_sync(room: Room) -> None:
    payload = {"type": "sync", **presence_payload(room)}
    for seat in room.seats:
        if seat is not None and seat["ws"] is not None:
            safe_send(seat["ws"], payload)


def finish_clock_timeout(room: Room, loser: int) -> None:
    if room.game["phase"] == "over":
        return
    winner = 1 - loser
    room.clocks[loser] = 0.0
    room.game["phase"] = "over"
    room.game["winner"] = winner
    room.game["winReason"] = "timeout"
    room.game["selectedId"] = None
    room.game["lastFrom"] = None
    room.game["log"].append({
        "tone": "system",
        "badge": "时",
        "text": f"{PLAYERS[loser]}思考时间用完，{PLAYERS[winner]}获胜。",
    })
    room.draw_offer = None
    room.clock_running_since = None
    room.last_active = time.time()
    finalize_rated_game(room)
    broadcast_sync(room)


def expire_clock(room: Room) -> bool:
    """刷新时钟；若当前行动方用时耗尽，立即结束对局。返回是否发生了超时。"""
    if room.game["phase"] == "over":
        return False
    refresh_clock(room)
    if room.clock_running_since is None:
        return False
    seat = room.game["turn"]
    if room.clocks[seat] > 0:
        return False
    finish_clock_timeout(room, seat)
    return True


def check_clock_timeouts() -> None:
    for room in list(ROOMS.values()):
        expire_clock(room)


class GameSocket(tornado.websocket.WebSocketHandler):
    def initialize(self) -> None:
        self.room_code: str | None = None
        self.seat: int | None = None
        self.token: str | None = None
        self.account: dict | None = None

    def open(self, *args, **kwargs) -> None:
        self.room_code = None
        self.seat = None
        self.token = None
        self.account = None

    def check_origin(self, origin: str) -> bool:
        # 没有 Origin 的非浏览器客户端（如自动化测试）直接允许。
        # 浏览器只允许与 Host 同源；同时兼容托管平台反向代理改写的 Host。
        if not origin:
            return True
        parsed = urlparse(origin)
        origin_host = (parsed.hostname or "").lower()
        if not origin_host:
            return False

        candidates = [self.request.host]
        forwarded_host = self.request.headers.get("X-Forwarded-Host", "")
        if forwarded_host:
            candidates.extend(forwarded_host.split(","))
        host_header = self.request.headers.get("Host", "")
        if host_header:
            candidates.append(host_header)
        for candidate in candidates:
            candidate = candidate.strip().lower()
            if not candidate:
                continue
            host = (urlparse("//" + candidate).hostname or "").lower()
            if host and origin_host == host:
                return True

        if origin_host == "modelscope.cn" or origin_host.endswith(".modelscope.cn"):
            return True
        if origin_host.endswith(".ms.show"):
            return True
        if origin_host == "hf.space" or origin_host.endswith(".hf.space"):
            return True
        return False

    def send_payload(self, payload: dict) -> None:
        safe_send(self, payload)

    def send_error(self, message: str) -> None:
        self.send_payload({"type": "error", "message": message})

    def send_resume_failed(self, message: str) -> None:
        self.send_payload({"type": "resume_failed", "message": message})

    def send_auth_failed(self, message: str) -> None:
        self.send_payload({"type": "auth_failed", "message": message})

    def authenticate_request(self, data: dict) -> dict:
        user = user_for_token(data.get("token"))
        if user is None:
            raise AuthRequiredError("登录状态已失效，请重新登录。")
        self.account = user
        return user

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
                self.handle_create(data)
            elif message_type == "join":
                self.handle_join(data)
            elif message_type == "resume":
                self.handle_resume(data)
            elif message_type == "queue_join":
                self.handle_queue_join(data)
            elif message_type == "queue_cancel":
                self.handle_queue_cancel()
            elif message_type == "move":
                self.handle_move(data)
            elif message_type == "build":
                self.handle_build(data)
            elif message_type == "rematch":
                self.handle_rematch()
            elif message_type == "resign":
                self.handle_resign()
            elif message_type == "offer_draw":
                self.handle_offer_draw()
            elif message_type == "accept_draw":
                self.handle_accept_draw()
            elif message_type == "decline_draw":
                self.handle_decline_draw()
            elif message_type == "leave":
                self.handle_leave()
            else:
                self.send_error("未知指令。")
        except AuthRequiredError as exc:
            self.send_auth_failed(str(exc))
        except ActionError as exc:
            self.send_error(str(exc))
        except Exception:  # noqa: BLE001 - 网络服务的最外层兜底
            logger.exception("处理 WebSocket 消息时出错")
            self.send_error("服务器处理请求时出错，请重试。")

    # ── 房间操作 ────────────────────────────────────────────
    def handle_create(self, data: dict) -> None:
        if self.room_code is not None:
            raise ActionError("当前连接已经在房间中。")
        if queued_entry_for_ws(self) is not None:
            raise ActionError("请先取消匹配，再加入房间。")
        user = self.authenticate_request(data)
        mode = normalize_mode(data.get("mode") or "standard")
        if mode is None:
            raise ActionError("对局模式不正确。")
        cleanup_rooms()
        if len(ROOMS) >= MAX_ROOMS:
            raise ActionError("当前房间数量已达上限，请稍后再试。")

        code = generate_room_code()
        room = Room(code, mode)
        room.seats[0] = make_seat(user, make_token(), self)
        ROOMS[code] = room

        self.room_code = code
        self.seat = 0
        self.token = room.seats[0]["token"]
        self.send_payload(joined_payload(room, 0))

    def handle_join(self, data: dict) -> None:
        if self.room_code is not None:
            raise ActionError("当前连接已经在房间中。")
        if queued_entry_for_ws(self) is not None:
            raise ActionError("请先取消匹配，再加入房间。")
        user = self.authenticate_request(data)
        code = normalize_code(data.get("code"))
        if code is None:
            raise ActionError("房间号应为 6 位字母数字，请检查后重试。")

        room = ROOMS.get(code)
        if room is None:
            raise ActionError("房间不存在，请检查房间号。")

        if room.seats[1] is not None:
            raise ActionError("房间已满，只支持两位玩家。")

        if room.seats[0] is not None and room.seats[0]["user_id"] == user["id"]:
            raise ActionError("这个账号已经坐在房间的红方座位，请换一个账号加入。")

        room.seats[1] = make_seat(user, make_token(), self)
        room.last_active = time.time()
        self.room_code = code
        self.seat = 1
        self.token = room.seats[1]["token"]

        self.send_payload(joined_payload(room, 1))
        broadcast_sync(room)

    def handle_resume(self, data: dict) -> None:
        if self.room_code is not None:
            raise ActionError("当前连接已经在房间中。")
        if queued_entry_for_ws(self) is not None:
            raise ActionError("请先取消匹配，再加入房间。")
        user = self.authenticate_request(data)
        code = normalize_code(data.get("room"))
        room_token = data.get("roomToken")
        room = ROOMS.get(code) if code else None
        if room is None or not isinstance(room_token, str) or not room_token:
            self.send_resume_failed("房间不存在或已过期，请重新创建或加入。")
            return
        seat = room.seat_for_token(room_token)
        if seat is None:
            self.send_resume_failed("房间身份校验失败，请重新加入房间。")
            return
        seat_obj = room.seats[seat]
        if seat_obj is None or seat_obj["user_id"] != user["id"]:
            self.send_resume_failed("当前登录账号与这个座位不一致，请使用原账号重新加入。")
            return
        refresh_seat_identity(seat_obj, user)
        self.attach(room, seat, room_token)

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
            old_ws.account = None
            safe_send(old_ws, {
                "type": "replaced",
                "message": "本房间已在另一个窗口打开，当前窗口已退出联机。",
            })
            try:
                old_ws.close(code=4001, reason="Replaced by a newer connection")
            except Exception:  # noqa: BLE001
                pass

        seat_obj["ws"] = self
        seat_obj["ready"] = True
        self.room_code = room.code
        self.seat = seat
        self.token = token
        room.last_active = time.time()

        self.send_payload(joined_payload(room, seat))
        broadcast_sync(room)

    def handle_queue_join(self, data: dict) -> None:
        if self.room_code is not None:
            raise ActionError("请先退出当前房间，再加入匹配。")
        if queued_entry_for_ws(self) is not None:
            raise ActionError("已经在匹配队列中。")
        user = self.authenticate_request(data)
        mode = normalize_mode(data.get("mode") or "standard")
        if mode is None:
            raise ActionError("对局模式不正确。")
        cleanup_rooms()
        remove_account_from_queue(user["id"], keep_ws=self)

        opponent_index = None
        for index, candidate in enumerate(MATCH_QUEUE):
            if candidate.get("mode", "standard") == mode and candidate["ws"].room_code is None:
                opponent_index = index
                break
        if opponent_index is not None:
            if len(ROOMS) >= MAX_ROOMS:
                raise ActionError("当前房间数量已达上限，请稍后再试。")
            opponent = MATCH_QUEUE.pop(opponent_index)
            self.start_matched_room(opponent, user, mode)
            broadcast_queue_status()
            return

        MATCH_QUEUE.append({
            "ws": self,
            "user": user,
            "joined_at": time.time(),
            "mode": mode,
        })
        waiting = waiting_count(mode)
        self.send_payload({
            "type": "queue_joined",
            "waiting": waiting,
            "position": waiting,
            "mode": mode,
        })

    def start_matched_room(self, opponent: dict, user: dict, mode: str) -> None:
        opponent_ws = opponent["ws"]
        opponent_user = opponent["user"]
        code = generate_room_code()
        room = Room(code, mode)
        room.seats[0] = make_seat(opponent_user, make_token(), opponent_ws)
        room.seats[1] = make_seat(user, make_token(), self)
        ROOMS[code] = room

        for ws, seat, participant in ((opponent_ws, 0, opponent_user), (self, 1, user)):
            ws.room_code = code
            ws.seat = seat
            ws.token = room.seats[seat]["token"]
            ws.account = participant
            ws.send_payload(joined_payload(room, seat))
        broadcast_sync(room)

    def handle_queue_cancel(self) -> None:
        if self.room_code is not None:
            raise ActionError("当前不在匹配队列中。")
        entry = queued_entry_for_ws(self)
        mode = entry.get("mode", "standard") if entry else "standard"
        remove_from_queue(self)
        self.send_payload({
            "type": "queue_left",
            "waiting": waiting_count(mode),
            "mode": mode,
        })

    def current_room(self) -> Room:
        if self.room_code is None or self.seat is None:
            raise ActionError("请先创建或加入房间。")
        room = ROOMS.get(self.room_code)
        if room is None:
            raise ActionError("房间已关闭。")
        seat_obj = room.seats[self.seat]
        if seat_obj is None or seat_obj["ws"] is not self:
            raise ActionError("房间连接已失效，请重新进入。")
        if self.account is None or seat_obj["user_id"] != self.account["id"]:
            raise ActionError("账号与房间座位不一致，请重新进入。")
        return room

    def require_both_online(self, room: Room) -> None:
        if not all(room.presence()):
            raise ActionError("等待对手加入或重新连接后再行动。")

    def handle_move(self, data: dict) -> None:
        room = self.current_room()
        self.require_both_online(room)
        if expire_clock(room):
            return
        piece_id = data.get("pieceId")
        to = data.get("to")
        if not isinstance(piece_id, str) or not isinstance(to, dict):
            raise ActionError("移动指令格式不正确。")
        r, c = to.get("r"), to.get("c")
        apply_move(room.game, self.seat, piece_id, r, c)
        room.replay_steps.append(replay_snapshot(room.game))
        if room.game["phase"] == "over":
            room.draw_offer = None
        finalize_rated_game(room)
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_build(self, data: dict) -> None:
        room = self.current_room()
        self.require_both_online(room)
        if expire_clock(room):
            return
        r, c = data.get("r"), data.get("c")
        apply_build(room.game, self.seat, r, c)
        room.replay_steps.append(replay_snapshot(room.game))
        if room.game["phase"] == "over":
            room.draw_offer = None
        finalize_rated_game(room)
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_rematch(self) -> None:
        room = self.current_room()
        if expire_clock(room):
            return
        if room.game["phase"] != "over":
            raise ActionError("对局结束后才能申请再来一局。")
        room.rematch[self.seat] = True
        if all(room.rematch):
            # 双方都同意再来一局后交换红蓝座位，下一局由原蓝方先手。
            room.seats[0], room.seats[1] = room.seats[1], room.seats[0]
            for index, seat in enumerate(room.seats):
                if seat is None:
                    continue
                ws = seat.get("ws")
                if ws is not None and getattr(ws, "room_code", None) == room.code:
                    ws.seat = index
            room.game = initial_state()
            room.replay_steps = [replay_snapshot(room.game)]
            room.rematch = [False, False]
            room.rated_current_game = False
            room.last_result = None
            room.draw_offer = None
            initial_clock = float(mode_clock_ms(room.mode))
            room.clocks = [initial_clock, initial_clock]
            room.clock_running_since = None
            for index, seat in enumerate(room.seats):
                if seat is None:
                    continue
                ws = seat.get("ws")
                if ws is None:
                    continue
                safe_send(ws, {
                    "type": "seat_changed",
                    "room": room.code,
                    "seat": index,
                    "roomToken": seat["token"],
                })
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_resign(self) -> None:
        room = self.current_room()
        self.require_both_online(room)
        if expire_clock(room):
            return
        if room.game["phase"] == "over":
            raise ActionError("对局已经结束。")
        opponent = 1 - self.seat
        room.game["phase"] = "over"
        room.game["winner"] = opponent
        room.game["winReason"] = "surrender"
        room.game["selectedId"] = None
        room.game["lastFrom"] = None
        room.game["log"].append({
            "tone": "system",
            "badge": "投",
            "text": f"{PLAYERS[self.seat]}选择投降，{PLAYERS[opponent]}获胜。",
        })
        room.draw_offer = None
        finalize_rated_game(room)
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_offer_draw(self) -> None:
        room = self.current_room()
        self.require_both_online(room)
        if expire_clock(room):
            return
        if room.game["phase"] == "over":
            raise ActionError("对局已经结束。")
        if room.draw_offer is not None:
            if room.draw_offer == self.seat:
                raise ActionError("已经发出求和请求，等待对方回应。")
            raise ActionError("对方已经发出求和请求，请先回应。")
        room.draw_offer = self.seat
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_accept_draw(self) -> None:
        room = self.current_room()
        self.require_both_online(room)
        if expire_clock(room):
            return
        if room.game["phase"] == "over":
            raise ActionError("对局已经结束。")
        if room.draw_offer is None or room.draw_offer == self.seat:
            raise ActionError("当前没有需要你接受的和棋请求。")
        room.game["phase"] = "over"
        room.game["winner"] = None
        room.game["winReason"] = "draw"
        room.game["selectedId"] = None
        room.game["lastFrom"] = None
        room.game["log"].append({
            "tone": "system",
            "badge": "和",
            "text": "双方同意和棋，本局记为平局。",
        })
        room.draw_offer = None
        finalize_rated_game(room)
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_decline_draw(self) -> None:
        room = self.current_room()
        self.require_both_online(room)
        if expire_clock(room):
            return
        if room.game["phase"] == "over":
            raise ActionError("对局已经结束。")
        if room.draw_offer is None or room.draw_offer == self.seat:
            raise ActionError("当前没有需要你回应的和棋请求。")
        room.draw_offer = None
        room.last_active = time.time()
        broadcast_sync(room)

    def handle_leave(self) -> None:
        remove_from_queue(self)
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
        self.account = None
        self.send_payload({"type": "left"})

    def on_close(self) -> None:
        remove_from_queue(self)
        code = self.room_code
        seat_index = self.seat
        # 先清空自身绑定，保证旧连接被替换时不会影响新连接。
        self.room_code = None
        self.seat = None
        self.token = None
        self.account = None

        if code is None or seat_index is None:
            return
        room = ROOMS.get(code)
        if room is None:
            return
        seat = room.seats[seat_index]
        if seat is not None and seat["ws"] is self:
            seat["ws"] = None
            seat["ready"] = False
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


ALLOWED_PAGES = {
    "index.html", "menu.html", "profile.html", "modes.html",
    "online.html", "leaderboard.html", "game.html",
    "discussions.html", "discussion.html", "admin.html", "replay.html",
}


class PageHandler(tornado.web.RequestHandler):
    def get(self, page: str) -> None:
        if page not in ALLOWED_PAGES:
            raise tornado.web.HTTPError(404)
        try:
            html = (BASE_DIR / page).read_text(encoding="utf-8")
        except OSError:
            raise tornado.web.HTTPError(404, reason=f"{page} is missing")
        self.set_header("Content-Type", "text/html; charset=utf-8")
        self.set_header("Cache-Control", "no-store, max-age=0")
        self.set_header("X-Content-Type-Options", "nosniff")
        self.finish(html)


class StaticAssetHandler(tornado.web.StaticFileHandler):
    """前端模块更新后需要立即生效：静态 CSS/JS 每次向服务端校验缓存。"""

    def set_extra_headers(self, path: str) -> None:
        self.set_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.set_header("Pragma", "no-cache")


class HealthHandler(tornado.web.RequestHandler):
    def get(self) -> None:
        self.set_header("Content-Type", "application/json; charset=utf-8")
        self.set_header("Cache-Control", "no-store")
        self.finish({
            "ok": True,
            "version": APP_VERSION,
            "rooms": len(ROOMS),
            "queued": len(MATCH_QUEUE),
            "database": "postgres" if IS_POSTGRES else "sqlite",
        })


class ApiHandler(tornado.web.RequestHandler):
    """账号相关 JSON API 的公共基类。"""

    def set_default_headers(self) -> None:
        self.set_header("Content-Type", "application/json; charset=utf-8")
        self.set_header("Cache-Control", "no-store, max-age=0")
        self.set_header("X-Content-Type-Options", "nosniff")

    def execute_api(self, action) -> None:
        try:
            status, payload = action()
            self.set_status(status)
            self.finish(payload)
        except ApiError as exc:
            self.set_status(exc.status)
            self.finish({"ok": False, "error": str(exc)})
        except Exception:  # noqa: BLE001
            logger.exception("处理账号 API 请求时出错")
            self.set_status(500)
            self.finish({"ok": False, "error": "服务器开小差了，请稍后重试。"})

    def read_json(self, max_bytes: int = MAX_API_BODY) -> dict:
        body = self.request.body
        if not body:
            return {}
        if len(body) > max_bytes:
            raise ApiError(413, "请求内容过长。")
        try:
            data = json.loads(body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "请求格式不正确。")
        if not isinstance(data, dict):
            raise ApiError(400, "请求格式不正确。")
        return data

    def account_token(self) -> str | None:
        # 自定义请求头可避开部分托管平台对 Authorization 请求头的占用。
        custom = self.request.headers.get("X-Santorini-Token", "").strip()
        if custom:
            return custom
        header = self.request.headers.get("Authorization", "")
        if header.startswith("Bearer "):
            return header[7:].strip() or None
        return None

    def require_user(self) -> dict:
        user = user_for_token(self.account_token())
        if user is None:
            raise ApiError(401, "请先登录账号。")
        return user

    def require_admin(self) -> dict:
        user = self.require_user()
        if not user.get("is_admin"):
            raise ApiError(403, "需要管理员权限。")
        return user


class RegisterHandler(ApiHandler):
    def post(self) -> None:
        def action():
            enforce_auth_rate(self.request.remote_ip)
            return register_account(self.read_json())
        self.execute_api(action)


class LoginHandler(ApiHandler):
    def post(self) -> None:
        def action():
            enforce_auth_rate(self.request.remote_ip)
            return login_account(self.read_json())
        self.execute_api(action)


class LogoutHandler(ApiHandler):
    def post(self) -> None:
        def action():
            revoke_session(self.account_token())
            return 200, {"ok": True}
        self.execute_api(action)


class DeleteAccountHandler(ApiHandler):
    def post(self) -> None:
        def action():
            enforce_auth_rate(self.request.remote_ip)
            user = self.require_user()
            data = self.read_json()
            return delete_account(user["id"], data.get("password"))
        self.execute_api(action)


class MeHandler(ApiHandler):
    def get(self) -> None:
        def action():
            user = self.require_user()
            return 200, {"ok": True, "user": public_user(user)}
        self.execute_api(action)


class LeaderboardHandler(ApiHandler):
    def get(self) -> None:
        def action():
            return 200, {
                "ok": True,
                "players": fetch_leaderboard(),
                "k": ELO_K,
                "startRating": START_RATING,
            }
        self.execute_api(action)


class StatsHandler(ApiHandler):
    def get(self) -> None:
        def action():
            token = self.account_token()
            if token:
                user_for_token(token)
            return 200, {"ok": True, **online_stats()}
        self.execute_api(action)


def admin_user_json(row) -> dict:
    return {
        "id": int(row["id"]),
        "username": row["username"],
        "rating": int(row["rating"]),
        "games": int(row["games"]),
        "wins": int(row["wins"]),
        "losses": int(row["losses"]),
        "isAdmin": bool(row["is_admin"]),
        "isBanned": bool(row["is_banned"]),
        "createdAt": int(row["created_at"]),
    }


def admin_list_users(search: str) -> list[dict]:
    term = f"%{search.strip().lower()}%"
    now = time.time()
    for user_id, last_seen in list(ONLINE_PRESENCE.items()):
        if now - last_seen > ONLINE_TTL_SECONDS:
            ONLINE_PRESENCE.pop(user_id, None)
    online_ids = {user_id for user_id, last_seen in ONLINE_PRESENCE.items() if now - last_seen <= ONLINE_TTL_SECONDS}
    with db_session() as conn:
        rows = conn.execute(
            sql_query("""
                SELECT id, username, rating, games, wins, losses, created_at, is_admin, is_banned
                FROM users
                WHERE LOWER(username) LIKE ?
                ORDER BY is_admin DESC, id ASC
                LIMIT 500
            """),
            (term,),
        ).fetchall()
    users = []
    for row in rows:
        item = admin_user_json(row)
        user_id = item["id"]
        item["isOnline"] = bool(not item["isBanned"] and user_id in online_ids)
        item["lastSeenAt"] = int(ONLINE_PRESENCE.get(user_id, 0))
        users.append(item)
    return users


def admin_set_banned(admin: dict, target_id: int, banned: object) -> tuple[int, dict]:
    if not isinstance(banned, bool):
        raise ApiError(400, "封禁参数不正确。")
    if target_id == admin["id"] and banned:
        raise ApiError(400, "请勿封禁自己的账号。")
    with db_session() as conn:
        row = conn.execute(sql_query("SELECT * FROM users WHERE id = ?"), (target_id,)).fetchone()
        if row is None:
            raise ApiError(404, "账号不存在。")
        conn.execute(
            sql_query("UPDATE users SET is_banned = ? WHERE id = ?"),
            (1 if banned else 0, target_id),
        )
        if banned:
            conn.execute(sql_query("DELETE FROM sessions WHERE user_id = ?"), (target_id,))
        updated = conn.execute(sql_query("SELECT * FROM users WHERE id = ?"), (target_id,)).fetchone()
    if banned:
        ONLINE_PRESENCE.pop(target_id, None)
        try:
            evict_account_connections(
                target_id,
                notice_type="account_banned",
                message="账号已被封禁。",
                close_code=4004,
                reason="Account banned",
                opponent_message="对手账号已被封禁，房间已关闭。",
            )
        except Exception:  # noqa: BLE001
            logger.exception("清理被封禁账号的连接失败")
    return 200, {"ok": True, "user": admin_user_json(updated)}


def admin_set_admin(admin: dict, target_id: int, make_admin: object) -> tuple[int, dict]:
    if not isinstance(make_admin, bool):
        raise ApiError(400, "管理员参数不正确。")
    if target_id == admin["id"]:
        raise ApiError(400, "请让另一位管理员调整你的管理员权限。")
    with db_session() as conn:
        row = conn.execute(sql_query("SELECT * FROM users WHERE id = ?"), (target_id,)).fetchone()
        if row is None:
            raise ApiError(404, "账号不存在。")
        conn.execute(
            sql_query("UPDATE users SET is_admin = ? WHERE id = ?"),
            (1 if make_admin else 0, target_id),
        )
        updated = conn.execute(sql_query("SELECT * FROM users WHERE id = ?"), (target_id,)).fetchone()
    return 200, {"ok": True, "user": admin_user_json(updated)}


class AdminUsersHandler(ApiHandler):
    def get(self) -> None:
        def action():
            self.require_admin()
            search = self.get_argument("search", "")
            return 200, {"ok": True, "users": admin_list_users(search)}
        self.execute_api(action)


def parse_user_id(value: str) -> int:
    try:
        user_id = int(value)
    except (TypeError, ValueError):
        raise ApiError(404, "账号不存在。")
    if user_id <= 0:
        raise ApiError(404, "账号不存在。")
    return user_id


class AdminUserActionHandler(ApiHandler):
    def post(self, user_id: str, action: str) -> None:
        def run():
            admin = self.require_admin()
            target_id = parse_user_id(user_id)
            data = self.read_json()
            if action == "ban":
                return admin_set_banned(admin, target_id, data.get("banned"))
            if action == "admin":
                return admin_set_admin(admin, target_id, data.get("admin"))
            raise ApiError(404, "未知的管理操作。")
        self.execute_api(run)


def detect_image_type(raw: bytes) -> str | None:
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    return None


def save_avatar(user: dict, data: dict) -> tuple[int, dict]:
    filename = data.get("filename")
    data_url = data.get("dataUrl")
    if not isinstance(filename, str) or not isinstance(data_url, str):
        raise ApiError(400, "请选择要上传的头像文件。")
    extension = Path(filename).suffix.lower()
    expected_mime = AVATAR_EXTENSIONS.get(extension)
    if expected_mime is None:
        raise ApiError(400, "仅支持 JPG、JPEG、PNG、WebP 图片。")
    match = re.match(r"^data:(image/[A-Za-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$", data_url.strip(), re.S)
    if match is None:
        raise ApiError(400, "图片文件格式不正确。")
    declared_mime = match.group(1).lower()
    if declared_mime == "image/jpg":
        declared_mime = "image/jpeg"
    if declared_mime != expected_mime:
        raise ApiError(400, "图片内容与文件类型不匹配。")
    try:
        raw = base64.b64decode(re.sub(r"\s+", "", match.group(2)), validate=True)
    except (binascii.Error, ValueError):
        raise ApiError(400, "图片文件格式不正确。")
    if not raw:
        raise ApiError(400, "图片文件内容为空。")
    if len(raw) > AVATAR_MAX_BYTES:
        raise ApiError(400, "头像大小需在 2 MB 以内。")
    detected_mime = detect_image_type(raw)
    if detected_mime is None or detected_mime != expected_mime:
        raise ApiError(400, "图片内容与文件类型不匹配。")
    encoded = base64.b64encode(raw).decode("ascii")
    now = int(time.time())
    with db_session() as conn:
        row = conn.execute(sql_query("SELECT id FROM users WHERE id = ?"), (user["id"],)).fetchone()
        if row is None:
            raise ApiError(404, "账号不存在。")
        conn.execute(
            sql_query("UPDATE users SET avatar_mime = ?, avatar_data = ?, avatar_updated_at = ? WHERE id = ?"),
            (detected_mime, encoded, now, user["id"]),
        )
        updated = conn.execute(sql_query("SELECT * FROM users WHERE id = ?"), (user["id"],)).fetchone()
    return 200, {"ok": True, "user": public_user(row_to_user(updated))}


class AvatarUploadHandler(ApiHandler):
    def post(self) -> None:
        def action():
            if not AVATAR_UPLOAD_ENABLED:
                raise ApiError(503, "头像上传暂时停用，请稍后再试。")
            enforce_auth_rate(self.request.remote_ip)
            user = self.require_user()
            return save_avatar(user, self.read_json(max_bytes=AVATAR_MAX_BODY_BYTES))
        self.execute_api(action)


class ConfigHandler(ApiHandler):
    def get(self) -> None:
        self.finish({"ok": True, "avatarUploadEnabled": AVATAR_UPLOAD_ENABLED})


class AvatarHandler(tornado.web.RequestHandler):
    def get(self, user_id: str) -> None:
        try:
            uid = int(user_id)
        except (TypeError, ValueError):
            raise tornado.web.HTTPError(404)
        if uid <= 0:
            raise tornado.web.HTTPError(404)
        with db_session() as conn:
            row = conn.execute(
                sql_query("SELECT avatar_mime, avatar_data FROM users WHERE id = ?"), (uid,)
            ).fetchone()
        if row is None or not row["avatar_data"]:
            raise tornado.web.HTTPError(404)
        try:
            content = base64.b64decode(row["avatar_data"], validate=True)
        except (binascii.Error, ValueError):
            raise tornado.web.HTTPError(404)
        self.set_header("Content-Type", row["avatar_mime"] or "application/octet-stream")
        self.set_header("Content-Length", str(len(content)))
        self.set_header("Cache-Control", "public, max-age=31536000, immutable")
        self.set_header("X-Content-Type-Options", "nosniff")
        self.finish(content)


def parse_replay_id(value: str) -> int:
    try:
        replay_id = int(value)
    except (TypeError, ValueError):
        raise ApiError(404, "复盘不存在或已删除。")
    if replay_id <= 0:
        raise ApiError(404, "复盘不存在或已删除。")
    return replay_id


class GameReplaysHandler(ApiHandler):
    def get(self) -> None:
        def action():
            user = self.require_user()
            return 200, {"ok": True, "replays": fetch_user_replays(user["id"])}
        self.execute_api(action)


class GameReplayDetailHandler(ApiHandler):
    def get(self, replay_id: str) -> None:
        def action():
            user = self.require_user()
            return 200, {"ok": True, "game": fetch_game_replay(parse_replay_id(replay_id), user)}
        self.execute_api(action)


def parse_discussion_id(value: str) -> int:
    try:
        discussion_id = int(value)
    except (TypeError, ValueError):
        raise ApiError(404, "讨论不存在或已删除。")
    if discussion_id <= 0:
        raise ApiError(404, "讨论不存在或已删除。")
    return discussion_id


class DiscussionsHandler(ApiHandler):
    def get(self) -> None:
        def action():
            category = self.get_argument("category", "all")
            if category != "all" and category not in DISCUSSION_CATEGORIES:
                raise ApiError(400, "讨论分区不正确。")
            sort = self.get_argument("sort", "active")
            if sort not in ("active", "new"):
                sort = "active"
            try:
                page = max(1, int(self.get_argument("page", "1")))
            except ValueError:
                page = 1
            return 200, {"ok": True, **fetch_discussions(category, sort, page)}
        self.execute_api(action)

    def post(self) -> None:
        def action():
            enforce_auth_rate(self.request.remote_ip)
            user = self.require_user()
            return create_discussion(user, self.read_json())
        self.execute_api(action)


class DiscussionDetailHandler(ApiHandler):
    def get(self, discussion_id: str) -> None:
        def action():
            return 200, {"ok": True, "discussion": fetch_discussion(parse_discussion_id(discussion_id))}
        self.execute_api(action)

    def delete(self, discussion_id: str) -> None:
        def action():
            self.require_admin()
            target_id = parse_discussion_id(discussion_id)
            with db_session() as conn:
                exists = conn.execute(
                    sql_query("SELECT id FROM discussions WHERE id = ?"), (target_id,)
                ).fetchone()
                if exists is None:
                    raise ApiError(404, "讨论不存在或已删除。")
                conn.execute(
                    sql_query("DELETE FROM discussion_replies WHERE discussion_id = ?"), (target_id,)
                )
                conn.execute(sql_query("DELETE FROM discussions WHERE id = ?"), (target_id,))
            return 200, {"ok": True, "id": target_id}
        self.execute_api(action)


class DiscussionRepliesHandler(ApiHandler):
    def post(self, discussion_id: str) -> None:
        def action():
            enforce_auth_rate(self.request.remote_ip)
            user = self.require_user()
            return create_discussion_reply(user, parse_discussion_id(discussion_id), self.read_json())
        self.execute_api(action)


def make_app() -> tornado.web.Application:
    init_db()
    cleanup_rooms()
    return tornado.web.Application(
        [
            (r"/", IndexHandler),
            (r"/(index\.html|menu\.html|profile\.html|modes\.html|online\.html|leaderboard\.html|game\.html|discussions\.html|discussion\.html|admin\.html|replay\.html)", PageHandler),
            (r"/css/(.*)", StaticAssetHandler, {"path": str(BASE_DIR / "css")}),
            (r"/js/(.*)", StaticAssetHandler, {"path": str(BASE_DIR / "js")}),
            (r"/ws", GameSocket),
            (r"/healthz", HealthHandler),
            (r"/api/register", RegisterHandler),
            (r"/api/login", LoginHandler),
            (r"/api/logout", LogoutHandler),
            (r"/api/account/delete", DeleteAccountHandler),
            (r"/api/account/avatar", AvatarUploadHandler),
            (r"/api/avatar/([0-9]+)", AvatarHandler),
            (r"/api/config", ConfigHandler),
            (r"/api/me", MeHandler),
            (r"/api/leaderboard", LeaderboardHandler),
            (r"/api/stats", StatsHandler),
            (r"/api/discussions", DiscussionsHandler),
            (r"/api/discussions/([0-9]+)", DiscussionDetailHandler),
            (r"/api/discussions/([0-9]+)/replies", DiscussionRepliesHandler),
            (r"/api/games", GameReplaysHandler),
            (r"/api/games/([0-9]+)", GameReplayDetailHandler),
            (r"/api/admin/users", AdminUsersHandler),
            (r"/api/admin/users/([0-9]+)/(ban|admin)", AdminUserActionHandler),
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
    clock_periodic = tornado.ioloop.PeriodicCallback(check_clock_timeouts, 200)
    clock_periodic.start()

    logger.info("Santorini online server listening on http://localhost:%s (bind %s)", port, host)
    try:
        tornado.ioloop.IOLoop.current().start()
    except KeyboardInterrupt:
        logger.info("Server stopped.")


if __name__ == "__main__":
    main()
