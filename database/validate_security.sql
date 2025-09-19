-- ContentFlow AI - Database Security Validation Script
-- This script validates that all security measures are properly implemented

-- Check if RLS is enabled on all tables
SELECT 
    schemaname,
    tablename,
    rowsecurity as rls_enabled,
    CASE 
        WHEN rowsecurity THEN '✓ ENABLED'
        ELSE '✗ DISABLED'
    END as status
FROM pg_tables 
WHERE schemaname = 'public' 
AND tablename IN ('profiles', 'user_subscriptions', 'content_submissions', 'promotions', 'audit_log')
ORDER BY tablename;

-- Check RLS policies for each table
SELECT 
    schemaname,
    tablename,
    policyname,
    permissive,
    roles,
    cmd,
    qual,
    with_check
FROM pg_policies 
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- Validate that all functions are marked as SECURITY DEFINER where appropriate
SELECT 
    routine_name,
    routine_type,
    security_type,
    CASE 
        WHEN security_type = 'DEFINER' THEN '✓ SECURE'
        ELSE '⚠ CHECK REQUIRED'
    END as security_status
FROM information_schema.routines 
WHERE routine_schema = 'public'
AND routine_name IN (
    'handle_new_user',
    'handle_updated_at',
    'set_admin_user',
    'get_analytics_data',
    'track_promotion_view',
    'track_promotion_click',
    'get_user_subscription',
    'check_user_limits',
    'audit_trigger'
)
ORDER BY routine_name;

-- Check table constraints
SELECT 
    table_name,
    constraint_name,
    constraint_type,
    CASE 
        WHEN constraint_type = 'CHECK' THEN '✓ VALIDATION'
        WHEN constraint_type = 'FOREIGN KEY' THEN '✓ REFERENTIAL'
        WHEN constraint_type = 'UNIQUE' THEN '✓ UNIQUENESS'
        WHEN constraint_type = 'PRIMARY KEY' THEN '✓ PRIMARY'
        ELSE constraint_type
    END as constraint_status
FROM information_schema.table_constraints 
WHERE table_schema = 'public'
AND table_name IN ('profiles', 'user_subscriptions', 'content_submissions', 'promotions', 'audit_log')
ORDER BY table_name, constraint_type;

-- Check indexes for performance and security
SELECT 
    schemaname,
    tablename,
    indexname,
    indexdef,
    CASE 
        WHEN indexdef LIKE '%UNIQUE%' THEN '✓ UNIQUE INDEX'
        WHEN indexdef LIKE '%WHERE%' THEN '✓ PARTIAL INDEX'
        ELSE '✓ STANDARD INDEX'
    END as index_type
FROM pg_indexes 
WHERE schemaname = 'public'
AND tablename IN ('profiles', 'user_subscriptions', 'content_submissions', 'promotions', 'audit_log')
ORDER BY tablename, indexname;

-- Validate user permissions
SELECT 
    grantee,
    table_schema,
    table_name,
    privilege_type,
    is_grantable,
    CASE 
        WHEN grantee = 'anon' AND privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE') THEN '⚠ REVIEW REQUIRED'
        WHEN grantee = 'authenticated' AND privilege_type IN ('SELECT', 'INSERT', 'UPDATE') THEN '✓ APPROPRIATE'
        ELSE '✓ STANDARD'
    END as permission_status
FROM information_schema.role_table_grants 
WHERE table_schema = 'public'
AND table_name IN ('profiles', 'user_subscriptions', 'content_submissions', 'promotions', 'audit_log')
AND grantee IN ('anon', 'authenticated', 'service_role')
ORDER BY table_name, grantee, privilege_type;

-- Check for potential security issues
-- 1. Tables without RLS
SELECT 
    'Missing RLS' as issue_type,
    schemaname || '.' || tablename as object_name,
    'Table does not have Row Level Security enabled' as description,
    'HIGH' as severity
FROM pg_tables 
WHERE schemaname = 'public' 
AND tablename IN ('profiles', 'user_subscriptions', 'content_submissions', 'promotions', 'audit_log')
AND NOT rowsecurity

UNION ALL

-- 2. Functions without SECURITY DEFINER
SELECT 
    'Insecure Function' as issue_type,
    routine_name as object_name,
    'Function should be marked as SECURITY DEFINER' as description,
    'MEDIUM' as severity
FROM information_schema.routines 
WHERE routine_schema = 'public'
AND routine_name IN ('handle_new_user', 'set_admin_user', 'get_analytics_data')
AND security_type != 'DEFINER'

UNION ALL

-- 3. Overly permissive policies
SELECT 
    'Permissive Policy' as issue_type,
    schemaname || '.' || tablename || '.' || policyname as object_name,
    'Policy may be too permissive - review required' as description,
    'MEDIUM' as severity
FROM pg_policies 
WHERE schemaname = 'public'
AND (qual IS NULL OR qual = 'true')
AND cmd != 'SELECT'

ORDER BY severity DESC, issue_type;

-- Test RLS enforcement with sample queries
-- Note: These should be run in the context of different users to validate isolation

-- Summary report
SELECT 
    'SECURITY VALIDATION SUMMARY' as report_section,
    '' as details
UNION ALL
SELECT 
    '================================' as report_section,
    '' as details
UNION ALL
SELECT 
    'Tables with RLS enabled:' as report_section,
    COUNT(*)::text || ' of 5 expected'
FROM pg_tables 
WHERE schemaname = 'public' 
AND tablename IN ('profiles', 'user_subscriptions', 'content_submissions', 'promotions', 'audit_log')
AND rowsecurity

UNION ALL
SELECT 
    'Security policies created:' as report_section,
    COUNT(*)::text || ' policies'
FROM pg_policies 
WHERE schemaname = 'public'

UNION ALL
SELECT 
    'Secure functions:' as report_section,
    COUNT(*)::text || ' functions with SECURITY DEFINER'
FROM information_schema.routines 
WHERE routine_schema = 'public'
AND security_type = 'DEFINER'

UNION ALL
SELECT 
    'Performance indexes:' as report_section,
    COUNT(*)::text || ' indexes created'
FROM pg_indexes 
WHERE schemaname = 'public'
AND tablename IN ('profiles', 'user_subscriptions', 'content_submissions', 'promotions', 'audit_log')

UNION ALL
SELECT 
    'Audit logging:' as report_section,
    CASE 
        WHEN EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'audit_log' AND schemaname = 'public')
        THEN '✓ ENABLED'
        ELSE '✗ DISABLED'
    END
;

-- Final validation: Test that admin user exists
SELECT 
    'Admin user configured:' as validation_check,
    CASE 
        WHEN EXISTS (SELECT 1 FROM public.profiles WHERE is_admin = true)
        THEN '✓ ADMIN USER EXISTS'
        ELSE '✗ NO ADMIN USER FOUND'
    END as status;

-- Check for any remaining security warnings
SELECT 
    'SECURITY WARNINGS' as warning_section,
    '' as details
UNION ALL
SELECT 
    '=================' as warning_section,
    '' as details
UNION ALL
SELECT 
    'Check Supabase dashboard for any remaining warnings' as warning_section,
    'Review Performance Advisor and Security recommendations' as details;
