# Socketmate Chat Backend Server

*   **Live Application URL:** [https://socketmate.vercel.app/](https://socketmate.vercel.app/)

This repository houses the backend REST API server and WebSocket signaling engine for the Socketmate real-time chat and WebRTC calling application. It is built using Node.js, Express, MongoDB, Redis, and Socket.io.

## System Architecture

```mermaid
flowchart LR
    Client["React + Vite Client<br/>(httpOnly Cookies + Socket.IO + WebRTC)"]
    Peer["Peer Browser<br/>(WebRTC P2P Media)"]

    subgraph Backend["Node.js / Express Server(s)"]
        API["REST API<br/>(Helmet, Rate Limit, Zod, JWT)"]
        WS["Socket.IO Gateway<br/>(JWT Auth + Rooms + Signaling)"]
    end

    Mongo[("MongoDB<br/>(Indexed Messages, Users, RefreshTokens)")]
    Redis[("Redis<br/>(Socket.IO Pub/Sub + Online Presence)")]
    Cloud["Cloudinary<br/>(Avatars & Attachments)"]
    Email["Brevo / Nodemailer<br/>(Password Reset)"]

    Client -->|"HTTPS REST (withCredentials)"| API
    Client <-->|"WSS Real-Time & Signaling"| WS
    Client <-->|"Direct P2P Audio/Video/Screen"| Peer
    API --> Mongo
    API --> Cloud
    API --> Email
    WS --> Mongo
    WS <--> Redis
```

## Features

- **REST API Endpoints**: Handling authentication, password recovery (Brevo API), and messaging history.
- **WebSocket Gateway**: Event-driven client messaging, typing states, and online connectivity management.
- **WebRTC Signaling Bridge**: Routing SDP offers, answers, and ICE candidate packages between peers.
- **Cloud Media Storage**: Secure user profile uploads mapped directly to Cloudinary CDN via Multer.
- **JWT Session Security**: Secure validation middleware for protected API endpoints.

## Tech Stack

- **Platform**: Node.js
- **HTTP Server**: Express (v5)
- **Real-time Channel**: Socket.io
- **Database ORM**: Mongoose (MongoDB)
- **SMTP Service**: Brevo API (Sendinblue)
- **File Upload Engine**: Multer and Cloudinary

## Getting Started

### Prerequisites
Ensure Node.js (v18+) and MongoDB are installed and running.

### Setup and Installation

1. Navigate to the server directory:
   ```bash
   cd chatServer
   ```
2. Install the required packages:
   ```bash
   npm install
   ```
3. Configure your environment in a `.env` file at the root of `chatServer/`:
   ```env
   PORT=3000
   MONGO_URI=mongodb+srv://<username>:<password>@cluster.mongodb.net/chat-app
   JWT_SECRET=your_jwt_secret_key
   CLOUDINARY_CLOUD_NAME=your_cloud_name
   CLOUDINARY_API_KEY=your_api_key
   CLOUDINARY_API_SECRET=your_api_secret
   BREVO_API_KEY=your_brevo_api_key
   EMAIL_USER=your_verified_sender_email@domain.com
   ```
4. Start the server (with hot-reloading in dev mode):
   ```bash
   npm run start
   ```

## Detailed Documentation
For complete technical details, API listings, database models, and socket event guides, refer to [DOCUMENTATION.md](DOCUMENTATION.md).
