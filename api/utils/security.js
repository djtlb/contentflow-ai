import crypto from 'crypto'
import validator from 'validator'

// Security configuration
export const SECURITY_CONFIG = {
  // Rate limiting
  RATE_LIMIT: {
    WINDOW_MS: 15 * 60 * 1000, // 15 minutes
    MAX_REQUESTS: 100,
    STRICT_ENDPOINTS: {
      '/api/content': { windowMs: 5 * 60 * 1000, max: 10 }, // 10 requests per 5 minutes
      '/api/payments': { windowMs: 10 * 60 * 1000, max: 5 }, // 5 requests per 10 minutes
      '/api/admin': { windowMs: 5 * 60 * 1000, max: 20 } // 20 requests per 5 minutes
    }
  },
  
  // Content validation
  CONTENT_LIMITS: {
    MAX_URL_LENGTH: 2048,
    MAX_CONTENT_LENGTH: 50000, // 50KB
    MAX_TITLE_LENGTH: 200,
    MAX_MESSAGE_LENGTH: 1000
  },
  
  // File upload limits
  UPLOAD_LIMITS: {
    MAX_FILE_SIZE: 10 * 1024 * 1024, // 10MB
    ALLOWED_MIME_TYPES: [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'text/plain',
      'application/pdf'
    ]
  }
}

// Input validation utilities
export const validateInput = {
  // Email validation
  email: (email) => {
    if (!email || typeof email !== 'string') {
      return { valid: false, error: 'Email is required' }
    }
    
    if (!validator.isEmail(email)) {
      return { valid: false, error: 'Invalid email format' }
    }
    
    if (email.length > 254) {
      return { valid: false, error: 'Email too long' }
    }
    
    return { valid: true }
  },

  // URL validation
  url: (url) => {
    if (!url || typeof url !== 'string') {
      return { valid: false, error: 'URL is required' }
    }
    
    if (url.length > SECURITY_CONFIG.CONTENT_LIMITS.MAX_URL_LENGTH) {
      return { valid: false, error: 'URL too long' }
    }
    
    if (!validator.isURL(url, { 
      protocols: ['http', 'https'],
      require_protocol: true,
      require_valid_protocol: true
    })) {
      return { valid: false, error: 'Invalid URL format' }
    }
    
    return { valid: true }
  },

  // Text content validation
  text: (text, maxLength = SECURITY_CONFIG.CONTENT_LIMITS.MAX_CONTENT_LENGTH) => {
    if (text && typeof text !== 'string') {
      return { valid: false, error: 'Text must be a string' }
    }
    
    if (text && text.length > maxLength) {
      return { valid: false, error: `Text too long (max ${maxLength} characters)` }
    }
    
    // Check for potentially malicious content
    if (text && containsMaliciousContent(text)) {
      return { valid: false, error: 'Content contains potentially malicious data' }
    }
    
    return { valid: true }
  },

  // UUID validation
  uuid: (uuid) => {
    if (!uuid || typeof uuid !== 'string') {
      return { valid: false, error: 'UUID is required' }
    }
    
    if (!validator.isUUID(uuid, 4)) {
      return { valid: false, error: 'Invalid UUID format' }
    }
    
    return { valid: true }
  },

  // Plan name validation
  planName: (planName) => {
    const validPlans = ['free', 'starter', 'pro']
    
    if (!planName || typeof planName !== 'string') {
      return { valid: false, error: 'Plan name is required' }
    }
    
    if (!validPlans.includes(planName)) {
      return { valid: false, error: 'Invalid plan name' }
    }
    
    return { valid: true }
  },

  // Status validation
  status: (status, validStatuses) => {
    if (!status || typeof status !== 'string') {
      return { valid: false, error: 'Status is required' }
    }
    
    if (!validStatuses.includes(status)) {
      return { valid: false, error: 'Invalid status' }
    }
    
    return { valid: true }
  }
}

