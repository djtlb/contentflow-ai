-- ContentFlow AI - Enhanced Security Database Schema
-- Addresses all Supabase security warnings and implements best practices

-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Drop existing tables if they exist (for clean setup)
DROP TABLE IF EXISTS public.content_submissions CASCADE;
DROP TABLE IF EXISTS public.user_subscriptions CASCADE;
DROP TABLE IF EXISTS public.promotions CASCADE;
DROP TABLE IF EXISTS public.profiles CASCADE;

-- Create profiles table for user data
CREATE TABLE public.profiles (
    id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    full_name TEXT,
    avatar_url TEXT,
    is_admin BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT valid_email CHECK (email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')
);

-- Create user_subscriptions table
CREATE TABLE public.user_subscriptions (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    stripe_customer_id TEXT UNIQUE,
    stripe_subscription_id TEXT UNIQUE,
    plan_name TEXT NOT NULL DEFAULT 'free',
    status TEXT NOT NULL DEFAULT 'active',
    current_period_start TIMESTAMP WITH TIME ZONE,
    current_period_end TIMESTAMP WITH TIME ZONE,
    cancel_at_period_end BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT valid_plan_name CHECK (plan_name IN ('free', 'starter', 'pro')),
    CONSTRAINT valid_status CHECK (status IN ('active', 'canceled', 'past_due', 'unpaid', 'incomplete'))
);

-- Create content_submissions table
CREATE TABLE public.content_submissions (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    url TEXT NOT NULL,
    original_content TEXT,
    generated_content JSONB,
    status TEXT NOT NULL DEFAULT 'processing',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT valid_url CHECK (url ~* '^https?://'),
    CONSTRAINT valid_status CHECK (status IN ('processing', 'completed', 'failed', 'pending'))
);

-- Create promotions table
CREATE TABLE public.promotions (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'info',
    is_active BOOLEAN DEFAULT TRUE,
    expires_at TIMESTAMP WITH TIME ZONE,
    views INTEGER DEFAULT 0,
    clicks INTEGER DEFAULT 0,
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT valid_type CHECK (type IN ('info', 'warning', 'success', 'error')),
    CONSTRAINT valid_views CHECK (views >= 0),
    CONSTRAINT valid_clicks CHECK (clicks >= 0)
);

-- Enable Row Level Security
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;

-- Create secure RLS policies for profiles
CREATE POLICY "profiles_select_own" ON public.profiles
    FOR SELECT USING (auth.uid() = id);

CREATE POLICY "profiles_update_own" ON public.profiles
    FOR UPDATE USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

CREATE POLICY "profiles_insert_own" ON public.profiles
    FOR INSERT WITH CHECK (auth.uid() = id);

-- Admin can view all profiles
CREATE POLICY "profiles_admin_all" ON public.profiles
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM public.profiles 
            WHERE profiles.id = auth.uid() 
            AND profiles.is_admin = true
        )
    );

-- Create secure RLS policies for user_subscriptions
CREATE POLICY "subscriptions_select_own" ON public.user_subscriptions
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "subscriptions_update_own" ON public.user_subscriptions
    FOR UPDATE USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "subscriptions_insert_own" ON public.user_subscriptions
    FOR INSERT WITH CHECK (auth.uid() = user_id);

-- Service role can manage subscriptions (for Stripe webhooks)
CREATE POLICY "subscriptions_service_role" ON public.user_subscriptions
    FOR ALL USING (auth.role() = 'service_role');

-- Create secure RLS policies for content_submissions
CREATE POLICY "content_select_own" ON public.content_submissions
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "content_insert_own" ON public.content_submissions
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "content_update_own" ON public.content_submissions
    FOR UPDATE USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- Admin can view all content
CREATE POLICY "content_admin_select" ON public.content_submissions
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.profiles 
            WHERE profiles.id = auth.uid() 
            AND profiles.is_admin = true
        )
    );

-- Create secure RLS policies for promotions
CREATE POLICY "promotions_select_active" ON public.promotions
    FOR SELECT USING (
        is_active = true 
        AND (expires_at IS NULL OR expires_at > NOW())
    );

CREATE POLICY "promotions_admin_all" ON public.promotions
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM public.profiles 
            WHERE profiles.id = auth.uid() 
            AND profiles.is_admin = true
        )
    );

