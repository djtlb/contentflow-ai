import express from 'express'
import { supabase } from '../middleware/enhancedAuth.js'
import { validateInput, validateRequestBody, logSecurityEvent, checkUserLimits } from '../utils/security.js'
import contentProcessor from '../utils/contentProcessor.js'

const router = express.Router()

// Validation schemas
const contentSubmissionSchema = {
  url: validateInput.url,
  title: (value) => validateInput.text(value, 200),
  description: (value) => validateInput.text(value, 1000)
}

const contentUpdateSchema = {
  status: (value) => validateInput.status(value, ['processing', 'completed', 'failed', 'pending'])
}

// Get user's content submissions with pagination and filtering
router.get('/', async (req, res) => {
  try {
    const userId = req.user.id
    const { 
      page = 1, 
      limit = 10, 
      status, 
      search,
      sortBy = 'created_at',
      sortOrder = 'desc'
    } = req.query

    // Validate pagination parameters
    const pageNum = Math.max(1, parseInt(page))
    const limitNum = Math.min(50, Math.max(1, parseInt(limit))) // Max 50 items per page
    const offset = (pageNum - 1) * limitNum

    // Validate sort parameters
    const allowedSortFields = ['created_at', 'updated_at', 'status', 'url']
    const sortField = allowedSortFields.includes(sortBy) ? sortBy : 'created_at'
    const sortDirection = sortOrder === 'asc' ? 'asc' : 'desc'

    // Build query
    let query = supabase
      .from('content_submissions')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .order(sortField, { ascending: sortDirection === 'asc' })
      .range(offset, offset + limitNum - 1)

    // Apply filters
    if (status && ['processing', 'completed', 'failed', 'pending'].includes(status)) {
      query = query.eq('status', status)
    }

    if (search && search.trim()) {
      const searchTerm = search.trim()
      query = query.or(`url.ilike.%${searchTerm}%,original_content.ilike.%${searchTerm}%`)
    }

    const { data, error, count } = await query

    if (error) {
      console.error('Content fetch error:', error)
      return res.status(500).json({ 
        error: 'Failed to fetch content',
        code: 'CONTENT_FETCH_ERROR'
      })
    }

    // Calculate pagination info
    const totalPages = Math.ceil(count / limitNum)
    const hasNextPage = pageNum < totalPages
    const hasPrevPage = pageNum > 1

    res.json({
      data,
      pagination: {
        currentPage: pageNum,
        totalPages,
        totalItems: count,
        itemsPerPage: limitNum,
        hasNextPage,
        hasPrevPage
      },
      filters: {
        status,
        search,
        sortBy: sortField,
        sortOrder: sortDirection
      }
    })

  } catch (error) {
    console.error('Content list error:', error)
    logSecurityEvent('CONTENT_LIST_ERROR', { error: error.message }, req)
    res.status(500).json({ 
      error: 'Failed to fetch content',
      code: 'INTERNAL_ERROR'
    })
  }
})

// Get specific content submission
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params
    const userId = req.user.id

    // Validate UUID
    const uuidValidation = validateInput.uuid(id)
    if (!uuidValidation.valid) {
      return res.status(400).json({
        error: uuidValidation.error,
        code: 'INVALID_UUID'
      })
    }

    const { data, error } = await supabase
      .from('content_submissions')
      .select('*')
      .eq('id', id)
      .eq('user_id', userId)
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ 
          error: 'Content not found',
          code: 'CONTENT_NOT_FOUND'
        })
      }
      console.error('Content fetch error:', error)
      return res.status(500).json({ 
        error: 'Failed to fetch content',
        code: 'CONTENT_FETCH_ERROR'
      })
    }

    res.json({ data })

  } catch (error) {
    console.error('Content get error:', error)
    logSecurityEvent('CONTENT_GET_ERROR', { error: error.message, contentId: req.params.id }, req)
    res.status(500).json({ 
      error: 'Failed to fetch content',
      code: 'INTERNAL_ERROR'
    })
  }
})

