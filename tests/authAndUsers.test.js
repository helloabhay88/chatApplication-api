import request from 'supertest';
import { app } from '../index.js';
import userModel from '../models/user.js';
import { setupTestDB, clearTestDB, teardownTestDB } from './setup.js';

beforeAll(async () => {
  await setupTestDB();
});

afterEach(async () => {
  await clearTestDB();
});

afterAll(async () => {
  await teardownTestDB();
});

describe('Auth & User Directory API', () => {
  const alice = {
    name: 'Alice',
    email: 'Alice@Example.com',
    password: 'password123',
  };

  const bob = {
    name: 'Bob',
    email: 'bob@example.com',
    password: 'password456',
  };

  test('POST /chat/user/register creates a user with hashed password and rejects duplicates', async () => {
    const res1 = await request(app).post('/chat/user/register').send(alice);
    expect(res1.status).toBe(200);
    expect(res1.body.message).toBe('success');

    const saved = await userModel.findOne({ email: 'alice@example.com' });
    expect(saved).not.toBeNull();
    expect(saved.password).not.toBe(alice.password);

    const res2 = await request(app).post('/chat/user/register').send(alice);
    expect(res2.status).toBe(400);
    expect(res2.body.message).toBe('User already exists');
  });

  test('POST /chat/user returns JWT on valid login and enforces 429 lockout after 3 failures', async () => {
    await request(app).post('/chat/user/register').send(alice);

    // 3 consecutive failed attempts
    for (let i = 0; i < 3; i++) {
      const failRes = await request(app)
        .post('/chat/user')
        .send({ email: 'alice@example.com', password: 'wrongpassword' });
      expect(failRes.status).toBe(400);
    }

    // 4th attempt should be locked out with 429
    const lockedRes = await request(app)
      .post('/chat/user')
      .send({ email: 'alice@example.com', password: alice.password });
    expect(lockedRes.status).toBe(429);

    // Valid login for another user still works
    await request(app).post('/chat/user/register').send(bob);
    const okRes = await request(app)
      .post('/chat/user')
      .send({ email: bob.email, password: bob.password });
    expect(okRes.status).toBe(200);
    expect(okRes.body.message).toBe('success');
    expect(okRes.body.token).toBeDefined();
  });

  test('GET /chat/users requires auth and does not expose emails or passwords', async () => {
    const unauthRes = await request(app).get('/chat/users');
    expect(unauthRes.status).toBe(401);

    const charlie = {
      name: 'Charlie',
      email: 'charlie@example.com',
      password: 'password789',
    };
    await request(app).post('/chat/user/register').send(charlie);
    await request(app).post('/chat/user/register').send(bob);

    const loginRes = await request(app)
      .post('/chat/user')
      .send({ email: charlie.email, password: charlie.password });
    expect(loginRes.status).toBe(200);
    const token = loginRes.body.token;

    const usersRes = await request(app)
      .get('/chat/users')
      .set('Authorization', `Bearer ${token}`);

    expect(usersRes.status).toBe(200);
    expect(usersRes.body.users).toHaveLength(1);
    expect(usersRes.body.users[0].name).toBe('Bob');
    expect(usersRes.body.users[0].email).toBeUndefined();
    expect(usersRes.body.users[0].password).toBeUndefined();
  });

  test('Zod rejects NoSQL injection payloads and Helmet sets security headers', async () => {
    const nosqlRes = await request(app)
      .post('/chat/user')
      .send({ email: { $ne: '' }, password: 'password123' });

    expect(nosqlRes.status).toBe(400);
    expect(nosqlRes.headers['x-content-type-options']).toBe('nosniff');
  });

  test('httpOnly cookies authenticate /verify, rotate on /refresh, and clear on /logout', async () => {
    const agent = request.agent(app);
    const dave = {
      name: 'Dave',
      email: 'dave@example.com',
      password: 'password123',
    };

    await agent.post('/chat/user/register').send(dave);
    const loginRes = await agent.post('/chat/user').send({
      email: dave.email,
      password: dave.password,
    });
    expect(loginRes.status).toBe(200);
    const cookies = loginRes.headers['set-cookie'];
    expect(cookies.some((c) => c.startsWith('accessToken=') && c.includes('HttpOnly'))).toBe(true);
    expect(cookies.some((c) => c.startsWith('refreshToken=') && c.includes('HttpOnly'))).toBe(true);

    // Agent automatically sends httpOnly cookies
    const verifyRes = await agent.get('/chat/user/verify');
    expect(verifyRes.status).toBe(200);

    // Refresh rotates tokens
    const refreshRes = await agent.post('/chat/user/refresh');
    expect(refreshRes.status).toBe(200);

    // Logout clears cookies and revokes refresh token
    const logoutRes = await agent.post('/chat/user/logout');
    expect(logoutRes.status).toBe(200);

    const afterLogoutVerify = await agent.get('/chat/user/verify');
    expect(afterLogoutVerify.status).toBe(401);

    const afterLogoutRefresh = await agent.post('/chat/user/refresh');
    expect(afterLogoutRefresh.status).toBe(401);
  });
});
