from pathlib import Path
import os
import json
import re
from datetime import date, timedelta
from urllib import error as urllib_error
from urllib import request as urllib_request
from urllib.parse import urlencode

import time

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS
import mysql.connector
from mysql.connector import Error


BASE_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BASE_DIR.parent
load_dotenv(PROJECT_DIR / ".env")

app = Flask(__name__, static_folder=str(PROJECT_DIR), static_url_path="")
CORS(app)

MYSQL_CONFIG = {
    "host": os.getenv("MYSQL_HOST", "localhost"),
    "port": int(os.getenv("MYSQL_PORT", "3306")),
    "user": os.getenv("MYSQL_USER", "root"),
    "password": os.getenv("MYSQL_PASSWORD", ""),
    "database": os.getenv("MYSQL_DATABASE", "aurora_db"),
}
TABLE_NAME = os.getenv("MYSQL_TABLE", "spoken_texts")
CHAT_MESSAGES_TABLE = os.getenv("MYSQL_CHAT_MESSAGES_TABLE", "chat_messages")
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "").strip()
OPENROUTER_MODEL = os.getenv("OPENROUTER_MODEL", "meta-llama/llama-3.3-70b-instruct:free").strip() or "meta-llama/llama-3.3-70b-instruct:free"
OPENROUTER_SITE_URL = os.getenv("OPENROUTER_SITE_URL", "http://localhost:5000").strip() or "http://localhost:5000"
OPENROUTER_APP_NAME = os.getenv("OPENROUTER_APP_NAME", "Aurora AI Voice Assistant").strip() or "Aurora AI Voice Assistant"
OPENROUTER_SYSTEM_PROMPT = os.getenv(
    "OPENROUTER_SYSTEM_PROMPT",
    "You are Aurora, a concise futuristic voice assistant. Reply in well-structured Markdown with short sections, bullets, and clear steps when helpful. For derivations or math explanations, always use a clean step-by-step format with headings like Given, Formula, Derivation, and Final Answer. Keep answers brief enough to speak aloud, avoid rambling, and prefer direct actionable phrasing.",
).strip()
OPENROUTER_MAX_TOKENS = int(os.getenv("OPENROUTER_MAX_TOKENS", "256"))
OPENROUTER_TEMPERATURE = float(os.getenv("OPENROUTER_TEMPERATURE", "0.4"))

WEATHER_KEYWORDS = (
    "weather",
    "forecast",
    "temperature",
    "rain",
    "raining",
    "snow",
    "wind",
    "humidity",
    "climate",
)

LIVE_WEB_KEYWORDS = (
    "latest",
    "current",
    "today",
    "now",
    "real-time",
    "realtime",
    "breaking",
    "live",
    "price",
    "stock",
    "news",
    "score",
    "scores",
    "result",
    "results",
    "update",
    "updates",
)

SPORTS_KEYWORDS = (
    "ipl",
    "cricket",
    "match",
    "score",
    "scores",
    "winner",
    "won",
    "result",
    "results",
)

# Words that indicate a query/command, not a location name
QUERY_VERBS = (
    "define",
    "explain",
    "what",
    "how",
    "why",
    "when",
    "where",
    "who",
    "which",
    "tell",
    "ask",
    "show",
    "list",
    "find",
    "give",
    "help",
    "calculate",
    "compute",
    "convert",
)

# Common English words that are definitely not location names
NON_LOCATION_WORDS = (
    "hey",
    "hi",
    "hello",
    "okay",
    "ok",
    "yes",
    "no",
    "thanks",
    "thank",
    "please",
    "sorry",
    "good",
    "bad",
    "great",
    "nice",
    "cool",
    "sure",
    "maybe",
    "something",
    "anything",
    "nothing",
)


def get_connection():
    return mysql.connector.connect(**MYSQL_CONFIG)


