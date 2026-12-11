<?php

namespace App\Support;

/**
 * Decoys must be harmless: no forms, scripts, frames, password fields or imitations of banks,
 * payment brands or login pages. Returns a list of problems; empty means the decoy is accepted.
 */
class DecoyPolicy
{
    private const BRANDS = [
        'paypal', 'paystack', 'flutterwave', 'monnify', 'opay', 'palmpay', 'moniepoint', 'kuda', 'gtbank', 'guaranty trust', 'access bank',
        'zenith bank', 'first bank', 'firstbank', 'uba ', 'united bank for africa', 'fidelity bank', 'sterling bank', 'wema', 'stanbic', 'ecobank',
        'union bank', 'polaris', 'fcmb', 'chase', 'barclays', 'hsbc', 'wells fargo', 'bank of america', 'visa', 'mastercard', 'verve', 'apple id',
        'icloud', 'google account', 'gmail', 'microsoft account', 'outlook', 'office 365', 'facebook', 'instagram', 'whatsapp', 'netflix', 'amazon',
        'binance', 'coinbase', 'metamask',
    ];

    private const LOGIN_WORDS = ['sign in', 'log in', 'login', 'password', 'passcode', 'one-time pin', 'otp', 'verify your account', 'bvn', 'card number', 'cvv', 'pin'];

    /** @return array<int, string> */
    public static function problems(string $html): array
    {
        $problems = [];
        $lower = mb_strtolower($html);
        if (preg_match('/<\s*(script|iframe|frame|object|embed|form|input|button|textarea|select|meta|link|base)\b/i', $html)) {
            $problems[] = 'Decoys cannot contain scripts, frames, forms or inputs.';
        }
        if (preg_match('/\bon[a-z]+\s*=/i', $html) || str_contains($lower, 'javascript:')) {
            $problems[] = 'Decoys cannot contain event handlers or javascript: links.';
        }
        foreach (self::LOGIN_WORDS as $word) {
            if (preg_match('/\b'.preg_quote($word, '/').'\b/i', $lower)) {
                $problems[] = 'Decoys cannot look like a login or payment page ("'.$word.'").';
                break;
            }
        }
        foreach (self::BRANDS as $brand) {
            if (str_contains($lower, $brand)) {
                $problems[] = 'Decoys cannot imitate other brands or banks ("'.trim($brand).'").';
                break;
            }
        }
        if (strlen($html) > 20000) {
            $problems[] = 'Keep the decoy under 20 KB.';
        }

        return $problems;
    }

    /** Strips anything risky that slipped through and keeps simple formatting tags. */
    public static function clean(string $html): string
    {
        $allowed = '<h1><h2><h3><h4><p><a><ul><ol><li><strong><em><b><i><br><hr><section><article><div><span><img><figure><figcaption><blockquote><small><time><table><thead><tbody><tr><td><th>';
        $out = strip_tags($html, $allowed);
        $out = preg_replace('/\son[a-z]+\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)/i', '', $out) ?? '';

        return preg_replace('/javascript:/i', '', $out) ?? '';
    }
}
