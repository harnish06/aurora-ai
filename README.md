# Aurora AI Voice Assistant

A full-stack intelligent voice assistant with speech recognition, AI-powered responses, weather data integration, and live web search capabilities.

## 🚀 Features

- **Voice Recognition**: Real-time speech-to-text using Web Speech API
- **AI Chat**: Intelligent responses powered by OpenRouter LLM
- **Weather Forecasts**: Live weather data via Open-Meteo API with automatic location detection
- **Live Web Search**: Real-time information retrieval via DuckDuckGo
- **Text-to-Speech**: Natural voice synthesis for assistant responses
- **Chat History**: Persistent conversation storage with MySQL
- **Glassmorphism UI**: Modern, responsive dark-theme interface
- **Multi-turn Conversations**: Context-aware responses with conversation history

## 🛠️ Tech Stack

### Frontend
- **HTML5** — Semantic markup and structure
- **CSS3** — Glassmorphism design, responsive grid layout, animations
- **JavaScript (Vanilla)** — Web Speech API, Fetch API, localStorage management

### Backend
- **Python 3** with Flask 3.0.3
- **Flask-CORS** for cross-origin requests
- **MySQL 8.0+** with InnoDB engine

### External APIs
- **OpenRouter** — LLM chat completions (GPT, Llama, etc.)
- **Open-Meteo** — Weather forecasting
- **Nominatim** — Geocoding fallback for location resolution
- **DuckDuckGo** — Live web search results

## 📋 Prerequisites

- Python 3.8+
- Node.js (optional, for local testing)
- MySQL Server 8.0+
- GitHub account (for deployment)

## 📦 Installation

### 1. Clone the Repository
```bash
git clone https://github.com/YOUR_USERNAME/aurora-ai.git
cd aurora-ai
```

### 2. Set Up Backend Environment

Create a Python virtual environment:
```bash
python -m venv .venv
.venv\Scripts\activate  # Windows
source .venv/bin/activate  # Linux/Mac
```

Install dependencies:
```bash
pip install -r requirements.txt
```

### 3. Configure Environment Variables

Create a `.env` file in the project root:
```env
# MySQL Configuration
MYSQL_HOST=localhost
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=your_db_password
MYSQL_DATABASE=aurora_db
MYSQL_TABLE=spoken_texts

# Flask Configuration
FLASK_PORT=5000
FLASK_DEBUG=1

# OpenRouter Configuration
OPENROUTER_API_KEY=your_openrouter_api_key
OPENROUTER_MODEL=openai/gpt-oss-120b:free
OPENROUTER_SITE_URL=http://localhost:5000
OPENROUTER_APP_NAME=Aurora AI Voice Assistant
OPENROUTER_SYSTEM_PROMPT=You are Aurora, a concise futuristic AI voice assistant...
OPENROUTER_MAX_TOKENS=256
OPENROUTER_TEMPERATURE=0.4
```

**Get API Keys:**
- OpenRouter: https://openrouter.ai/keys

### 4. Database Setup

The backend automatically creates the MySQL database and tables on first run. Ensure MySQL is running:
```bash
mysql -u root -p
```

## 🚀 Running the Application

### Start Backend Server
```bash
python backend/app.py
```
Server runs on `http://localhost:5000`

### Open Frontend
Open `index.html` in your browser or serve it:
```bash
# Using Python
python -m http.server 8000

# Using Node.js http-server
npx http-server
```

Access the app at `http://localhost:8000`

## 📡 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/chat` | Main chat endpoint (weather, web search, or LLM) |
| `POST` | `/api/speech-transcripts` | Save speech recognition results |
| `POST` | `/api/chat-save` | Store user-AI message pairs |
| `GET` | `/api/chat-history` | Retrieve all chat history |
| `DELETE` | `/api/chat-history` | Clear all chat history |

## 🏗️ Architecture

```
User Input (Speech/Text)
         ↓
   Web Interface
         ↓
   Backend Router
    /    |    \
   /     |     \
Weather  Web   LLM
Service  Search Service
   \     |     /
    \    |    /
      Response
         ↓
Text-to-Speech
         ↓
      Output
```

## 📊 Database Schema

### `chat_messages` Table
```sql
- id (BIGINT): Unique message ID
- conversation_id (VARCHAR): Session identifier
- user_message (LONGTEXT): User input
- ai_response (LONGTEXT): Assistant response
- model (VARCHAR): Model used for response
- created_at (TIMESTAMP): Creation timestamp
```

### `spoken_texts` Table
```sql
- id (BIGINT): Unique transcript ID
- text (LONGTEXT): Speech recognition result
- response (LONGTEXT): AI response
- source (VARCHAR): Input source (speech_recognition, etc.)
- language (VARCHAR): Language code (en-US, etc.)
- created_at (TIMESTAMP): Creation timestamp
```

## 🎯 Usage Examples

### Weather Query
"What's the weather in London tomorrow?"

### Live Web Search
"What's the latest IPL match score?"

### General AI Chat
"Explain quantum computing in simple terms"

## 🔒 Security

- `.env` file is git-ignored (never committed to version control)
- API keys stored securely in environment variables
- CORS configured for specific origins
- MySQL InnoDB for transaction safety
- Input sanitization on backend

## 🚀 Future Enhancements

- Multi-language support
- Voice assistant customization
- Advanced NLP intent classification
- Integration with calendar/task management
- Mobile app (React Native)
- Real-time notifications
- User authentication & personalization
- Advanced analytics dashboard

## 📝 Project Structure

```
aurora-ai/
├── index.html          # Main frontend UI
├── script.js           # Client-side logic
├── style.css           # Styling
├── requirements.txt    # Python dependencies
├── README.md           # Project documentation
├── .env                # Environment variables (git-ignored)
├── .gitignore          # Git ignore rules
├── backend/
│   ├── app.py          # Flask backend
│   └── __pycache__/    # Python cache
└── .venv/              # Virtual environment
```

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit changes (`git commit -m 'Add amazing feature'`)
4. Push to branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License — see the LICENSE file for details.

## 💬 Support

For issues or questions:
- Open an issue on GitHub
- Check documentation in the `/docs` folder
- Review API documentation

## 🙏 Acknowledgments

- OpenRouter for LLM services
- Open-Meteo for weather data
- DuckDuckGo for web search
- Web Speech API for voice capabilities

---

**Made with ❤️ by Aurora AI Team**