def build_openrouter_messages(prompt, history=None):
    messages = [{"role": "system", "content": OPENROUTER_SYSTEM_PROMPT}]

    if isinstance(history, list):
        for item in history[-12:]:
            if not isinstance(item, dict):
                continue

            role = str(item.get("role", "")).strip()
            content = str(item.get("content", "")).strip()
            if role not in {"user", "assistant"} or not content:
                continue

            messages.append({"role": role, "content": content})

    messages.append({"role": "user", "content": prompt})
    return messages


def is_weather_question(message):
    lowered = message.lower()
    return any(keyword in lowered for keyword in WEATHER_KEYWORDS)


def looks_like_location_query(message):
    """Check if a message looks like a location query rather than a general question."""
    lowered = message.lower()
    first_word = lowered.split()[0].strip("?.,!") if message.split() else ""
    
    # If message starts with a query verb, it's not a location query
    if first_word in QUERY_VERBS:
        return False
    
    # If message is a common non-location word, it's not a location query
    if first_word in NON_LOCATION_WORDS:
        return False
    
    # If it has weather keywords, it's likely a location query
    if any(keyword in lowered for keyword in WEATHER_KEYWORDS):
        return True
    
    # If it's a single word and doesn't look like a common word, it could be a location
    if len(message.split()) == 1:
        return True
    
    return False


def is_weather_question(message):
    lowered = message.lower()
    return any(keyword in lowered for keyword in WEATHER_KEYWORDS)


def is_live_web_question(message):
    lowered = message.lower()
    return any(keyword in lowered for keyword in LIVE_WEB_KEYWORDS)


def is_sports_question(message):
    lowered = message.lower()
    return any(keyword in lowered for keyword in SPORTS_KEYWORDS)


def is_weather_follow_up(message, history=None):
    if len(message.split()) > 4:
        return False

    if is_weather_question(message):
        return True
    
    # Only treat as weather follow-up if message looks like a location query
    if not looks_like_location_query(message):
        return False

    if not isinstance(history, list):
        return False

    for item in reversed(history[-6:]):
        if not isinstance(item, dict):
            continue
        role = str(item.get("role", "")).strip()
        content = str(item.get("content", "")).strip().lower()
        if role == "assistant" and ("weather" in content or "city or location" in content or "tell me the city" in content):
            return True
        if role == "assistant":
            break
    return False


def extract_location(message):
    patterns = [
        r"\b(?:in|for|at|near)\s+([A-Za-z][A-Za-z\s.'-]{1,60})",
        r"\bweather\s+in\s+([A-Za-z][A-Za-z\s.'-]{1,60})",
        r"\bforecast\s+for\s+([A-Za-z][A-Za-z\s.'-]{1,60})",
    ]
    trailing_phrases = (
        " right now",
        " now",
        " currently",
        " at the moment",
        " today",
        " tomorrow",
    )
    for pattern in patterns:
        match = re.search(pattern, message, flags=re.IGNORECASE)
        if match:
            location = match.group(1).strip().strip("?.,!")
            lowered = location.lower()
            for phrase in trailing_phrases:
                if lowered.endswith(phrase):
                    location = location[: -len(phrase)].strip().strip("?.,!")
                    lowered = location.lower()
            # Avoid matching generic words as locations.
            if location.lower() not in {"tomorrow", "today", "now", "me", "here"}:
                return location
    return ""


def weather_code_to_text(code):
    mapping = {
        0: "clear sky",
        1: "mostly clear",
        2: "partly cloudy",
        3: "overcast",
        45: "fog",
        48: "freezing fog",
        51: "light drizzle",
        53: "moderate drizzle",
        55: "dense drizzle",
        61: "light rain",
        63: "moderate rain",
        65: "heavy rain",
        71: "light snow",
        73: "moderate snow",
        75: "heavy snow",
        80: "rain showers",
        81: "heavy rain showers",
        82: "violent rain showers",
        95: "thunderstorm",
        96: "thunderstorm with hail",
        99: "thunderstorm with heavy hail",
    }
    return mapping.get(int(code), f"weather code {code}")


