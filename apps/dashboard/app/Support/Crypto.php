<?php

namespace App\Support;

class Crypto
{
    public static function master(): string
    {
        $raw = (string) config('nche.master_key');
        if (preg_match('/^[0-9a-fA-F]{64}$/', $raw)) {
            $key = hex2bin($raw);
        } else {
            $key = base64_decode($raw, true);
        }
        if (! is_string($key) || strlen($key) !== 32) {
            throw new \RuntimeException('NCHE_MASTER_KEY must be 32 bytes, base64 or hex.');
        }

        return $key;
    }

    public static function derive(string $purpose, ?string $keyId = null): string
    {
        $keyId ??= (string) config('nche.key_id', 'k1');

        return hash_hkdf('sha256', self::master(), 32, $purpose, $keyId);
    }

    public static function encrypt(string $plaintext, string $purpose): string
    {
        $keyId = (string) config('nche.key_id', 'k1');
        $iv = random_bytes(12);
        $tag = '';
        $ciphertext = openssl_encrypt($plaintext, 'aes-256-gcm', self::derive($purpose, $keyId), OPENSSL_RAW_DATA, $iv, $tag, '', 16);
        if ($ciphertext === false) {
            throw new \RuntimeException('Encryption failed.');
        }

        return 'v1.'.$keyId.'.'.self::b64($iv).'.'.self::b64($tag).'.'.self::b64($ciphertext);
    }

    public static function decrypt(string $blob, string $purpose): string
    {
        $parts = explode('.', $blob);
        if (count($parts) !== 5 || $parts[0] !== 'v1') {
            throw new \RuntimeException('Bad ciphertext.');
        }
        [, $keyId, $iv, $tag, $ciphertext] = $parts;
        $plain = openssl_decrypt(self::b64d($ciphertext), 'aes-256-gcm', self::derive($purpose, $keyId), OPENSSL_RAW_DATA, self::b64d($iv), self::b64d($tag));
        if ($plain === false) {
            throw new \RuntimeException('Decryption failed.');
        }

        return $plain;
    }

    public static function equals(string $known, string $given): bool
    {
        return hash_equals(strtolower($known), strtolower($given));
    }

    private static function b64(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }

    private static function b64d(string $value): string
    {
        $pad = strlen($value) % 4;
        if ($pad) {
            $value .= str_repeat('=', 4 - $pad);
        }
        $decoded = base64_decode(strtr($value, '-_', '+/'), true);

        return $decoded === false ? '' : $decoded;
    }
}
