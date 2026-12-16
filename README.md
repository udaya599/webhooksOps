# WebhookOps – Intelligent Webhook Delivery and Recovery Platform

WebhookOps is a webhook management and delivery platform designed to receive events, route them to registered endpoints, and reliably deliver them with retry and recovery mechanisms.

It provides endpoint management, event ingestion, delivery monitoring, automatic retries, and manual replay of failed deliveries.

## Features

### Authentication and Security
- User registration and login using JWT authentication.
- Password hashing using bcrypt.
- Protected API routes.
- HTTP security headers using Helmet.
- Rate limiting for API protection.
- Encrypted webhook signing secrets.
- SSRF protection to prevent unsafe webhook destinations.

### Webhook Endpoint Management
- Create, view, update, and delete webhook endpoints.
- Owner-based endpoint access control.
- Endpoint quota management.
- Support for enabling and disabling endpoints.
- Immutable endpoint configuration versions.

### Event Ingestion
- Receive events through an authenticated API.
- Idempotency-key support to prevent duplicate event processing.
- Route events to matching webhook endpoints.
- Capture endpoint configuration snapshots for consistent delivery.

### Delivery and Recovery
- Background webhook delivery worker.
- HMAC SHA-256 request signatures.
- Automatic retries with exponential backoff.
- HTTP response classification.
- Maximum retry-attempt enforcement.
- Delivery lease management to prevent concurrent processing.
- Dead-letter handling for exhausted deliveries.
- Manual replay of failed and dead-letter deliveries.

### Monitoring Dashboard
- View registered webhook endpoints.
- Monitor received events.
- Track delivery statuses.
- View delivery attempts and response information.
- Manually replay eligible failed deliveries.

## Technology Stack

**Frontend**
- React
- Vite
- JavaScript
- CSS

**Backend**
- Node.js
- Express.js
- MongoDB
- Mongoose
- JWT
- bcryptjs

**Security and Reliability**
- Helmet
- express-rate-limit
- HMAC SHA-256
- Encrypted endpoint secrets
- Idempotency handling
- Retry and lease management

## Project Structure

```text
WebhookOps/
├── client/
│   └── src/
│       ├── components/
│       ├── context/
│       ├── features/
│       ├── hooks/
│       ├── layouts/
│       ├── pages/
│       ├── services/
│       └── utils/
│
├── server/
│   ├── config/
│   ├── controllers/
│   ├── helpers/
│   ├── middleware/
│   ├── migrations/
│   ├── models/
│   ├── routes/
│   ├── services/
│   ├── test/
│   ├── utils/
│   ├── app.js
│   ├── server.js
│   └── start.js
│
└── README.md
```

## Prerequisites

- Node.js
- npm
- MongoDB database (MongoDB Atlas or local MongoDB)
- Git

## Environment Variables

Create a `.env` file inside the `server` directory.

```env
PORT=5000
NODE_ENV=development
MONGO_URI=your_mongodb_connection_string
JWT_SECRET=your_strong_jwt_secret
CLIENT_URL=http://localhost:5173
ENDPOINT_SECRET_ENCRYPTION_KEY=your_base64_encryption_key
```

Use strong, randomly generated secrets. Never commit `.env` files or expose credentials publicly.

## Installation and Setup

### 1. Clone the repository

```bash
git clone https://github.com/udaya599/webhooksOps.git
cd WebhookOps
```

### 2. Install backend dependencies

```bash
cd server
npm install
```

Configure the backend `.env` file before starting the server.

### 3. Prepare database indexes and migrations

Run the required migration scripts in the appropriate order for your database:

```bash
npm run migrate:quota
npm run migrate:config
npm run migrate:indexes
```

These scripts prepare existing database records and indexes for the application. For a fresh database, follow the migration scripts' requirements and verify the database state before starting the application.

### 4. Start the backend

```bash
npm run dev
```

The backend runs on port 5000 by default.

### 5. Install frontend dependencies

Open another terminal:

```bash
cd client
npm install
```

### 6. Start the frontend

```bash
npm run dev
```

Vite displays the local frontend URL in the terminal, usually:

```text
http://localhost:5173
```

## Running Tests

From the `server` directory:

```bash
npm test
```

The backend test suite covers authentication, endpoint management, event ingestion, delivery processing, retry behavior, and replay functionality.

## Production Build

From the `client` directory:

```bash
npm run build
```

This generates an optimized production build in the `dist` directory.

## API Overview

All API routes are prefixed with `/api`.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Check API and database health |
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Authenticate a user |
| GET | `/api/endpoints` | Retrieve webhook endpoints |
| POST | `/api/endpoints` | Create an endpoint |
| GET | `/api/events` | Retrieve events |
| POST | `/api/events` | Ingest an event |
| GET | `/api/deliveries` | Retrieve delivery records |
| POST | `/api/deliveries/:id/replay` | Replay an eligible failed delivery |

Protected endpoints require a valid JWT in the authorization header:

```text
Authorization: Bearer <token>
```

Refer to the backend routes and controllers for complete request validation and response details.

## Reliability and Design Considerations

- Idempotency prevents duplicate event processing.
- Immutable configuration snapshots preserve delivery consistency.
- Retry policies handle temporary delivery failures.
- Lease ownership helps prevent concurrent workers from processing the same delivery.
- Dead-letter handling identifies deliveries that exhaust their retry attempts.
- Manual replay allows eligible failed deliveries to be retried.
- SSRF protection restricts unsafe destination addresses.

## Author

**Udaya Sree**

GitHub: https://github.com/udaya599


## Application Screenshots

### 1. Login Page
![WebhookOps Login](screenshots/01-login.png)

### 2. Dashboard
![WebhookOps Dashboard](screenshots/02-dashboard.png)

### 3. Event Monitoring
![WebhookOps Events](screenshots/03-events.png)

### 4. Delivery Monitoring
![WebhookOps Deliveries](screenshots/04-deliveries.png)