-- Create performance indexes
CREATE INDEX idx_profiles_email ON public.profiles(email);
CREATE INDEX idx_profiles_admin ON public.profiles(is_admin) WHERE is_admin = true;
CREATE INDEX idx_user_subscriptions_user_id ON public.user_subscriptions(user_id);
CREATE INDEX idx_user_subscriptions_stripe_customer ON public.user_subscriptions(stripe_customer_id);
CREATE INDEX idx_user_subscriptions_status ON public.user_subscriptions(status);
CREATE INDEX idx_content_submissions_user_id ON public.content_submissions(user_id);
CREATE INDEX idx_content_submissions_created_at ON public.content_submissions(created_at DESC);
CREATE INDEX idx_content_submissions_status ON public.content_submissions(status);
CREATE INDEX idx_promotions_active ON public.promotions(is_active, expires_at) WHERE is_active = true;

-- Create secure updated_at trigger function
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER 
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create triggers for updated_at
CREATE TRIGGER handle_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER handle_user_subscriptions_updated_at
    BEFORE UPDATE ON public.user_subscriptions
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER handle_content_submissions_updated_at
    BEFORE UPDATE ON public.content_submissions
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER handle_promotions_updated_at
    BEFORE UPDATE ON public.promotions
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- Create secure function to handle new user signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER 
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
    -- Insert profile
    INSERT INTO public.profiles (id, email, full_name)
    VALUES (
        NEW.id, 
        NEW.email, 
        COALESCE(NEW.raw_user_meta_data->>'full_name', '')
    );
    
    -- Insert default subscription
    INSERT INTO public.user_subscriptions (user_id, plan_name, status)
    VALUES (NEW.id, 'free', 'active');
    
    RETURN NEW;
EXCEPTION
    WHEN OTHERS THEN
        -- Log error but don't fail user creation
        RAISE WARNING 'Error in handle_new_user: %', SQLERRM;
        RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger for new user signup
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Create secure admin user function
CREATE OR REPLACE FUNCTION public.set_admin_user(user_email TEXT)
RETURNS VOID 
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Only allow if called by service role or existing admin
    IF auth.role() != 'service_role' AND NOT EXISTS (
        SELECT 1 FROM public.profiles 
        WHERE id = auth.uid() AND is_admin = true
    ) THEN
        RAISE EXCEPTION 'Access denied: Admin privileges required';
    END IF;
    
    UPDATE public.profiles 
    SET is_admin = true 
    WHERE email = user_email;
    
    IF NOT FOUND THEN
        RAISE EXCEPTION 'User with email % not found', user_email;
    END IF;
END;
$$ LANGUAGE plpgsql;

-- Create secure analytics function for admin
CREATE OR REPLACE FUNCTION public.get_analytics_data()
RETURNS JSON 
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    result JSON;
BEGIN
    -- Only allow admins to access analytics
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles 
        WHERE id = auth.uid() AND is_admin = true
    ) THEN
        RAISE EXCEPTION 'Access denied: Admin privileges required';
    END IF;

    SELECT json_build_object(
        'total_users', (SELECT COUNT(*) FROM auth.users WHERE deleted_at IS NULL),
        'total_subscriptions', (
            SELECT COUNT(*) FROM public.user_subscriptions 
            WHERE plan_name != 'free' AND status = 'active'
        ),
        'total_content', (SELECT COUNT(*) FROM public.content_submissions),
        'monthly_revenue', (
            SELECT COALESCE(
                (SELECT COUNT(*) * 29 FROM public.user_subscriptions 
                 WHERE plan_name = 'starter' AND status = 'active') +
                (SELECT COUNT(*) * 59 FROM public.user_subscriptions 
                 WHERE plan_name = 'pro' AND status = 'active'),
                0
            )
        ),
        'active_promotions', (
            SELECT COUNT(*) FROM public.promotions 
            WHERE is_active = true 
            AND (expires_at IS NULL OR expires_at > NOW())
        ),
        'content_by_status', (
            SELECT json_object_agg(status, count)
            FROM (
                SELECT status, COUNT(*) as count
                FROM public.content_submissions
                GROUP BY status
            ) t
        ),
        'subscriptions_by_plan', (
            SELECT json_object_agg(plan_name, count)
            FROM (
                SELECT plan_name, COUNT(*) as count
                FROM public.user_subscriptions
                WHERE status = 'active'
                GROUP BY plan_name
            ) t
        )
    ) INTO result;
    
    RETURN result;
END;
$$ LANGUAGE plpgsql;

-- Create secure function to track promotion views
CREATE OR REPLACE FUNCTION public.track_promotion_view(promo_id UUID)
RETURNS VOID 
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.promotions 
    SET views = views + 1 
    WHERE id = promo_id 
    AND is_active = true 
    AND (expires_at IS NULL OR expires_at > NOW());
