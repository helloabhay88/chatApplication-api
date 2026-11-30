import request from 'supertest';
import { io as Client } from 'socket.io-client';
import { app, server } from '../index.js';
import { io } from '../socket/socket.js';
import { setupTestDB, clearTestDB, teardownTestDB } from './setup.js';

let baseUrl;

beforeAll(async () => {
  await setupTestDB();
  await new Promise((resolve) => {
    server.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://localhost:${port}`;
      resolve();
    });
  });
});

afterEach(async () => {
  await clearTestDB();
});

afterAll(async () => {
  await new Promise((resolve) => io.close(resolve));
  await teardownTestDB();
});

async function registerAndLogin(name, email, password = 'password123') {
  await request(app).post('/chat/user/register').send({ name, email, password });
  const res = await request(app).post('/chat/user').send({ email, password });
  return {
    token: res.body.token,
    userId: res.body.user.id,
  };
}

describe('Messages API & Socket.IO Real-Time Events', () => {
  test('send, paginate, and enforce ownership on message deletion', async () => {
    const alice = await registerAndLogin('Alice', 'alice@msg.com');
    const bob = await registerAndLogin('Bob', 'bob@msg.com');

    // Alice sends 3 messages to Bob
    const sentIds = [];
    for (let i = 1; i <= 3; i++) {
      const res = await request(app)
        .post(`/chat/message/send/${bob.userId}`)
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ content: `Message ${i}` });
      expect(res.status).toBe(200);
      sentIds.push(res.body._id);
    }

    // Read with limit=2 should return the latest 2 in chronological order
    const readRes = await request(app)
      .get(`/chat/message/read/${bob.userId}?skip=0&limit=2`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(readRes.status).toBe(200);
    expect(readRes.body.map((m) => m.content)).toEqual(['Message 2', 'Message 3']);

    // Bob cannot delete Alice's message (403 Forbidden)
    const forbiddenRes = await request(app)
      .delete(`/chat/message/delete/${sentIds[0]}`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(forbiddenRes.status).toBe(403);

    // Alice can delete her own message
    const deleteRes = await request(app)
      .delete(`/chat/message/delete/${sentIds[0]}`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(deleteRes.status).toBe(200);
  });

  test('cursor-based pagination returns older messages without duplicates when new messages arrive', async () => {
    const alice = await registerAndLogin('Alice', 'alice@cursor.com');
    const bob = await registerAndLogin('Bob', 'bob@cursor.com');

    for (let i = 1; i <= 4; i++) {
      await request(app)
        .post(`/chat/message/send/${bob.userId}`)
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ content: `Msg ${i}` });
      await new Promise((r) => setTimeout(r, 10));
    }

    // Initial fetch gets latest 2: Msg 3, Msg 4
    const page1 = await request(app)
      .get(`/chat/message/read/${bob.userId}?limit=2`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(page1.status).toBe(200);
    expect(page1.body.map((m) => m.content)).toEqual(['Msg 3', 'Msg 4']);

    // New message arrives live while user is reading
    await request(app)
      .post(`/chat/message/send/${bob.userId}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ content: 'Msg 5' });

    // Scrolling up with `before` cursor still returns Msg 1, Msg 2 (zero duplicates!)
    const oldestCursor = page1.body[0].createdAt;
    const page2 = await request(app)
      .get(`/chat/message/read/${bob.userId}?before=${encodeURIComponent(oldestCursor)}&limit=2`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(page2.status).toBe(200);
    expect(page2.body.map((m) => m.content)).toEqual(['Msg 1', 'Msg 2']);
  });

  test('Socket.IO delivers sendMessage and typing events to authenticated recipient', async () => {
    const alice = await registerAndLogin('Alice', 'alice@socket.com');
    const bob = await registerAndLogin('Bob', 'bob@socket.com');

    const aliceSocket = Client(baseUrl, { auth: { token: alice.token } });
    const bobSocket = Client(baseUrl, { auth: { token: bob.token } });

    await Promise.all([
      new Promise((res) => aliceSocket.on('connect', res)),
      new Promise((res) => bobSocket.on('connect', res)),
    ]);

    try {
      const typingPromise = new Promise((resolve) => {
        bobSocket.on('userTyping', (data) => resolve(data));
      });
      aliceSocket.emit('typing', { receiverId: bob.userId });
      const typingData = await typingPromise;
      expect(typingData.senderId).toBe(alice.userId);

      const messagePromise = new Promise((resolve) => {
        bobSocket.on('newMessage', (msg) => resolve(msg));
      });
      const ack = await new Promise((resolve) => {
        aliceSocket.emit(
          'sendMessage',
          { receiverId: bob.userId, content: 'Hello over WebSocket!' },
          resolve
        );
      });

      expect(ack.success).toBe(true);
      const received = await messagePromise;
      expect(received.content).toBe('Hello over WebSocket!');
      expect(received.sender).toBe(alice.userId);
    } finally {
      aliceSocket.disconnect();
      bobSocket.disconnect();
    }
  });

  test('Socket.IO rejects unauthenticated connections', async () => {
    const unauthSocket = Client(baseUrl);
    try {
      const err = await new Promise((resolve) => {
        unauthSocket.on('connect_error', resolve);
      });
      expect(err.message).toMatch(/Unauthorized/i);
    } finally {
      unauthSocket.disconnect();
    }
  });

  test('E2EE public-key endpoint and encrypted Socket.IO message relay', async () => {
    const alice = await registerAndLogin('Alice', 'alice@e2ee.com');
    const bob = await registerAndLogin('Bob', 'bob@e2ee.com');

    const samplePubKey = JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'abc123', y: 'def456' });
    const pubRes = await request(app)
      .put('/chat/user/public-key')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ publicKey: samplePubKey });
    expect(pubRes.status).toBe(200);

    const usersRes = await request(app)
      .get('/chat/users')
      .set('Authorization', `Bearer ${bob.token}`);
    expect(usersRes.status).toBe(200);
    const aliceEntry = usersRes.body.users.find((u) => u.name === 'Alice');
    expect(aliceEntry.publicKey).toBe(samplePubKey);

    const aliceSocket = Client(baseUrl, { auth: { token: alice.token } });
    const bobSocket = Client(baseUrl, { auth: { token: bob.token } });
    await Promise.all([
      new Promise((res) => aliceSocket.on('connect', res)),
      new Promise((res) => bobSocket.on('connect', res)),
    ]);

    try {
      const msgPromise = new Promise((resolve) => {
        bobSocket.on('newMessage', resolve);
      });

      const ack = await new Promise((resolve) => {
        aliceSocket.emit(
          'sendMessage',
          {
            receiverId: bob.userId,
            content: 'cipherBase64Payload==',
            iv: 'ivBase64==',
            encrypted: true,
          },
          resolve
        );
      });

      expect(ack.success).toBe(true);
      const received = await msgPromise;
      expect(received.encrypted).toBe(true);
      expect(received.iv).toBe('ivBase64==');
      expect(received.content).toBe('cipherBase64Payload==');
    } finally {
      aliceSocket.disconnect();
      bobSocket.disconnect();
    }
  });
});
