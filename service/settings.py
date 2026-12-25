"""Everything that can be changed without touching code."""
import os

from dotenv import load_dotenv

load_dotenv(override=True)

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")

# Shared with the backend (AI_SERVICE_TOKEN there too). When set, every request
# except /health must carry it. Always set it on a public deployment.
SERVICE_TOKEN = os.getenv("AI_SERVICE_TOKEN", "")

# The free tier allows 15 answers a minute per model, so a second model takes
# over when the first is out of quota or overloaded.
ANSWER_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
BACKUP_MODEL = os.getenv("GEMINI_BACKUP_MODEL", "gemini-3.1-flash-lite")

EMBED_MODEL = "gemini-embedding-001"
EMBED_DIMS = 768

# How many pieces of one repo get a vector, most used first. The rest stay
# searchable by keyword. Google's free tier allows 100 a minute and 1,000 a day,
# shared by every repo and every question. Raise this on a paid plan.
EMBED_BUDGET = int(os.getenv("EMBED_BUDGET", "200"))

STORE_PATH = os.getenv("CHROMA_PATH", "./chroma_store")