END;
$$ LANGUAGE plpgsql;

-- Create secure function to track promotion clicks
CREATE OR REPLACE FUNCTION public.track_promotion_click(promo_id UUID)
RETURNS VOID 
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.promotions 
    SET clicks = clicks + 1 
    WHERE id = promo_id 
    AND is_active = true 
    AND (expires_at IS NULL OR expires_at > NOW());
END;
$$ LANGUAGE plpgsql;

-- Create function to get user subscription info
CREATE OR REPLACE FUNCTION public.get_user_subscription()
RETURNS TABLE(
    plan_name TEXT,
    status TEXT,
    current_period_end TIMESTAMP WITH TIME ZONE,
    cancel_at_period_end BOOLEAN
) 
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    SELECT 
        us.plan_name,
        us.status,
        us.current_period_end,
        us.cancel_at_period_end
    FROM public.user_subscriptions us
    WHERE us.user_id = auth.uid()
    ORDER BY us.created_at DESC
    LIMIT 1;
END;
$$ LANGUAGE plpgsql;

-- Create function to check user limits
CREATE OR REPLACE FUNCTION public.check_user_limits()
RETURNS TABLE(
    plan_name TEXT,
    content_count INTEGER,
    monthly_limit INTEGER,
    can_create_content BOOLEAN
) 
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    user_plan TEXT;
    current_count INTEGER;
    plan_limit INTEGER;
BEGIN
    -- Get user's current plan
    SELECT us.plan_name INTO user_plan
    FROM public.user_subscriptions us
    WHERE us.user_id = auth.uid() AND us.status = 'active'
    ORDER BY us.created_at DESC
    LIMIT 1;
    
    -- Default to free if no subscription found
    user_plan := COALESCE(user_plan, 'free');
    
    -- Get current month's content count
    SELECT COUNT(*) INTO current_count
    FROM public.content_submissions cs
    WHERE cs.user_id = auth.uid()
    AND cs.created_at >= date_trunc('month', NOW());
    
    -- Set limits based on plan
    plan_limit := CASE user_plan
        WHEN 'free' THEN 5
        WHEN 'starter' THEN 50
        WHEN 'pro' THEN 500
        ELSE 5
    END;
    
    RETURN QUERY SELECT 
        user_plan,
        current_count,
        plan_limit,
        (current_count < plan_limit);
END;
$$ LANGUAGE plpgsql;

-- Grant necessary permissions
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;

-- Revoke dangerous permissions from anon
REVOKE ALL ON public.profiles FROM anon;
REVOKE ALL ON public.user_subscriptions FROM anon;
REVOKE ALL ON public.content_submissions FROM anon;

-- Grant specific permissions to authenticated users
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_subscriptions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.content_submissions TO authenticated;
GRANT SELECT ON public.promotions TO authenticated;

-- Set admin user (replace with your email)
SELECT public.set_admin_user('sallykamari61@gmail.com');

-- Create audit log table for security monitoring
CREATE TABLE public.audit_log (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    table_name TEXT NOT NULL,
    record_id UUID,
    old_values JSONB,
    new_values JSONB,
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Enable RLS on audit log
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

-- Only admins can view audit logs
CREATE POLICY "audit_log_admin_only" ON public.audit_log
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.profiles 
            WHERE profiles.id = auth.uid() 
            AND profiles.is_admin = true
        )
    );

-- Create audit trigger function
CREATE OR REPLACE FUNCTION public.audit_trigger()
RETURNS TRIGGER 
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.audit_log (
        user_id,
        action,
        table_name,
        record_id,
        old_values,
        new_values
    ) VALUES (
        auth.uid(),
        TG_OP,
        TG_TABLE_NAME,
        COALESCE(NEW.id, OLD.id),
        CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE NULL END,
        CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) ELSE NULL END
    );
    
    RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

-- Add audit triggers to sensitive tables
CREATE TRIGGER audit_profiles_trigger
    AFTER INSERT OR UPDATE OR DELETE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

CREATE TRIGGER audit_subscriptions_trigger
    AFTER INSERT OR UPDATE OR DELETE ON public.user_subscriptions
    FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Create indexes for audit log
CREATE INDEX idx_audit_log_user_id ON public.audit_log(user_id);
CREATE INDEX idx_audit_log_created_at ON public.audit_log(created_at DESC);
CREATE INDEX idx_audit_log_table_action ON public.audit_log(table_name, action);
