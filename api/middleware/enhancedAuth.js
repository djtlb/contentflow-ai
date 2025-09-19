import { createClient } from '@supabase/supabase-js'
import rateLimit from 'express-rate-limit'
import helmet from 'helmet'

// Initialize Supabase client with service role for server-side operations
const supabaseUrl = process.env.VITE_SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || (!supabaseServiceKey && !supabaseAnonKey)) {
  throw new Error('Missing required Supabase environment variables')
}

// Use service role key for server operations, fallback to anon key
const supabase = createClient(
  supabaseUrl, 
  supabaseServiceKey || supabaseAnonKey,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
)

// Rate limiting middleware
export const createRateLimit = (windowMs = 15 * 60 * 1000, max = 100) => {
  return rateLimit({
    windowMs,
    max,
    message: {
      error: 'Too many requests from this IP, please try again later.',
      retryAfter: Math.ceil(windowMs / 1000)
    },
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
      // Skip rate limiting for health checks
      return req.path === '/api/health'
    }
  })
}

// Security headers middleware
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https:"],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'", "https://*.supabase.co", "https://api.stripe.com"],
      frameSrc: ["'self'", "https://js.stripe.com"]
    }
  },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true
  }
})

// Enhanced authentication middleware
const enhancedAuthMiddleware = async (req, res, next) => {
  try {
    // Extract token from Authorization header
    const authHeader = req.headers.authorization
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ 
        error: 'Missing or invalid authorization header',
        code: 'MISSING_AUTH_HEADER'
      })
    }

    const token = authHeader.split(' ')[1]
    
    if (!token || token.length < 10) {
      return res.status(401).json({ 
        error: 'Invalid token format',
        code: 'INVALID_TOKEN_FORMAT'
      })
    }

    // Verify the JWT token with Supabase
    const { data: { user }, error } = await supabase.auth.getUser(token)
    
    if (error) {
      console.error('Auth verification error:', error.message)
      return res.status(401).json({ 
        error: 'Token verification failed',
        code: 'TOKEN_VERIFICATION_FAILED'
      })
    }

    if (!user) {
      return res.status(401).json({ 
        error: 'Invalid or expired token',
        code: 'INVALID_TOKEN'
      })
    }

    // Check if user account is active
    if (user.banned_until && new Date(user.banned_until) > new Date()) {
      return res.status(403).json({ 
        error: 'Account temporarily suspended',
        code: 'ACCOUNT_SUSPENDED'
      })
    }

    // Get user profile and subscription info
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single()

    if (profileError && profileError.code !== 'PGRST116') {
      console.error('Profile fetch error:', profileError)
      return res.status(500).json({ 
        error: 'Failed to fetch user profile',
        code: 'PROFILE_FETCH_ERROR'
      })
    }

    // Get user subscription
    const { data: subscription, error: subError } = await supabase
      .from('user_subscriptions')
      .select('*')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .single()

    if (subError && subError.code !== 'PGRST116') {
      console.error('Subscription fetch error:', subError)
    }

    // Add user data to request object
    req.user = {
      ...user,
      profile: profile || null,
      subscription: subscription || { plan_name: 'free', status: 'active' }
    }

    // Log successful authentication for audit
    if (process.env.NODE_ENV === 'production') {
      console.log(`Auth success: ${user.id} - ${req.method} ${req.path}`)
    }

    next()
    
  } catch (error) {
    console.error('Auth middleware error:', error)
    res.status(500).json({ 
      error: 'Authentication service error',
      code: 'AUTH_SERVICE_ERROR'
    })
  }
}

// Admin authentication middleware
export const adminAuthMiddleware = async (req, res, next) => {
  // First run the standard auth middleware
  await new Promise((resolve, reject) => {
    enhancedAuthMiddleware(req, res, (err) => {
      if (err) reject(err)
      else resolve()
    })
  }).catch(() => {
    return // Error already handled by enhancedAuthMiddleware
  })

  // Check if user is admin
  if (!req.user || !req.user.profile || !req.user.profile.is_admin) {
    return res.status(403).json({ 
      error: 'Admin privileges required',
      code: 'ADMIN_REQUIRED'
    })
  }

  next()
}

// Optional authentication middleware (for public endpoints that can benefit from user context)
export const optionalAuthMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      req.user = null
      return next()
    }

    const token = authHeader.split(' ')[1]
    
    if (!token) {
      req.user = null
      return next()
    }

    const { data: { user }, error } = await supabase.auth.getUser(token)
    
    if (error || !user) {
      req.user = null
      return next()
    }

    req.user = user
    next()
    
  } catch (error) {
    console.error('Optional auth middleware error:', error)
    req.user = null
    next()
  }
}

// Webhook authentication middleware for Stripe
export const webhookAuthMiddleware = (endpointSecret) => {
  return (req, res, next) => {
    const sig = req.headers['stripe-signature']
    
    if (!sig) {
      return res.status(400).json({ 
        error: 'Missing Stripe signature',
        code: 'MISSING_STRIPE_SIGNATURE'
      })
    }

    // Stripe signature verification will be handled in the route
    req.stripeSignature = sig
    req.endpointSecret = endpointSecret
    next()
  }
}

// Export the main middleware as default
export default enhancedAuthMiddleware

// Export supabase client for use in routes
export { supabase }