def fetch_weather_forecast(location, target_day="tomorrow"):
    geo_url = "https://geocoding-api.open-meteo.com/v1/search?" + urlencode(
        {"name": location, "count": 1, "language": "en", "format": "json"}
    )
    with urllib_request.urlopen(geo_url, timeout=20) as response:
        geo_data = json.loads(response.read().decode("utf-8"))

    results = geo_data.get("results") or []
    if not results:
        nominatim_url = "https://nominatim.openstreetmap.org/search?" + urlencode(
            {"q": location, "format": "jsonv2", "limit": 1, "addressdetails": 1}
        )
        request = urllib_request.Request(
            nominatim_url,
            headers={"User-Agent": "AuroraAI/1.0 (weather lookup)"},
        )
        with urllib_request.urlopen(request, timeout=20) as response:
            nominatim_data = json.loads(response.read().decode("utf-8"))

        if nominatim_data:
            first = nominatim_data[0]
            lat = first.get("lat")
            lon = first.get("lon")
            if lat is not None and lon is not None:
                results = [
                    {
                        "name": first.get("name") or location,
                        "admin1": (first.get("address") or {}).get("state") or (first.get("address") or {}).get("county"),
                        "country": (first.get("address") or {}).get("country"),
                        "latitude": float(lat),
                        "longitude": float(lon),
                    }
                ]

    if not results:
        return None, f"I couldn't find a location named '{location}'. Please try a more specific city or region."

    place = results[0]
    latitude = place.get("latitude")
    longitude = place.get("longitude")
    if latitude is None or longitude is None:
        return None, f"I couldn't get coordinates for '{location}'."

    forecast_url = "https://api.open-meteo.com/v1/forecast?" + urlencode(
        {
            "latitude": latitude,
            "longitude": longitude,
            "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum,weathercode,windspeed_10m_max",
            "timezone": "auto",
        }
    )
    with urllib_request.urlopen(forecast_url, timeout=20) as response:
        forecast_data = json.loads(response.read().decode("utf-8"))

    daily = forecast_data.get("daily") or {}
    times = daily.get("time") or []
    if not times:
        return None, f"I couldn't get a forecast for '{location}'."

    if target_day == "tomorrow":
        target_date = (date.today() + timedelta(days=1)).isoformat()
    else:
        target_date = date.today().isoformat()

    if target_date not in times:
        target_date = times[0]

    index = times.index(target_date)
    temp_max = daily.get("temperature_2m_max", [None])[index]
    temp_min = daily.get("temperature_2m_min", [None])[index]
    precipitation = daily.get("precipitation_sum", [None])[index]
    wind = daily.get("windspeed_10m_max", [None])[index]
    weather_code = daily.get("weathercode", [None])[index]
    condition = weather_code_to_text(weather_code) if weather_code is not None else "weather data"

    title = place.get("name") or location
    admin = place.get("admin1")
    country = place.get("country")
    place_line = title
    if admin:
        place_line += f", {admin}"
    if country:
        place_line += f", {country}"

    return {
        "location": place_line,
        "date": target_date,
        "condition": condition,
        "temp_max": temp_max,
        "temp_min": temp_min,
        "precipitation": precipitation,
        "wind": wind,
    }, None


def format_weather_reply(weather_data):
    parts = [
        f"Weather for {weather_data['location']} on {weather_data['date']}: {weather_data['condition']}.",
    ]
    if weather_data.get("temp_max") is not None and weather_data.get("temp_min") is not None:
        parts.append(
            f"High {weather_data['temp_max']}°C, low {weather_data['temp_min']}°C."
        )
    if weather_data.get("precipitation") is not None:
        parts.append(f"Rainfall: {weather_data['precipitation']} mm.")
    if weather_data.get("wind") is not None:
        parts.append(f"Max wind: {weather_data['wind']} km/h.")
    return " ".join(parts)


