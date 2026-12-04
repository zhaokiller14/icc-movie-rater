# ICC Movie Rater

Real-time collaborative movie rating application for **Insat Célèbre le Cinéma (ICC) 8th Edition** short film festival. Attendees authenticate with codes and rate films live during screenings, with instant aggregated results for administrators.

## 🎬 Features

- **Live Rating**: Submit 1-5 star ratings during film screenings
- **Real-time Updates**: WebSocket-powered average ratings and participation metrics
- **User Authentication**: Code-based access control
- **Admin Controls**: Select films, manage rating sessions, view analytics
- **Duplicate Prevention**: Single rating per user per film
- **Responsive UI**: Works on desktop and mobile

## 🛠️ Tech Stack

- **Backend**: NestJS + PostgreSQL + TypeORM + Socket.io
- **Frontend**: Angular 18 + Tailwind CSS + RxJS + Socket.io-client
- **Deployment**: AWS (Amplify Hosting for the frontend, EC2 + nginx + pm2 for the backend), Supabase Postgres

## 📋 Prerequisites

- Node.js v18+
- npm v9+
- PostgreSQL v12+

## 🚀 Installation & Setup

### Backend Setup
```bash
cd backend
npm install
npm run start:dev
```
Backend runs on `http://localhost:3000`

### Frontend Setup
```bash
cd frontend
npm install
npm run build  # or `ng serve` for development
```
Frontend runs on `http://localhost:4200`

### Environment Variables

**Backend** (create `.env` or set in process.env):
```
DATABASE_URL=postgresql://user:password@localhost:5432/icc_movie_rater
PORT=3000
```

**Frontend** (`src/app/environment/environment.ts`):
```typescript
export const environment = { apiUrl: 'http://localhost:3000' };
```

## 📁 Project Structure

```
backend/
├── src/
│   ├── main.ts, app.module.ts
│   ├── admin/              # Session management
│   ├── movies/             # Film CRUD & current selection
│   ├── ratings/            # Rating submission & analytics
│   ├── users/              # Code generation & validation
│   └── events/             # WebSocket gateway

frontend/
├── src/
│   ├── main.ts, index.html
│   ├── app/
│   │   ├── welcome/        # Login page
│   │   ├── rating/         # Voting interface
│   │   ├── admin/          # Admin dashboard
│   │   ├── services/       # API & Socket services
│   │   └── auth.guard.ts
│   └── public/posters/     # Film poster images
```

## 🔄 Application Flow

1. **Admin** initializes app and generates user codes
2. **Attendees** authenticate with codes
3. **Admin** selects a film and starts rating session (broadcast via WebSocket)
4. **Users** submit ratings (1-5 stars)
5. **Backend** calculates and broadcasts real-time averages
6. **All clients** receive live updates
7. **Admin** ends session when screening concludes

## 🔌 API Endpoints

```
GET    /health                         # Health check
GET    /status, /stats                 # App status & statistics

GET    /movies                         # List all films
GET    /movies/current                 # Get current screening
POST   /admin/select-movie/:id         # Set current film

POST   /ratings/:movieId               # Submit rating
GET    /ratings/number/:movieId        # Rating count for film
GET    /admin/averages                 # All averages

GET    /users/is-valid/:code           # Validate user code
GET    /users/is-admin/:code           # Check admin status
GET    /users/rated-movies/:code       # Get user's rated films

POST   /admin/start-rating-session/:id # Start session
POST   /admin/idle                     # Stop session
GET    /admin/is-active                # Check session status
```

## 🔌 WebSocket Events

**Server Broadcasts:**
- `movieSelected` - Film selected for screening
- `startRatingSession` - Rating session started
- `idle` - Rating session ended
- `ratingUpdate` - New rating received, average updated
- `ratingCountUpdate` - Rating count changed

## 🧪 Testing

```bash
cd backend
npm run test              # Unit tests
npm run test:watch       # Watch mode
npm run test:e2e         # E2E tests

cd frontend
npm test                 # Unit tests
```

### Load test (a simulated screening night)

`loadtest/event_load_test.py` logs in N attendees with real codes, keeps a
Socket.io connection open for each, and runs films through select → rating open →
idle while every "phone" resyncs and votes like the app does. It uses its own
`LOADTEST …` films, so real results aren't touched. All traffic comes from one IP,
which is the worst case for the per-IP rate limits.

```bash
python -m venv loadtest/.venv
loadtest/.venv/Scripts/pip install -r loadtest/requirements.txt     # Windows (bin/ on Linux/macOS)
# PowerShell: $env:ICC_ADMIN_CODE="XXXXXX"   bash: export ICC_ADMIN_CODE=XXXXXX
loadtest/.venv/Scripts/python loadtest/event_load_test.py --api https://api.cineradio.tn --users 300
# then remove the test films/ratings and reset the codes it used:
node loadtest/cleanup_load_test.js <CLEANUP_FILMS printed by the test> loadtest/last_run_codes.txt
```

Don't run it during the event.

## 📊 Database Schema

**Movie**: id, title, isCurrent  
**Rating**: id, movieId, userCode, value (1-5)  
**UserCode**: id, code (unique), isAdmin, ratedMovies[]

## 🔐 Security

- Code-based authentication (no passwords)
- CORS restricted to frontend domain
- Admin flag distinguishes admin users
- Input validation with class-validator
- Duplicate rating prevention

## ☁️ Deployment (AWS)

- **Frontend**: AWS Amplify Hosting, connected to this GitHub repo (monorepo, app root `frontend`). Build settings are in [`amplify.yml`](amplify.yml); every push to the connected branch redeploys. Add a rewrite rule in Amplify (Hosting → Rewrites and redirects) so Angular routes work: source `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp)$)([^.]+$)/>`, target `/index.html`, type `200 (Rewrite)`.
- **Backend**: one EC2 instance (Ubuntu 24.04, eu-west-1 next to the Supabase DB) running nginx → pm2 → NestJS, with a Let's Encrypt certificate for the `api.` subdomain.
  - First-time setup: `bash deploy/aws/setup-server.sh <api-domain> <frontend-url> <email> [branch]`
  - Redeploy after pushing: `bash ~/icc-movie-rater/deploy/aws/deploy.sh`
  - Logs: `pm2 logs icc-backend` · Config: `~/icc-movie-rater/backend/.env` (then `pm2 reload icc-backend`)
- **Production URLs**: backend address in `frontend/src/app/environment/environment.prod.ts`; frontend address in `FRONTEND_URL` in the server's `backend/.env`.

## 📝 Development

```bash
npm run format    # Format code with Prettier
npm run lint      # ESLint with auto-fix
npm run build     # Build for production
```

Debugging: Use `npm run start:debug` for backend; Chrome DevTools for frontend.

---

**Version**: 1.0.0 | **Event**: ICC 8th Edition | **Updated**: December 2026