// Create new content submission
router.post('/', validateRequestBody(contentSubmissionSchema), async (req, res) => {
  try {
    const userId = req.user.id
    const { url, title, description } = req.body

    // Check user limits
    const userLimits = checkUserLimits(req.user, 'content_creation')
    
    // Get current month's content count
    const { data: existingContent, error: countError } = await supabase
      .from('content_submissions')
      .select('id', { count: 'exact' })
      .eq('user_id', userId)
      .gte('created_at', new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString())

    if (countError) {
      console.error('Content count error:', countError)
      return res.status(500).json({ 
        error: 'Failed to check content limits',
        code: 'LIMIT_CHECK_ERROR'
      })
    }

    const currentCount = existingContent?.length || 0
    const monthlyLimit = userLimits.content_per_month

    if (currentCount >= monthlyLimit) {
      logSecurityEvent('CONTENT_LIMIT_EXCEEDED', { 
        userId, 
        currentCount, 
        limit: monthlyLimit,
        plan: req.user.subscription?.plan_name 
      }, req)
      
      return res.status(429).json({
        error: 'Monthly content limit exceeded',
        code: 'CONTENT_LIMIT_EXCEEDED',
        details: {
          currentCount,
          limit: monthlyLimit,
          plan: req.user.subscription?.plan_name || 'free'
        }
      })
    }

    // Create content submission
    const { data, error } = await supabase
      .from('content_submissions')
      .insert({
        user_id: userId,
        url,
        original_content: title || '',
        status: 'pending'
      })
      .select()
      .single()

    if (error) {
      console.error('Content creation error:', error)
      return res.status(500).json({ 
        error: 'Failed to create content submission',
        code: 'CONTENT_CREATION_ERROR'
      })
    }

    // Log successful content creation
    logSecurityEvent('CONTENT_CREATED', { 
      contentId: data.id, 
      userId,
      url 
    }, req)

    // Start content processing asynchronously
    processContentAsync(data.id, url, userId)

    res.status(201).json({ 
      data,
      message: 'Content submission created successfully'
    })

  } catch (error) {
    console.error('Content creation error:', error)
    logSecurityEvent('CONTENT_CREATION_ERROR', { error: error.message }, req)
    res.status(500).json({ 
      error: 'Failed to create content submission',
      code: 'INTERNAL_ERROR'
    })
  }
})

// Update content submission status
router.patch('/:id', validateRequestBody(contentUpdateSchema), async (req, res) => {
  try {
    const { id } = req.params
    const userId = req.user.id
    const { status } = req.body

    // Validate UUID
    const uuidValidation = validateInput.uuid(id)
    if (!uuidValidation.valid) {
      return res.status(400).json({
        error: uuidValidation.error,
        code: 'INVALID_UUID'
      })
    }

    // Check if content exists and belongs to user
    const { data: existingContent, error: fetchError } = await supabase
      .from('content_submissions')
      .select('id, status')
      .eq('id', id)
      .eq('user_id', userId)
      .single()

    if (fetchError) {
      if (fetchError.code === 'PGRST116') {
        return res.status(404).json({ 
          error: 'Content not found',
          code: 'CONTENT_NOT_FOUND'
        })
      }
      console.error('Content fetch error:', fetchError)
      return res.status(500).json({ 
        error: 'Failed to fetch content',
        code: 'CONTENT_FETCH_ERROR'
      })
    }

    // Update content
    const { data, error } = await supabase
      .from('content_submissions')
      .update({ status })
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single()

    if (error) {
      console.error('Content update error:', error)
      return res.status(500).json({ 
        error: 'Failed to update content',
        code: 'CONTENT_UPDATE_ERROR'
      })
    }

    // Log content update
    logSecurityEvent('CONTENT_UPDATED', { 
      contentId: id, 
      userId,
      oldStatus: existingContent.status,
      newStatus: status
    }, req)

    res.json({ 
      data,
      message: 'Content updated successfully'
    })

  } catch (error) {
    console.error('Content update error:', error)
    logSecurityEvent('CONTENT_UPDATE_ERROR', { error: error.message, contentId: req.params.id }, req)
    res.status(500).json({ 
      error: 'Failed to update content',
      code: 'INTERNAL_ERROR'
    })
  }
})