def fetch_web_search_results(query, max_results=5):
    normalized_query = " ".join(str(query or "").split())
    search_variants = [
        normalized_query,
        normalized_query.rstrip("?!."),
    ]
    collected = []

    for variant in search_variants:
        collected = _fetch_duckduckgo_html_results(variant, max_results=max_results)
        if collected:
            return collected

        collected = _fetch_duckduckgo_instant_answer_results(variant, max_results=max_results)
        if collected:
            return collected

    return []


def _fetch_duckduckgo_html_results(query, max_results=5):
    search_url = "https://html.duckduckgo.com/html/?" + urlencode({"q": query})
    request = urllib_request.Request(
        search_url,
        headers={"User-Agent": "Mozilla/5.0 (AuroraAI Web Search)"},
    )

    with urllib_request.urlopen(request, timeout=20) as response:
        html = response.read().decode("utf-8", errors="replace")

    results = []
    # Parse the broad result container first, then fall back to anchor/snippet extraction.
    container_matches = re.findall(
        r'<div class="result[^"]*?">(.*?)</div>\s*</div>',
        html,
        flags=re.DOTALL,
    )
    blocks = container_matches if container_matches else [html]

    for block in blocks:
        title_match = re.search(
            r'<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>',
            block,
            flags=re.DOTALL,
        )
        snippet_match = re.search(
            r'class="result__snippet"[^>]*>(.*?)</[a-z]+>',
            block,
            flags=re.DOTALL,
        )
        body_match = re.search(r'class="result__body"[^>]*>(.*?)</div>\s*</div>', block, flags=re.DOTALL)

        url = title_match.group(1) if title_match else ""
        title = title_match.group(2) if title_match else ""
        snippet = snippet_match.group(1) if snippet_match else ""

        if body_match and not snippet:
            body_text = re.sub(r"<.*?>", " ", body_match.group(1))
            snippet = body_text

        title = html_unescape(re.sub(r"<.*?>", "", title)).strip()
        snippet = html_unescape(re.sub(r"<.*?>", "", snippet)).strip()

        if title or snippet:
            results.append({"title": title, "snippet": snippet, "url": url})
        if len(results) >= max_results:
            break

    return results


def _fetch_duckduckgo_instant_answer_results(query, max_results=5):
    api_url = "https://api.duckduckgo.com/?" + urlencode(
        {
            "q": query,
            "format": "json",
            "no_html": 1,
            "skip_disambig": 1,
        }
    )
    request = urllib_request.Request(
        api_url,
        headers={"User-Agent": "Mozilla/5.0 (AuroraAI Web Search)"},
    )
    with urllib_request.urlopen(request, timeout=20) as response:
        data = json.loads(response.read().decode("utf-8", errors="replace"))

    results = []
    abstract_text = (data.get("AbstractText") or "").strip()
    abstract_url = (data.get("AbstractURL") or "").strip()
    heading = (data.get("Heading") or "").strip()

    if abstract_text or heading:
        results.append(
            {
                "title": heading or query,
                "snippet": abstract_text or heading,
                "url": abstract_url,
            }
        )

    def walk_topics(topics):
        for item in topics:
            if len(results) >= max_results:
                return
            if isinstance(item, dict):
                if item.get("Text"):
                    results.append(
                        {
                            "title": item.get("Text", ""),
                            "snippet": item.get("Text", ""),
                            "url": item.get("FirstURL", ""),
                        }
                    )
                elif item.get("Topics"):
                    walk_topics(item.get("Topics") or [])

    walk_topics(data.get("RelatedTopics") or [])
    return results[:max_results]


def html_unescape(value):
    return (
        value.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", '"')
        .replace("&#039;", "'")
        .replace("&#39;", "'")
    )


