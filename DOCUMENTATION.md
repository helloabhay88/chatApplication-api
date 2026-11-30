# Project Documentation and Architecture Guide

*   **Live Application URL:** [https://socketmate.vercel.app/](https://socketmate.vercel.app/)

This document provides a comprehensive overview of the system architecture, directory structure, environment configuration, setup instructions, API endpoints, and WebSocket signaling mechanisms for the WebRTC Chat Application.

---

## Technical Stack and Dependencies

### Frontend (chatFront)
The frontend is a React-based Single Page Application (SPA) built using Vite.

*   **Core Framework**: React and React DOM (v19)
*   **Build Tool**: Vite (v6) for development hosting and production bundling.
*   **Styling**: Tailwind CSS and PostCSS for layout and design styles.
*   **Routing**: React Router DOM (v7) for client-side navigation.
*   **API Client**: Axios for managing HTTP requests to the Express backend.
*   **Real-time and Signaling**: Socket.io Client for real-time WebSocket messaging and WebRTC signaling.
*   **UI Utilities**: React Icons (interface icons) and React Spinners (loading indicators).

### Backend (chatServer)
The backend is a Node.js server running Express and a WebSocket server.

*   **HTTP Framework**: Express (v5) for REST API routing.
*   **Database ORM**: Mongoose for modeling and querying MongoDB documents.
*   **Real-time and Signaling**: Socket.io for managing bi-directional communication, online statuses, and WebRTC signaling.
*   **File Upload Handling**: Multer for processing multipart form data uploads.
*   **Cloud Storage**: Cloudinary and Multer Storage Cloudinary to store and serve user profile pictures.
*   **Security**:
    *   Bcrypt for password salting and hashing.
    *   JSON Web Token (JWT) for signing and verifying stateless user sessions.
*   **Email Delivery**: Nodemailer and SibApiV3Sdk (Brevo / Sendinblue) to dispatch verification OTP codes and recovery emails.
*   **Development Utility**: Nodemon for automatic server restarts during development.

---

## Application Workflows

### 1. Authentication and Security Flow
The system employs a token-based authentication mechanism backed by hashed credentials and token validation:

*   **Registration (`Register` controller)**:
    1.  The client sends `email`, `password`, and `name` via a multipart request.
    2.  The backend normalizes the email (trims and converts to lowercase) and verifies that it is unique.
    3.  The password is encrypted using Bcrypt with a salt factor of 10.
    4.  An account document containing the hashed password and optional avatar reference is saved to MongoDB.

*   **Authentication (`Login` controller)**:
    1.  The client transmits credentials via `POST /chat/user`.
    2.  The backend verifies the email and compares the plaintext password against the saved hash using `bcrypt.compare`.
    3.  Upon matching, a stateless JSON Web Token (JWT) is generated, signed using `process.env.JWT_KEY`, and configured with a 24-hour expiration window.
    4.  The token is returned to the client, which stores it in `LocalStorage` as `chat-token`.

*   **Session Authorization (`verifyUser` middleware)**:
    *   Protected API endpoints require clients to attach the token under the HTTP header: `Authorization: Bearer <token>`.
    *   The `verifyUser` middleware extracts the header, parses the token, and decodes the user's ID.
    *   If the header is missing, malformed, or if the token has expired/failed verification, the request is immediately rejected with an HTTP `401 Unauthorized` response to prevent request hanging.

*   **Password Reset Flow (`forgotPassword`, `resetPassword`, and `changePassword` controllers)**:
    1.  **Request**: The user requests a reset via email.
    2.  **Token Generation**: The server generates a temporary JWT token signed with a dynamic compound secret: `process.env.JWT_KEY + user.password`. This token is set to expire in 10 minutes.
    3.  **Security feature**: Because the compound secret is bound directly to the user's current hashed password, the generated token is automatically invalidated once the password changes, preventing link reuse.
    4.  **Verification & Redirect**: When the user clicks the reset link, the server verifies the token signature against the compound secret, and then redirects the client to the frontend reset password form (`/reset-password/:id/:token`).
    5.  **Change Password**: The user inputs a new password, which is hashed with Bcrypt and saved to MongoDB, immediately invalidating the active token.

*   **Session Persistence and Auto-Login**:
    1.  Upon successful login, the client stores the JWT session token in the browser's persistent `localStorage` (`chat-token`).
    2.  When the user reopens the application at the root path (`/`), the mounting hooks in `Home.jsx` check for the token's presence.
    3.  If found, a validation request is dispatched to `GET /chat/user/verify`. If verified successfully, the user is redirected to `/chat` immediately.
    4.  The session persists until the token expires (24-hour limit) or the user clicks logout (which executes `localStorage.removeItem('chat-token')`).

### 2. Live Chat and Messaging Flow
*   Selecting a contact from the sidebar fetches the conversation history via `GET /chat/message/read/:receiverId`.
*   Sending a message:
    1.  The client emits a `sendMessage` socket event to the server.
    2.  The server saves the message to MongoDB.
    3.  The server identifies if the recipient is connected (online) via active Socket maps.
    4.  If online, the server broadcasts a `newMessage` event to the recipient.
    5.  If offline, the unread count is updated.

### 3. User Profile and Settings Flow
*   **Profile Loading**: The client calls `GET /chat/user/me` with the bearer token to load user metadata.
*   **Profile Updating**: The client sends a request to `PUT /chat/user/profile` containing the display name and/or a new avatar file.
*   **Avatar Deletion**: Sending a `removeImage: 'true'` parameter requests the backend to set the database image field to an empty string, reverting the profile to a default letter avatar.

### 4. WebRTC Calling Flow
Real-time peer connections use a standard WebRTC negotiation flow via WebSockets:
1.  **Initiate Call**: The caller gets local media stream, initializes `RTCPeerConnection`, creates an SDP offer, and sends a `callUser` socket event.
2.  **Handle Offer**: The recipient receives the call invitation, gets their local media stream, initializes `RTCPeerConnection`, accepts the offer, creates an SDP answer, and sends an `answerCall` socket event.
3.  **P2P Negotiation**: Peers exchange ICE candidates via `iceCandidate` socket events to establish direct media channels.
4.  **Disconnect Call**: Sending an `endCall` event closes active tracks and cleanups the peer connection states.
*   **Media Preferences**: Users choose default video/audio inputs in the Devices settings, which is used during `getUserMedia` queries.

---

## Issues Faced and Resolutions

### 1. Excessive User Data Exposure in Directory XHR Response (OWASP API3:2023)
* **Issue**: The `GET /chat/users` endpoint returned full user objects including sensitive email addresses and internal database version keys (`__v`) over the browser network tab.
* **Resolution**: Replaced negative field exclusion (`.select('-password')`) with an explicit whitelist projection (`.select('_id name image')`) in `userController.js`. Updated `Sidebar.jsx` avatar image `alt` attributes to use `user.name`, completely removing the need to expose user email addresses across the public chat directory.

### 2. Lack of Rate Limiting on Login Endpoint (Brute-Force Risk)
* **Issue**: Unrestricted authentication attempts on `POST /chat/user` left the application open to automated brute-force password guessing attacks.
* **Resolution**: Implemented in-memory rate limiting and lockout logic in `authController.js`. Failed login attempts are tracked by client IP and target email (`${clientIp}_${email}`). Upon 3 consecutive failures, the system enforces a 1-minute (60-second) lockout returning HTTP `429 Too Many Requests`. Successful logins clear the failure record.

### 3. Debug Logging Exposing Active Online User Map Keys
* **Issue**: Server socket event handlers logged `Object.keys(onlineUsers)` to server console output during WebRTC signaling errors (`callUser` and `answerCall`), exposing active user IDs in server stdout logs.
* **Resolution**: Identified sensitive debug log statements in `socket.js` and established sanitized logging practices to log specific failure event details instead of dumping full online user maps.

### 4. Client-Side User ID Tampering / Identity Spoofing in LocalStorage (IDOR / BOLA)
* **Issue**: The application relied on `localStorage.getItem('userId')` passed in socket event payloads (`sendMessage`, `typing`, `callUser`) as the sender identity. Modifying `userId` in Browser DevTools LocalStorage allowed spoofing sender identity and sending messages as another user.
* **Resolution**: Configured Socket.io client in `App.jsx` to pass the JWT authentication token during handshake (`auth: { token }`). Implemented `jwt.verify` socket authentication middleware in `socket.js` to set `socket.userId`. Updated all socket event handlers to override incoming `senderId`/`from` payload fields with `socket.userId`, preventing identity spoofing regardless of client-side LocalStorage modifications.

---

## Directory Structure

```
ChatApplication/
├── chatFront/                  # React Frontend (Vite)
│   ├── public/                 # Static assets
│   ├── src/
│   │   ├── components/
│   │   │   ├── SettingsModal.jsx # Settings view (profile, media devices)
│   │   │   └── Sidebar.jsx       # Sidebar containing users and active settings triggers
│   │   ├── pages/
│   │   │   ├── Chat.jsx          # Messaging interface and WebRTC call overlay
│   │   │   ├── Login.jsx         # Sign in screen
│   │   │   ├── Register.jsx      # Sign up screen
│   │   │   └── ForgotPassword.jsx# Password recovery request screen
│   │   ├── App.jsx               # Routes setup
│   │   └── main.jsx              # Application entry point
│   ├── .env                      # Frontend environment setup
│   ├── package.json              # Frontend dependency configurations
│   └── vite.config.js            # Vite configurations
│
└── chatServer/                 # Node/Express Backend
    ├── controllers/
    │   ├── authController.js     # Signup, verify, login, profile operations
    │   ├── messageController.js  # Messaging history and persistence
    │   └── userController.js     # User list directories
    ├── models/
    │   ├── user.js               # User MongoDB Schema
    │   └── message.js            # Message MongoDB Schema
    ├── Routes/
    │   ├── auth.js               # Authentication routes
    │   ├── message.js            # Message storage and retrieval routes
    │   └── user.js               # User metadata routes
    ├── socket/
    │   └── socket.js             # Socket server setup and connection maps
    ├── .env                      # Backend credentials and configuration
    ├── cloudinary.js             # Cloudinary configuration
    ├── index.js                  # Express setup and DB connection
    └── package.json              # Backend dependencies
```

---

## Environment Variables Configuration

Create the following files in their respective folders:

### 1. Frontend Environment (`chatFront/.env`)
```env
VITE_API_URL=http://localhost:3000
```

### 2. Backend Environment (`chatServer/.env`)
```env
PORT=3000
MONGO_URI=mongodb+srv://<username>:<password>@cluster0.xxxxx.mongodb.net/chat-app
JWT_SECRET=your_jwt_secret_key
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
BREVO_API_KEY=your_brevo_api_key
EMAIL_USER=your_sender_email@domain.com
```

---

## Local Installation and Setup

### Prerequisites
*   Node.js (v18+)
*   A running MongoDB instance

### 1. Backend Setup
Navigate to the `chatServer` folder, install the packages, and run the server:
```bash
cd chatServer
npm install
npm run start
```

### 2. Frontend Setup
Navigate to the `chatFront` folder, install the packages, and start the development server:
```bash
cd chatFront
npm install
npm run dev
```

---

## API Reference Guide

Protected endpoints require a Bearer token in the `Authorization` header.

### Authentication and User Endpoints
*   `POST /chat/user/register`: Registers a new user account, processes optional avatar file, and emails an OTP code.
*   `POST /chat/user`: Authenticates user credentials and returns user metadata and a signed JWT session token (Login).
*   `GET /chat/user/verify`: Validates JWT token state and returns active user authentication profile.
*   `POST /chat/user/forgot-verify`: Dispatches a password recovery email containing a reset link.
*   `GET /chat/user/:id/:token` or `GET /reset-password/:id/:token`: Verifies the password recovery token.
*   `POST /chat/user/:id/:token` or `POST /reset-password/:id/:token`: Saves a new password for the user.

### Profile and User Directories
*   `GET /chat/user/me`: Fetches the currently authenticated user's profile details.
*   `PUT /chat/user/profile`: Updates display name and/or avatar. Supports multipart form data uploads and a `removeImage: 'true'` parameter to clear avatars.
*   `GET /chat/users`: Retrieves the directory of all registered chat users.

### Message Logs
*   `GET /chat/message/read/:receiverId`: Retrieves the paginated message logs exchanged between the caller and target contact.
*   `POST /chat/message/send/:receiverId`: Persists and broadcasts a new text message payload.
*   `POST /chat/message/upload`: Uploads a file/image attachment to Cloudinary, returning the secure file ID, original name, and mimetype classification.
*   `DELETE /chat/message/delete/:messageId`: Deletes a sent message. Cleans up any associated Cloudinary asset, removes the document from MongoDB, and dispatches a socket notice to the recipient.

---

## WebSocket Event Signaling

The server uses Socket.io to manage live message delivery, online visibility states, and WebRTC parameters:

### General Messaging Events
*   `connection`: Emitted upon connection.
*   `registerOnline`: Maps socket connection to user ID and broadcasts `onlineUsers` lists.
*   `sendMessage` / `newMessage`: Emits live text payloads between active client sockets.
*   `typing` / `stopTyping`: Indicates active typing indicators on the receiver's UI.
*   `messageDeleted`: Notifies the recipient in real-time to remove the deleted message from their view.

### WebRTC Connection Events
*   `callUser`: Distributes candidate media parameters and caller metadata.
*   `answerCall`: Transmits call acceptance state back to the initiating peer.
*   `iceCandidate`: Negotiates routing connections for WebRTC peer streams.
*   `endCall`: Triggers connection closing and resets media overlay status.


---

## Automated Testing & CI/CD

### Backend Testing (`chatServer`)
*   **Framework**: Jest + Supertest + `mongodb-memory-server` + `socket.io-client` (`cross-env` for cross-platform ESM execution).
*   **Configuration**: `chatServer/jest.config.js` (targets `**/tests/**/*.test.js` with `NODE_ENV=test` so `index.js` exports `{ app, server }` without auto-binding a port).
*   **Test Suites**:
    *   `tests/authAndUsers.test.js`: Verifies user registration & duplicate rejection, password hashing, login JWT + 429 brute-force lockout after 3 failed attempts, and `/chat/users` auth + OWASP field projection (`email`/`password` excluded).
    *   `tests/messagesAndSocket.test.js`: Verifies message send/pagination, ownership enforcement on `DELETE /chat/message/delete/:messageId` (`403` vs `200`), and authenticated Socket.IO `typing` + `sendMessage`/`newMessage` delivery.
*   **Command**: `npm test` (inside `chatServer`).

### Frontend Testing & Linting (`chatFront`)
*   **Framework**: Vitest + React Testing Library + `@testing-library/jest-dom` + `@testing-library/user-event` + `happy-dom`.
*   **Configuration**: `chatFront/vite.config.js` (`test.environment: 'happy-dom'`, `setupFiles: './src/tests/setup.js'`).
*   **Test Suites**:
    *   `src/tests/Sidebar.test.jsx`: Verifies user list search filtering and live unread badge increment/reset via mocked Socket.IO events.
*   **Linting Cleanup**: Resolved 22 pre-existing ESLint `no-unused-vars` errors across `App.jsx`, `SettingsModal.jsx`, `Chat.jsx`, `ForgotPassword.jsx`, `Home.jsx`, and `ResetPassword.jsx`.
*   **Commands**: `npm run lint`, `npm test`, `npm run build` (inside `chatFront`).

### GitHub Actions CI
*   **Backend CI**: `chatServer/.github/workflows/ci.yml` runs `npm ci` and `npm test` on pushes to `main`, `master`, `Testing`, `feature/**`, and Pull Requests.
*   **Frontend CI**: `chatFront/.github/workflows/ci.yml` runs `npm ci`, `npm run lint`, `npm test`, and `npm run build` on pushes to `main`, `master`, `Testing`, `feature/**`, and Pull Requests.


---

## Automated Testing & CI/CD

### Backend Testing (`chatServer`)
*   **Framework**: Jest + Supertest + `mongodb-memory-server` + `socket.io-client` (`cross-env` for cross-platform ESM execution).
*   **Configuration**: `chatServer/jest.config.js` (targets `**/tests/**/*.test.js` with `NODE_ENV=test` so `index.js` exports `{ app, server }` without auto-binding a port).
*   **Test Suites**:
    *   `tests/authAndUsers.test.js`: Verifies user registration & duplicate rejection, password hashing, login JWT + 429 brute-force lockout after 3 failed attempts, and `/chat/users` auth + OWASP field projection (`email`/`password` excluded).
    *   `tests/messagesAndSocket.test.js`: Verifies message send/pagination, ownership enforcement on `DELETE /chat/message/delete/:messageId` (`403` vs `200`), and authenticated Socket.IO `typing` + `sendMessage`/`newMessage` delivery.
*   **Command**: `npm test` (inside `chatServer`).

### Frontend Testing & Linting (`chatFront`)
*   **Framework**: Vitest + React Testing Library + `@testing-library/jest-dom` + `@testing-library/user-event` + `happy-dom`.
*   **Configuration**: `chatFront/vite.config.js` (`test.environment: 'happy-dom'`, `setupFiles: './src/tests/setup.js'`).
*   **Test Suites**:
    *   `src/tests/Sidebar.test.jsx`: Verifies user list search filtering and live unread badge increment/reset via mocked Socket.IO events.
*   **Linting Cleanup**: Resolved 22 pre-existing ESLint `no-unused-vars` errors across `App.jsx`, `SettingsModal.jsx`, `Chat.jsx`, `ForgotPassword.jsx`, `Home.jsx`, and `ResetPassword.jsx`.
*   **Commands**: `npm run lint`, `npm test`, `npm run build` (inside `chatFront`).

### GitHub Actions CI
*   **Backend CI**: `chatServer/.github/workflows/ci.yml` runs `npm ci` and `npm test` on pushes to `main`, `master`, `Testing`, `feature/**`, and Pull Requests.
*   **Frontend CI**: `chatFront/.github/workflows/ci.yml` runs `npm ci`, `npm run lint`, `npm test`, and `npm run build` on pushes to `main`, `master`, `Testing`, `feature/**`, and Pull Requests.


---

## Scalability & Database Performance

### MongoDB Indexing
*   **`chatServer/models/Message.js`**:
    *   Added compound index `{ conversationId: 1, createdAt: -1 }` to optimize chat history and cursor-based pagination queries (eliminating collection scans and in-memory sorting).
    *   Added compound index `{ conversationId: 1, sender: 1, seen: 1 }` to speed up unread message counts (`userController.js`) and `markMessagesSeen` updates.
*   **`chatServer/models/Conversation.js`**:
    *   Added index `{ participants: 1 }` to accelerate 1-on-1 conversation lookups.

### Cursor-Based Pagination
*   **Backend (`chatServer/Routes/message.js`)**: Updated `GET /chat/message/read/:receiverId` to accept `?before=<ISO timestamp>&limit=<number>` (`createdAt < beforeDate`), falling back to `skip` only when `before` is omitted.
*   **Frontend (`chatFront/src/pages/Chat.jsx`)**: Updated `fetchMessages` and `IntersectionObserver` infinite scroll to pass the oldest visible message's `createdAt` timestamp as the `before` cursor instead of `skip`/`page`, preventing duplicate messages when new messages arrive live.
*   **Tests (`chatServer/tests/messagesAndSocket.test.js`)**: Added integration test verifying cursor-based pagination returns older messages with zero duplicates even when new messages arrive mid-scroll.


### Redis Adapter & Shared Presence (`chatServer`)
*   **Packages**: Added `redis` and `@socket.io/redis-adapter` to `chatServer/package.json`.
*   **Horizontal Scaling (`chatServer/socket/socket.js` & `chatServer/index.js`)**:
    *   Added `initRedisAdapter()` to connect Socket.IO to Redis Pub/Sub when `process.env.REDIS_URL` is configured, with automatic fallback to the in-memory adapter when `REDIS_URL` is omitted or unavailable.
    *   Switched socket delivery (`newMessage`, `userTyping`, `userStopTyping`, `messagesSeenBulk`, `messageDeleted`, and WebRTC signaling events) from local `socket.id` lookups to user-specific Socket.IO rooms (`socket.join(String(userId))` + `io.to(String(receiverId)).emit(...)`) so events route across multiple server instances.
    *   Backed `onlineUsers` (`socketmate:online_users` Redis Set) and `heartbeats` (`socketmate:heartbeats` Redis Hash) with Redis when connected, while keeping an in-memory fallback.


---

## Security Hardening

### Strict Socket.IO Auth & CORS
*   **Authentication (`chatServer/socket/socket.js`)**: `io.use` now strictly requires a valid JWT and rejects unauthenticated or invalid connections with `Unauthorized`. Removed all client-supplied ID fallbacks (`socket.userId || senderId`), enforcing `socket.userId` across all messaging, presence, and WebRTC signaling events.
*   **CORS (`chatServer/config/cors.js`, `chatServer/socket/socket.js`, `chatServer/index.js`)**: Replaced `origin: '*'` on Socket.IO with the shared `ALLOWED_ORIGINS` whitelist (configurable via `CLIENT_URLS` env var).

### API Protection (`helmet`, `express-rate-limit`, `zod`)
*   **HTTP Security Headers (`chatServer/index.js`)**: Added `helmet()` middleware.
*   **Rate Limiting (`chatServer/middleware/rateLimiter.js`)**: Applied `authEmailLimiter` (20 req / 15 min) on `/chat/user/register` and `/chat/user/forgot-verify`, and `messageUploadLimiter` (60 req / min) on `/chat/message/send/:receiverId` and `/chat/message/upload`.
*   **Input Validation (`chatServer/middleware/validate.js`)**: Added Zod schemas (`registerSchema`, `loginSchema`, `forgotPasswordSchema`, `sendMessageSchema`) to validate payloads and block malformed or NoSQL-injection inputs before database queries.
*   **Tests**: Added security tests in `tests/authAndUsers.test.js` (Zod NoSQL injection rejection + Helmet headers) and `tests/messagesAndSocket.test.js` (unauthenticated Socket.IO rejection).


### `httpOnly` Cookie Auth & Refresh Tokens
*   **Backend (`chatServer`)**:
    *   Added `cookie-parser` middleware in `index.js`, `RefreshToken` schema (`models/RefreshToken.js`) with a MongoDB TTL index on `expiresAt`, and token/cookie helpers in `utils/authTokens.js`.
    *   Updated `Login` (`controllers/authController.js`) to issue a 15-minute `accessToken` and 7-day `refreshToken` as `httpOnly` cookies (`SameSite=None; Secure` in production, `SameSite=Lax` in dev/test).
    *   Added `POST /chat/user/refresh` (rotates refresh token & issues fresh access token) and `POST /chat/user/logout` (revokes refresh token in MongoDB & clears cookies).
    *   Updated `verifyUser` (`middleware/verifyUser.js`) and Socket.IO `io.use` (`socket/socket.js`) to read `accessToken` from `httpOnly` cookies (with Bearer fallback for API/test clients).
*   **Frontend (`chatFront`)**:
    *   Configured `axios.defaults.withCredentials = true` and a 401 auto-refresh response interceptor in `src/main.jsx`.
    *   Updated `src/App.jsx` (`withCredentials: true`, `autoConnect: false`), `src/pages/Home.jsx`, `src/pages/Chat.jsx`, `src/components/Sidebar.jsx`, and `src/components/SettingsModal.jsx` to authenticate via `httpOnly` cookies instead of storing `chat-token` in `localStorage`.
*   **Tests**: Added cookie auth, refresh rotation, and logout revocation test in `chatServer/tests/authAndUsers.test.js`.


---

## End-to-End Encryption (E2EE)

### How It Works (Zero-Knowledge Text Messaging)
Text messages are encrypted **client-side inside the browser** using the native **Web Crypto API (`window.crypto.subtle`)** before they ever touch the network, Socket.IO server, or MongoDB. Even with full database access, the server only sees Base64 ciphertext and a random Initialization Vector (`iv`).

1. **Identity Key Pair Generation (`ensureIdentityKeys` in `chatFront/src/utils/e2ee.js`)**:
   * When a user opens `/chat`, `Chat.jsx` calls `ensureIdentityKeys(userId, BASE_URL)`.
   * If no key pair exists in browser `localStorage` under `e2ee_keys_<userId>`, the browser generates an **ECDH (Elliptic Curve Diffie-Hellman) `P-256`** key pair.
   * The **Private Key** (JWK) stays **strictly in the user's browser** and is never transmitted to the backend.
   * The **Public Key** (JWK JSON string) is uploaded to MongoDB via `PUT /chat/user/public-key` (`User.publicKey`) so peers can fetch it.

2. **Shared Secret Derivation (`deriveSharedAesKey`)**:
   * When User A opens a conversation with User B, User A's browser combines **User A's Private Key + User B's Public Key** using ECDH to derive a **256-bit AES-GCM** symmetric key.
   * User B's browser combines **User B's Private Key + User A's Public Key** and arrives at the **exact same AES-256-GCM key** without ever transmitting the secret key over the network.
   * **Lazy Public-Key Sync (`fetchPeerPublicKey`)**: If User A opened the chat *before* User B logged in and uploaded their `publicKey`, `selectedUser.publicKey` may initially be empty. Whenever `Chat.jsx` derives the shared key, fetches history, or receives an `encrypted: true` `newMessage` with no local shared key yet, it calls `fetchPeerPublicKey` (`GET /chat/users`) to pull the peer's latest `publicKey` and derive the AES key on the fly.

3. **Encrypting Outgoing Messages (`encryptText`)**:
   * Before emitting `sendMessage` in `Chat.jsx`, if the shared AES key is ready, the browser generates a fresh random **12-byte `iv`** (`window.crypto.getRandomValues`) and encrypts the plaintext into Base64 ciphertext.
   * The sender's UI displays the plaintext immediately, while Socket.IO sends `{ content: ciphertext, iv, encrypted: true, messageType: 'text' }` to the server.
   * When the server acknowledges `sendMessage`, `Chat.jsx` preserves the local plaintext in the sender's message list.

4. **Decrypting Incoming & Historical Messages (`decryptText` & `decryptMessageList`)**:
   * On receiving `newMessage` via Socket.IO or fetching paginated history via `GET /chat/message/read/:receiverId`, any message with `encrypted: true` and `iv` is decrypted in the browser using the derived AES-256-GCM key.
   * **Backward Compatibility & Graceful Fallback**:
     * Legacy/unencrypted messages (`encrypted: false` or no `iv`) are rendered directly as plain text.
     * If a user clears browser storage or switches devices (generating a new ECDH key pair), older messages encrypted with the previous key gracefully display `"🔒 Encrypted with an earlier key"` instead of crashing.

5. **Backend Support (`chatServer`)**:
   * `models/user.js`: Added `publicKey` field (returned in `GET /chat/users`).
   * `models/Message.js`: Added `encrypted` (Boolean) and `iv` (String) fields.
   * `Routes/auth.js`, `controllers/authController.js`, `middleware/validate.js`: Added `PUT /chat/user/public-key` endpoint with Zod validation.
   * `socket/socket.js` & `Routes/message.js`: Persists and relays `encrypted` and `iv` without server-side access to plaintext.

6. **Tests**:
   * `chatServer/tests/messagesAndSocket.test.js`: Verifies `PUT /chat/user/public-key`, `publicKey` exposure in `GET /chat/users`, and encrypted Socket.IO message persistence/relay.
   * `chatFront/src/tests/e2ee.test.js`: Verifies ECDH key derivation + AES-GCM encrypt/decrypt round-trip between two peers and wrong-key fallback behavior.