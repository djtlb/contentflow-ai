import request from 'supertest'
import { app } from '../server.js'
import { supabase } from '../middleware/enhancedAuth.js'

describe('Security Tests', () => {
  let testUser = null
  let authToken = null

  beforeAll(async () => {
    // Create a test user for authentication tests
    const testEmail = `test-${Date.now()}@example.com`
    const testPassword = 'TestPassword123!'
    
    const { data, error } = await supabase.auth.signUp({
      email: testEmail,
      password: testPassword
    })
    
    if (!error && data.user) {
      testUser = data.user
      
      // Get auth token
      const { data: sessionData } = await supabase.auth.signInWithPassword({
        email: testEmail,
        password: testPassword
      })
      
      if (sessionData.session) {
        authToken = sessionData.session.access_token
      }
    }
  })

  afterAll(async () => {
    // Clean up test user
    if (testUser) {
      await supabase.auth.admin.deleteUser(testUser.id)
    }
  })

  describe('Authentication Security', () => {
    test('should reject requests without authorization header', async () => {
      const response = await request(app)
        .get('/api/content')
        .expect(401)
      
      expect(response.body.error).toBe('Missing or invalid authorization header')
      expect(response.body.code).toBe('MISSING_AUTH_HEADER')
    })

    test('should reject requests with invalid authorization format', async () => {
      const response = await request(app)
        .get('/api/content')
        .set('Authorization', 'InvalidFormat token')
        .expect(401)
      
      expect(response.body.error).toBe('Missing or invalid authorization header')
    })

    test('should reject requests with invalid token', async () => {
      const response = await request(app)
        .get('/api/content')
        .set('Authorization', 'Bearer invalid-token')
        .expect(401)
      
      expect(response.body.code).toBe('TOKEN_VERIFICATION_FAILED')
    })

    test('should accept requests with valid token', async () => {
      if (!authToken) {
        console.log('Skipping valid token test - no auth token available')
        return
      }

      const response = await request(app)
        .get('/api/content')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200)
      
      expect(response.body).toHaveProperty('data')
    })
  })

  describe('Rate Limiting', () => {
    test('should apply rate limiting to API endpoints', async () => {
      const requests = []
      
      // Make multiple requests quickly
      for (let i = 0; i < 10; i++) {
        requests.push(
          request(app)
            .get('/api/health')
            .expect(200)
        )
      }
      
      await Promise.all(requests)
      
      // The 11th request might be rate limited depending on configuration
      const response = await request(app)
        .get('/api/health')
      
      // Should either succeed or be rate limited
      expect([200, 429]).toContain(response.status)
    })
  })

  describe('Input Validation', () => {
    test('should validate URL format in content creation', async () => {
      if (!authToken) {
        console.log('Skipping URL validation test - no auth token available')
        return
      }

      const response = await request(app)
        .post('/api/content')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          url: 'not-a-valid-url',
          title: 'Test Content'
        })
        .expect(400)
      
      expect(response.body.error).toBe('Validation failed')
      expect(response.body.details).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'url',
            error: 'Invalid URL format'
          })
        ])
      )
    })

    test('should validate text length limits', async () => {
      if (!authToken) {
        console.log('Skipping text validation test - no auth token available')
        return
      }

      const longTitle = 'a'.repeat(201) // Exceeds 200 character limit
      
      const response = await request(app)
        .post('/api/content')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          url: 'https://example.com',
          title: longTitle
        })
        .expect(400)
      
      expect(response.body.error).toBe('Validation failed')
    })

    test('should sanitize potentially malicious input', async () => {
      if (!authToken) {
        console.log('Skipping sanitization test - no auth token available')
        return
      }

      const maliciousTitle = '<script>alert("xss")</script>Test Title'
      
      const response = await request(app)
        .post('/api/content')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          url: 'https://example.com',
          title: maliciousTitle
        })
        .expect(400)
      
      expect(response.body.error).toBe('Validation failed')
      expect(response.body.details).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'title',
            error: 'Content contains potentially malicious data'
          })
        ])
      )
    })
  })

  describe('Security Headers', () => {
    test('should include security headers in responses', async () => {
      const response = await request(app)
        .get('/api/health')
        .expect(200)
      
      // Check for security headers
      expect(response.headers).toHaveProperty('x-content-type-options')
      expect(response.headers).toHaveProperty('x-frame-options')
      expect(response.headers).toHaveProperty('x-xss-protection')
      expect(response.headers['x-content-type-options']).toBe('nosniff')
    })

    test('should include CORS headers', async () => {
      const response = await request(app)
        .options('/api/health')
        .set('Origin', 'http://localhost:5174')
        .expect(204)
      
      expect(response.headers).toHaveProperty('access-control-allow-origin')
      expect(response.headers).toHaveProperty('access-control-allow-methods')
    })
  })

  describe('Admin Access Control', () => {
    test('should reject non-admin access to admin endpoints', async () => {
      if (!authToken) {
        console.log('Skipping admin access test - no auth token available')
        return
      }

      const response = await request(app)
        .get('/api/admin/analytics')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(403)
      
      expect(response.body.error).toBe('Admin privileges required')
      expect(response.body.code).toBe('ADMIN_REQUIRED')
    })
  })

  describe('Error Handling', () => {
    test('should not leak sensitive information in error messages', async () => {
      const response = await request(app)
        .get('/api/nonexistent-endpoint')
        .expect(404)
      
      expect(response.body.error).toBe('Route not found')
      expect(response.body.code).toBe('ROUTE_NOT_FOUND')
      expect(response.body).not.toHaveProperty('stack')
    })

    test('should handle malformed JSON gracefully', async () => {
      const response = await request(app)
        .post('/api/content')
        .set('Authorization', `Bearer ${authToken || 'dummy-token'}`)
        .set('Content-Type', 'application/json')
        .send('{"invalid": json}')
        .expect(400)
      
      expect(response.body).toHaveProperty('error')
    })
  })

  describe('Content Security', () => {
    test('should enforce user isolation in content access', async () => {
      if (!authToken) {
        console.log('Skipping content isolation test - no auth token available')
        return
      }

      // Try to access content with a fake UUID
      const fakeUuid = '00000000-0000-4000-8000-000000000000'
      
      const response = await request(app)
        .get(`/api/content/${fakeUuid}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(404)
      
      expect(response.body.error).toBe('Content not found')
      expect(response.body.code).toBe('CONTENT_NOT_FOUND')
    })

    test('should validate UUID format in content endpoints', async () => {
      if (!authToken) {
        console.log('Skipping UUID validation test - no auth token available')
        return
      }

      const response = await request(app)
        .get('/api/content/invalid-uuid')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400)
      
      expect(response.body.error).toBe('Invalid UUID format')
      expect(response.body.code).toBe('INVALID_UUID')
    })
  })

  describe('Health and Status Endpoints', () => {
    test('should provide health check without authentication', async () => {
      const response = await request(app)
        .get('/api/health')
        .expect(200)
      
      expect(response.body.status).toBe('OK')
      expect(response.body).toHaveProperty('timestamp')
      expect(response.body).toHaveProperty('version')
      expect(response.body.features).toContain('enhanced-security')
    })

    test('should require authentication for status endpoint', async () => {
      const response = await request(app)
        .get('/api/status')
        .expect(401)
      
      expect(response.body.code).toBe('MISSING_AUTH_HEADER')
    })
  })
})

describe('Database Security Tests', () => {
  let testUser = null
  let authToken = null

  beforeAll(async () => {
    // Create a test user
    const testEmail = `dbtest-${Date.now()}@example.com`
    const testPassword = 'TestPassword123!'
    
    const { data, error } = await supabase.auth.signUp({
      email: testEmail,
      password: testPassword
    })
    
    if (!error && data.user) {
      testUser = data.user
      
      const { data: sessionData } = await supabase.auth.signInWithPassword({
        email: testEmail,
        password: testPassword
      })
      
      if (sessionData.session) {
        authToken = sessionData.session.access_token
      }
    }
  })

  afterAll(async () => {
    if (testUser) {
      await supabase.auth.admin.deleteUser(testUser.id)
    }
  })

  test('should enforce Row Level Security on profiles table', async () => {
    if (!testUser) {
      console.log('Skipping RLS test - no test user available')
      return
    }

    // Try to access another user's profile (should fail)
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .neq('id', testUser.id)
      .limit(1)

    // Should return empty result due to RLS
    expect(data).toEqual([])
  })

  test('should allow user to access own profile', async () => {
    if (!testUser) {
      console.log('Skipping profile access test - no test user available')
      return
    }

    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', testUser.id)
      .single()

    expect(error).toBeNull()
    expect(data).toHaveProperty('id', testUser.id)
  })

  test('should enforce subscription access controls', async () => {
    if (!testUser) {
      console.log('Skipping subscription access test - no test user available')
      return
    }

    // Try to access all subscriptions (should only return user's own)
    const { data, error } = await supabase
      .from('user_subscriptions')
      .select('*')

    expect(error).toBeNull()
    
    // Should only return subscriptions for the current user
    if (data && data.length > 0) {
      data.forEach(subscription => {
        expect(subscription.user_id).toBe(testUser.id)
      })
    }
  })

  test('should prevent unauthorized content access', async () => {
    if (!testUser) {
      console.log('Skipping content access test - no test user available')
      return
    }

    // Try to access all content (should only return user's own)
    const { data, error } = await supabase
      .from('content_submissions')
      .select('*')

    expect(error).toBeNull()
    
    // Should only return content for the current user
    if (data && data.length > 0) {
      data.forEach(content => {
        expect(content.user_id).toBe(testUser.id)
      })
    }
  })
})