def rewrite_sports_search_query(message):
    lowered = message.lower().strip()
    if "ipl" in lowered and ("today" in lowered or "today's" in lowered or "todays" in lowered or "tonight" in lowered):
        return "today IPL match result winner score"
    if "ipl" in lowered and ("who won" in lowered or "winner" in lowered or "won" in lowered):
        return "IPL today match winner result"
    return message


def build_live_search_context(query, results):
    lines = [f"Live web search results for: {query}"]
    for index, result in enumerate(results, start=1):
        title = result.get("title") or "Untitled result"
        snippet = result.get("snippet") or "No snippet available."
        url = result.get("url") or ""
        lines.append(f"{index}. {title}")
        lines.append(f"   Snippet: {snippet}")
        if url:
            lines.append(f"   Source: {url}")
    return "\n".join(lines)


def get_live_web_answer(message, history=None):
    query = rewrite_sports_search_query(message) if is_sports_question(message) else message
    results = fetch_web_search_results(query)
    if not results:
        return None, "I couldn't find fresh web results for that question right now."

    live_context = build_live_search_context(message, results)
    live_prompt = (
        "Answer the user's question using the live web results below. "
        "If the results are incomplete or conflicting, say so clearly. "
        "Keep the answer concise, factual, and easy to speak aloud.\n\n"
        f"{live_context}\n\nUser question: {message}"
    )
    response, error = call_openrouter(live_prompt, history)
    if error is not None:
        return None, error[0] if isinstance(error, tuple) else error
    return response, None


def call_openrouter(prompt, history=None):
    if not OPENROUTER_API_KEY:
        return None, ("OpenRouter API key is missing. Set OPENROUTER_API_KEY in .env.", 500)

    payload = {
        "model": OPENROUTER_MODEL,
        "messages": build_openrouter_messages(prompt, history),
        "max_tokens": OPENROUTER_MAX_TOKENS,
        "temperature": OPENROUTER_TEMPERATURE,
    }

    request = urllib_request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {OPENROUTER_API_KEY}",
            "HTTP-Referer": OPENROUTER_SITE_URL,
            "X-Title": OPENROUTER_APP_NAME,
        },
        method="POST",
    )

    max_retries = 3
    backoff = 1
    data = None
    for attempt in range(1, max_retries + 1):
        try:
            with urllib_request.urlopen(request, timeout=60) as response:
                raw_body = response.read().decode("utf-8")
                data = json.loads(raw_body)
            break
        except urllib_error.HTTPError as exc:
            try:
                error_body = exc.read().decode("utf-8", errors="replace")
            except Exception:
                error_body = ""
            code = getattr(exc, 'code', None)
            # Handle rate limit (429) with backoff/retry
            if code == 429 and attempt < max_retries:
                # Honor Retry-After header when provided
                retry_after = 0
                try:
                    retry_after = int(exc.headers.get('Retry-After') or 0)
                except Exception:
                    retry_after = 0
                wait = retry_after or backoff
                app.logger.warning(f"OpenRouter rate limited (429). Retry {attempt}/{max_retries} after {wait}s.")
                time.sleep(wait)
                backoff *= 2
                continue
            return None, (
                f"OpenRouter request failed with status {code}.",
                code or 502,
                error_body,
            )
        except Exception as exc:  # noqa: BLE001 - surface exact backend failure to the client
            if attempt < max_retries:
                app.logger.warning(f"OpenRouter request error: {exc}. Retry {attempt}/{max_retries} after {backoff}s.")
                time.sleep(backoff)
                backoff *= 2
                continue
            return None, (f"OpenRouter request failed: {exc}", 502)

    assistant_message = (
        data.get("choices", [{}])[0].get("message", {}).get("content")
        if isinstance(data, dict)
        else ""
    )
    if not assistant_message:
        assistant_message = "I could not generate a response."

    return {
        "reply": assistant_message,
        "model": OPENROUTER_MODEL,
        "raw": data,
    }, None


