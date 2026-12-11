<?php

namespace Nche\Guard;

/** PHP twin of the engine's grant cookie: AES-256-GCM, key = HKDF-SHA256(secret, salt=siteId, info="grant"). */
class Grants
{
    public static function key(string $secret, string $siteId): string
    {
        return hash_hkdf('sha256', $secret, 32, 'grant', $siteId);
    }

    public static function deviceHash(?string $token): ?string
    {
        return $token ? substr(hash('sha256', 'device:'.$token), 0, 32) : null;
    }

    public static function seal(string $key, array $grant): string
    {
        $iv = random_bytes(12);
        $tag = '';
        $ct = openssl_encrypt((string) json_encode($grant, JSON_UNESCAPED_SLASHES), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag, '', 16);

        return self::b64($iv.$tag.$ct);
    }

    public static function open(string $key, ?string $value, string $site, int $nowMs, int $epoch, ?string $device = null): ?array
    {
        if (! $value || strlen($value) > 2048) {
            return null;
        }
        $raw = base64_decode(strtr($value, '-_', '+/').str_repeat('=', (4 - strlen($value) % 4) % 4), true);
        if ($raw === false || strlen($raw) < 29) {
            return null;
        }
        $plain = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16));
        if ($plain === false) {
            return null;
        }
        $grant = json_decode($plain, true);
        if (! is_array($grant) || ($grant['s'] ?? null) !== $site || (int) ($grant['e'] ?? 0) < intdiv($nowMs, 1000) || (int) ($grant['ep'] ?? -1) !== $epoch) {
            return null;
        }
        if (! empty($grant['d']) && $grant['d'] !== self::deviceHash($device)) {
            return null;
        }

        return $grant;
    }

    /** @return array<int, array> */
    public static function openAll(string $key, ?string $cookie, string $site, int $nowMs, int $epoch, ?string $device = null): array
    {
        if (! $cookie) {
            return [];
        }
        $out = [];
        foreach (array_slice(explode('~', $cookie), 0, 6) as $part) {
            $grant = self::open($key, $part, $site, $nowMs, $epoch, $device);
            if ($grant) {
                $out[] = $grant;
            }
        }

        return $out;
    }

    public static function add(?string $cookie, string $sealed): string
    {
        $parts = array_values(array_filter(explode('~', (string) $cookie)));
        $parts[] = $sealed;

        return implode('~', array_slice($parts, -6));
    }

    private static function b64(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }
}