// Delete content submission
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params
    const userId = req.user.id

    // Validate UUID
    const uuidValidation = validateInput.uuid(id)
    if (!uuidValidation.valid) {
      return res.status(400).json({
        error: uuidValidation.error,
        code: 'INVALID_UUID'
      })
    }

    // Check if content exists and belongs to user
    const { data: existingContent, error: fetchError } = await supabase
      .from('content_submissions')
      .select('id, url')
      .eq('id', id)
      .eq('user_id', userId)
      .single()

    if (fetchError) {
      if (fetchError.code === 'PGRST116') {
        return res.status(404).json({ 
          error: 'Content not found',
          code: 'CONTENT_NOT_FOUND'
        })
      }
      console.error('Content fetch error:', fetchError)
      return res.status(500).json({ 
        error: 'Failed to fetch content',
        code: 'CONTENT_FETCH_ERROR'
      })
    }

    // Delete content
    const { error } = await supabase
      .from('content_submissions')
      .delete()
      .eq('id', id)
      .eq('user_id', userId)

    if (error) {
      console.error('Content deletion error:', error)
      return res.status(500).json({ 
        error: 'Failed to delete content',
        code: 'CONTENT_DELETION_ERROR'
      })
    }

    // Log content deletion
    logSecurityEvent('CONTENT_DELETED', { 
      contentId: id, 
      userId,
      url: existingContent.url
    }, req)

    res.json({ 
      message: 'Content deleted successfully'
    })

  } catch (error) {
    console.error('Content deletion error:', error)
    logSecurityEvent('CONTENT_DELETION_ERROR', { error: error.message, contentId: req.params.id }, req)
    res.status(500).json({ 
      error: 'Failed to delete content',
      code: 'INTERNAL_ERROR'
    })
  }
})

// Get user's content statistics
router.get('/stats/overview', async (req, res) => {
  try {
    const userId = req.user.id

    // Get content statistics
    const { data: stats, error } = await supabase
      .from('content_submissions')
      .select('status')
      .eq('user_id', userId)

    if (error) {
      console.error('Stats fetch error:', error)
      return res.status(500).json({ 
        error: 'Failed to fetch statistics',
        code: 'STATS_FETCH_ERROR'
      })
    }

    // Calculate statistics
    const totalContent = stats.length
    const statusCounts = stats.reduce((acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1
      return acc
    }, {})

    // Get current month's count
    const currentMonth = new Date()
    const monthStart = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1)
    
    const { data: monthlyStats, error: monthlyError } = await supabase
      .from('content_submissions')
      .select('id', { count: 'exact' })
      .eq('user_id', userId)
      .gte('created_at', monthStart.toISOString())

    if (monthlyError) {
      console.error('Monthly stats error:', monthlyError)
    }

    const monthlyCount = monthlyStats?.length || 0
    const userLimits = checkUserLimits(req.user, 'content_creation')

    res.json({
      totalContent,
      monthlyContent: monthlyCount,
      monthlyLimit: userLimits.content_per_month,
      remainingThisMonth: Math.max(0, userLimits.content_per_month - monthlyCount),
      statusBreakdown: {
        pending: statusCounts.pending || 0,
        processing: statusCounts.processing || 0,
        completed: statusCounts.completed || 0,
        failed: statusCounts.failed || 0
      },
      plan: req.user.subscription?.plan_name || 'free'
    })

  } catch (error) {
    console.error('Stats error:', error)
    logSecurityEvent('STATS_ERROR', { error: error.message }, req)
    res.status(500).json({ 
      error: 'Failed to fetch statistics',
      code: 'INTERNAL_ERROR'
    })
  }
})

// Async function to process content
async function processContentAsync(contentId, url, userId) {
  try {
    // Update status to processing
    await supabase
      .from('content_submissions')
      .update({ status: 'processing' })
      .eq('id', contentId)

    // Process the content
    const result = await contentProcessor.processUrl(url)

    // Update with results
    await supabase
      .from('content_submissions')
      .update({
        status: 'completed',
        original_content: result.originalContent,
        generated_content: result.generatedContent
      })
      .eq('id', contentId)

    logSecurityEvent('CONTENT_PROCESSED', { 
      contentId, 
      userId,
      success: true
    })

  } catch (error) {
    console.error('Content processing error:', error)
    
    // Update status to failed
    await supabase
      .from('content_submissions')
      .update({ status: 'failed' })
      .eq('id', contentId)

    logSecurityEvent('CONTENT_PROCESSING_FAILED', { 
      contentId, 
      userId,
      error: error.message
    })
  }
}

export default router