def ensure_database_exists():
    config = MYSQL_CONFIG.copy()
    db_name = config.pop("database")
    connection = mysql.connector.connect(**config)
    cursor = connection.cursor()
    cursor.execute(f"CREATE DATABASE IF NOT EXISTS `{db_name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;")
    connection.commit()
    cursor.close()
    connection.close()


def ensure_table_exists():
    ensure_database_exists()
    connection = get_connection()
    cursor = connection.cursor()
    # Create spoken_texts table
    cursor.execute(
        f"""
        CREATE TABLE IF NOT EXISTS `{TABLE_NAME}` (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            text LONGTEXT NOT NULL,
            response LONGTEXT,
            source VARCHAR(64) NOT NULL DEFAULT 'speech_recognition',
            language VARCHAR(32) NOT NULL DEFAULT 'en-US',
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """
    )
    # Add response column if it doesn't exist (for existing tables)
    try:
        cursor.execute(f"ALTER TABLE `{TABLE_NAME}` ADD COLUMN response LONGTEXT;")
    except:
        pass  # Column already exists
    
    # Create chat_messages table
    cursor.execute(
        f"""
        CREATE TABLE IF NOT EXISTS `{CHAT_MESSAGES_TABLE}` (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            conversation_id VARCHAR(64) NOT NULL,
            user_message LONGTEXT NOT NULL,
            ai_response LONGTEXT NOT NULL,
            model VARCHAR(128) DEFAULT '',
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_conversation (conversation_id),
            INDEX idx_created_at (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """
    )
    connection.commit()
    cursor.close()
    connection.close()


@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.get("/api/health")
def health_check():
    return jsonify(status="ok")


@app.post("/api/speech-transcripts")
def save_speech_transcript():
    payload = request.get_json(silent=True) or {}
    text = (payload.get("text") or "").strip()
    response = (payload.get("response") or "").strip()
    source = (payload.get("source") or "speech_recognition").strip() or "speech_recognition"
    language = (payload.get("language") or "en-US").strip() or "en-US"

    if not text:
        return jsonify(error="text is required"), 400

    try:
        connection = get_connection()
        cursor = connection.cursor()
        cursor.execute(
            f"INSERT INTO `{TABLE_NAME}` (text, response, source, language) VALUES (%s, %s, %s, %s)",
            (text, response if response else None, source, language),
        )
        connection.commit()
        transcript_id = cursor.lastrowid
        cursor.close()
        connection.close()
    except Error as error:
        app.logger.exception("Failed to store speech transcript")
        return jsonify(error="failed to store speech transcript", details=str(error)), 500

    return jsonify(ok=True, id=transcript_id, text=text), 201


@app.post("/api/chat")
def chat():
    payload = request.get_json(silent=True) or {}
    message = (payload.get("message") or "").strip()
    history = payload.get("history") or []

    if not message:
        return jsonify(error="message is required"), 400

    if is_weather_follow_up(message, history) or is_weather_question(message):
        location = extract_location(message)
        if not location and len(message.split()) <= 4 and looks_like_location_query(message):
            location = message.strip().strip("?.,!")
        if not location:
            return jsonify(
                ok=True,
                reply="For live weather, tell me the city or location you want me to check.",
                model="live-weather",
                raw={"type": "clarification_needed"},
            )

        lowered_message = message.lower()
        target_day = "tomorrow" if "tomorrow" in lowered_message else "today"
        if any(token in lowered_message for token in ("right now", "currently", "now", "current")):
            target_day = "today"
        weather_data, weather_error = fetch_weather_forecast(location, target_day=target_day)
        if weather_error is not None:
            return jsonify(error=weather_error), 400

        reply = format_weather_reply(weather_data)
        return jsonify(ok=True, reply=reply, model="live-weather", raw=weather_data)

    if is_live_web_question(message):
        response, error = get_live_web_answer(message, history)
        if error is not None:
            body = {"error": error if isinstance(error, str) else str(error)}
            return jsonify(body), 400
        return jsonify(ok=True, **response)

    response, error = call_openrouter(message, history)
    if error is not None:
        message_text = error[0]
        status_code = error[1]
        details = error[2] if len(error) > 2 else None
        body = {"error": message_text}
        if details:
            body["details"] = details
        return jsonify(body), status_code

    return jsonify(ok=True, **response)


