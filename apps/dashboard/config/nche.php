<?php

return [
    'dashboard_url' => env('NCHE_DASHBOARD_URL', env('APP_URL', 'http://localhost')),
    'api_base_url' => env('NCHE_API_BASE_URL', ''),
    'edge_cname' => env('NCHE_EDGE_CNAME_TARGET', ''),
    'ui_prefix' => env('UI_PREFIX', '_s'),
    'master_key' => env('NCHE_MASTER_KEY', ''),
    'key_id' => env('NCHE_KEY_ID', 'k1'),
    'payment_provider' => env('PAYMENT_PROVIDER', 'paystack'),
    'grace_days' => (int) env('BILLING_GRACE_DAYS', 5),
    'ceiling_multiplier' => (int) env('PLAN_HARD_CEILING_MULTIPLIER', 5),
    'edge_secret' => env('EDGE_SHARED_SECRET', ''),
    'face_consent_version' => env('FACE_CONSENT_VERSION', '2026-12'),
    'alerts' => [
        'min_interval_s' => (int) env('ALERT_MIN_INTERVAL_S', 600),
        'whatsapp_provider' => env('WHATSAPP_PROVIDER', ''),
        'whatsapp_token' => env('WHATSAPP_TOKEN', ''),
        'whatsapp_phone_id' => env('WHATSAPP_PHONE_NUMBER_ID', ''),
    ],
    'demo' => filter_var(env('NCHE_DEMO', false), FILTER_VALIDATE_BOOL),
    'paystack' => [
        'secret' => env('PAYSTACK_SECRET_KEY', ''),
        'public' => env('PAYSTACK_PUBLIC_KEY', ''),
        'webhook_secret' => env('PAYSTACK_WEBHOOK_SECRET', ''),
    ],
    'monnify' => [
        'api_key' => env('MONNIFY_API_KEY', ''),
        'secret' => env('MONNIFY_SECRET_KEY', ''),
        'contract_code' => env('MONNIFY_CONTRACT_CODE', ''),
        'base_url' => env('MONNIFY_BASE_URL', ''),
    ],
    'plans' => [
        'free' => ['name' => 'Free', 'price_kobo_monthly' => (int) env('PLAN_FREE_KOBO', 0), 'checkout' => false, 'limits' => ['sites' => 1, 'decisions' => (int) env('PLAN_FREE_DECISIONS', 10000), 'log_days' => 7, 'captcha' => true, 'badge' => true, 'decoy' => false, 'links' => false, 'lock' => false, 'face' => false, 'proxy' => false, 'whatsapp' => false, 'lock_min_boxes' => 2]],
        'starter' => ['name' => 'Starter', 'price_kobo_monthly' => (int) env('PLAN_STARTER_KOBO', 750000), 'checkout' => true, 'limits' => ['sites' => 3, 'decisions' => (int) env('PLAN_STARTER_DECISIONS', 250000), 'log_days' => 30, 'captcha' => true, 'badge' => false, 'decoy' => true, 'links' => true, 'lock' => false, 'face' => false, 'proxy' => false, 'whatsapp' => false, 'lock_min_boxes' => 2]],
        'pro' => ['name' => 'Pro', 'price_kobo_monthly' => (int) env('PLAN_PRO_KOBO', 2500000), 'checkout' => true, 'limits' => ['sites' => 10, 'decisions' => (int) env('PLAN_PRO_DECISIONS', 2000000), 'log_days' => 90, 'captcha' => true, 'badge' => false, 'decoy' => true, 'links' => true, 'lock' => true, 'face' => false, 'proxy' => true, 'whatsapp' => true, 'lock_min_boxes' => 2]],
        'elite' => ['name' => 'Elite', 'price_kobo_monthly' => (int) env('PLAN_ELITE_KOBO', 7500000), 'checkout' => filter_var(env('PLAN_ELITE_CHECKOUT', true), FILTER_VALIDATE_BOOL), 'limits' => ['sites' => 5, 'decisions' => (int) env('PLAN_ELITE_DECISIONS', 5000000), 'log_days' => 365, 'captcha' => true, 'badge' => false, 'decoy' => true, 'links' => true, 'lock' => true, 'face' => true, 'proxy' => true, 'whatsapp' => true, 'lock_min_boxes' => 3, 'face_monthly_cap' => (int) env('FACE_MONTHLY_CAP', 1000)]],
    ],
];