// Check for malicious content patterns
function containsMaliciousContent(text) {
  const maliciousPatterns = [
    /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
    /javascript:/gi,
    /on\w+\s*=/gi,
    /data:text\/html/gi,
    /vbscript:/gi,
    /expression\s*\(/gi
  ]
  
  return maliciousPatterns.some(pattern => pattern.test(text))
}

// Sanitize HTML content
export function sanitizeHtml(html) {
  if (!html || typeof html !== 'string') return ''
  
  // Remove script tags and event handlers
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/on\w+\s*=\s*["'][^"']*["']/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/vbscript:/gi, '')
    .replace(/data:text\/html/gi, '')
}

// Generate secure random tokens
export function generateSecureToken(length = 32) {
  return crypto.randomBytes(length).toString('hex')
}

// Hash sensitive data
export function hashData(data, salt = null) {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex')
  const hash = crypto.pbkdf2Sync(data, actualSalt, 10000, 64, 'sha512').toString('hex')
  return { hash, salt: actualSalt }
}

// Verify hashed data
export function verifyHash(data, hash, salt) {
  const verifyHash = crypto.pbkdf2Sync(data, salt, 10000, 64, 'sha512').toString('hex')
  return hash === verifyHash
}

// IP address validation and normalization
export function normalizeIpAddress(req) {
  const forwarded = req.headers['x-forwarded-for']
  const realIp = req.headers['x-real-ip']
  const remoteAddress = req.connection?.remoteAddress || req.socket?.remoteAddress
  
  let ip = forwarded || realIp || remoteAddress || 'unknown'
  
  // Handle comma-separated IPs (take the first one)
  if (typeof ip === 'string' && ip.includes(',')) {
    ip = ip.split(',')[0].trim()
  }
  
  // Remove IPv6 prefix for IPv4 addresses
  if (ip.startsWith('::ffff:')) {
    ip = ip.substring(7)
  }
  
  return ip
}

// Request logging for security monitoring
export function logSecurityEvent(eventType, details, req = null) {
  const timestamp = new Date().toISOString()
  const ip = req ? normalizeIpAddress(req) : 'unknown'
  const userAgent = req ? req.headers['user-agent'] : 'unknown'
  
  const logEntry = {
    timestamp,
    eventType,
    ip,
    userAgent,
    details
  }
  
  // In production, this should be sent to a proper logging service
  if (process.env.NODE_ENV === 'production') {
    console.log('SECURITY_EVENT:', JSON.stringify(logEntry))
  } else {
    console.log('Security Event:', logEntry)
  }
  
  return logEntry
}

// Middleware to validate request body
export function validateRequestBody(schema) {
  return (req, res, next) => {
    const errors = []
    
    for (const [field, validator] of Object.entries(schema)) {
      const value = req.body[field]
      const result = validator(value)
      
      if (!result.valid) {
        errors.push({ field, error: result.error })
      }
    }
    
    if (errors.length > 0) {
      logSecurityEvent('VALIDATION_FAILED', { errors, body: req.body }, req)
      return res.status(400).json({
        error: 'Validation failed',
        details: errors
      })
    }
    
    next()
  }
}

// Check if user has exceeded rate limits
export function checkUserLimits(user, action) {
  const plan = user.subscription?.plan_name || 'free'
  
  const limits = {
    free: {
      content_per_month: 5,
      api_calls_per_hour: 10
    },
    starter: {
      content_per_month: 50,
      api_calls_per_hour: 100
    },
    pro: {
      content_per_month: 500,
      api_calls_per_hour: 1000
    }
  }
  
  return limits[plan] || limits.free
}

// CORS configuration
export const corsConfig = {
  origin: function (origin, callback) {
    const allowedOrigins = [
      'http://localhost:3000',
      'http://localhost:5173',
      'http://localhost:5174',
      'https://contentflow-ai.vercel.app',
      'https://contentflow.ai'
    ]
    
    // Allow requests with no origin (mobile apps, etc.)
    if (!origin) return callback(null, true)
    
    if (allowedOrigins.includes(origin)) {
      callback(null, true)
    } else {
      callback(new Error('Not allowed by CORS'))
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
}

export default {
  SECURITY_CONFIG,
  validateInput,
  sanitizeHtml,
  generateSecureToken,
  hashData,
  verifyHash,
  normalizeIpAddress,
  logSecurityEvent,
  validateRequestBody,
  checkUserLimits,
  corsConfig
}