@app.post("/api/chat-save")
def save_chat_message():
    """Store a complete user-AI message exchange to the database."""
    payload = request.get_json(silent=True) or {}
    conversation_id = (payload.get("conversation_id") or "").strip()
    user_message = (payload.get("user_message") or "").strip()
    ai_response = (payload.get("ai_response") or "").strip()
    model = (payload.get("model") or "").strip()

    if not conversation_id or not user_message or not ai_response:
        return jsonify(error="conversation_id, user_message, and ai_response are required"), 400

    try:
        connection = get_connection()
        cursor = connection.cursor()
        cursor.execute(
            f"""
            INSERT INTO `{CHAT_MESSAGES_TABLE}` 
            (conversation_id, user_message, ai_response, model) 
            VALUES (%s, %s, %s, %s)
            """,
            (conversation_id, user_message, ai_response, model),
        )
        connection.commit()
        message_id = cursor.lastrowid
        cursor.close()
        connection.close()
    except Error as error:
        app.logger.exception("Failed to store chat message")
        return jsonify(error="failed to store chat message", details=str(error)), 500

    return jsonify(ok=True, id=message_id), 201


@app.get("/api/chat-history")
def get_chat_history():
    """Retrieve all chat history from the database, ordered by creation time, with date grouping."""
    try:
        connection = get_connection()
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            f"""
            SELECT id, conversation_id, user_message, ai_response, model, created_at
            FROM `{CHAT_MESSAGES_TABLE}`
            ORDER BY created_at DESC
            LIMIT 1000
            """
        )
        rows = cursor.fetchall()
        cursor.close()
        connection.close()

        # Format the response with date grouping info
        from datetime import datetime as dt
        today = date.today()
        history = []
        
        for row in rows:
            created_at = row["created_at"]
            if created_at:
                created_date = created_at.date()
                # Determine date label
                if created_date == today:
                    date_label = "Today"
                elif created_date == today - timedelta(days=1):
                    date_label = "Yesterday"
                else:
                    date_label = created_date.strftime("%B %d, %Y")
                iso_str = created_at.isoformat()
            else:
                date_label = "Unknown"
                iso_str = None
            
            history.append({
                "id": row["id"],
                "conversation_id": row["conversation_id"],
                "user_message": row["user_message"],
                "ai_response": row["ai_response"],
                "model": row["model"],
                "created_at": iso_str,
                "date_group": date_label,
                "date_key": created_at.date().isoformat() if created_at else "unknown",
            })

        return jsonify(ok=True, history=history)
    except Error as error:
        app.logger.exception("Failed to retrieve chat history")
        return jsonify(error="failed to retrieve chat history", details=str(error)), 500


@app.delete("/api/chat-history")
def clear_chat_history():
    """Delete all stored chat exchanges from the database."""
    try:
        connection = get_connection()
        cursor = connection.cursor()
        cursor.execute(f"DELETE FROM `{CHAT_MESSAGES_TABLE}`")
        connection.commit()
        deleted = cursor.rowcount
        cursor.close()
        connection.close()
    except Error as error:
        app.logger.exception("Failed to clear chat history")
        return jsonify(error="failed to clear chat history", details=str(error)), 500

    return jsonify(ok=True, deleted=deleted)


if __name__ == "__main__":
    ensure_table_exists()
    app.run(host="0.0.0.0", port=int(os.getenv("FLASK_PORT", "5000")), debug=os.getenv("FLASK_DEBUG", "1") == "1")
