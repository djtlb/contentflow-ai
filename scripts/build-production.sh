#!/bin/bash

# ContentFlow AI - Production Build Script
# This script prepares the application for production deployment

set -e

echo "🚀 Starting ContentFlow AI production build..."

# Check if we're in the right directory
if [ ! -f "package.json" ]; then
    echo "❌ Error: package.json not found. Please run this script from the project root."
    exit 1
fi

# Check for required environment variables
if [ -z "$OPENAI_API_KEY" ]; then
    echo "⚠️  Warning: OPENAI_API_KEY not set. Make sure to set it before deployment."
fi

# Clean previous builds
echo "🧹 Cleaning previous builds..."
rm -rf dist/
rm -rf api/node_modules/
rm -rf node_modules/

# Install frontend dependencies
echo "📦 Installing frontend dependencies..."
npm ci --production=false

# Install API dependencies
echo "📦 Installing API dependencies..."
cd api
npm ci --production=false
cd ..

# Run security audit
echo "🔒 Running security audit..."
npm audit --audit-level moderate || echo "⚠️  Security audit completed with warnings"

# Build frontend
echo "🏗️  Building frontend..."
npm run build

# Verify build output
if [ ! -d "dist" ]; then
    echo "❌ Error: Frontend build failed - dist directory not found"
    exit 1
fi

# Copy API files to dist for deployment
echo "📁 Preparing API for deployment..."
mkdir -p dist/api
cp -r api/* dist/api/
rm -rf dist/api/node_modules
rm -rf dist/api/tests

# Create production package.json for API
cat > dist/api/package.json << EOF
{
  "name": "contentflow-api",
  "version": "3.0.0",
  "description": "ContentFlow AI - Production API",
  "type": "module",
  "main": "server.js",
  "scripts": {
    "start": "node server.js"
  },
  "dependencies": {
    "@supabase/supabase-js": "^2.57.4",
    "axios": "^1.7.7",
    "cheerio": "^1.0.0",
    "cors": "^2.8.5",
    "dotenv": "^16.4.5",
    "express": "^4.21.1",
    "openai": "^4.67.3"
  },
  "engines": {
    "node": ">=18.0.0"
  }
}
EOF

# Create deployment info
echo "📋 Creating deployment info..."
cat > dist/DEPLOYMENT_INFO.md << EOF
# ContentFlow AI - Production Deployment

## Build Information
- Build Date: $(date)
- Node Version: $(node --version)
- NPM Version: $(npm --version)
- Git Commit: $(git rev-parse --short HEAD 2>/dev/null || echo "N/A")

## Deployment Checklist
- [ ] Update environment variables in production
- [ ] Configure Supabase production database
- [ ] Set up Stripe production webhooks
- [ ] Configure domain and SSL
- [ ] Set up monitoring and logging
- [ ] Test all functionality in production

## Environment Variables Required
- VITE_SUPABASE_URL
- VITE_SUPABASE_ANON_KEY
- SUPABASE_SERVICE_ROLE_KEY
- OPENAI_API_KEY
- VITE_STRIPE_PUBLISHABLE_KEY
- STRIPE_SECRET_KEY
- STRIPE_WEBHOOK_SECRET

## Security Features Enabled
- Row Level Security (RLS) on all database tables
- JWT token validation
- Input sanitization and validation
- Rate limiting
- Security headers
- Audit logging

## Performance Optimizations
- Gzip compression
- Static asset optimization
- Database query optimization
- Caching headers
EOF

# Create startup script
echo "🚀 Creating startup script..."
cat > dist/start.sh << 'EOF'
#!/bin/bash
echo "Starting ContentFlow AI..."
cd api
npm install --production
node server.js
EOF

chmod +x dist/start.sh

# Verify critical files exist
echo "✅ Verifying build..."
REQUIRED_FILES=(
    "dist/index.html"
    "dist/api/server.js"
    "dist/api/package.json"
    "dist/api/routes/content.js"
    "dist/api/utils/contentProcessor.js"
)

for file in "${REQUIRED_FILES[@]}"; do
    if [ ! -f "$file" ]; then
        echo "❌ Error: Required file missing: $file"
        exit 1
    fi
done

# Calculate build size
BUILD_SIZE=$(du -sh dist/ | cut -f1)
echo "📊 Build size: $BUILD_SIZE"

# Success message
echo ""
echo "✅ Production build completed successfully!"
echo ""
echo "📁 Build output: ./dist/"
echo "📊 Build size: $BUILD_SIZE"
echo ""
echo "🚀 Ready for deployment!"
echo ""
echo "Next steps:"
echo "1. Deploy to your hosting platform (Vercel, Netlify, etc.)"
echo "2. Configure production environment variables"
echo "3. Set up production database with the enhanced security schema"
echo "4. Configure Stripe webhooks for production"
echo "5. Test all functionality in production environment"
echo ""
EOF
