<?php

namespace Nche\Guard;

class Engine
{
    public static function evaluate(array $ruleset, array $request): array
    {
        if (! empty($ruleset['panic']) && ($ruleset['panic_mode'] ?? 'block') === 'decoy') {
            return ['decision' => null, 'remote' => true];
        }
        if (! empty($ruleset['panic'])) {
            return ['decision' => self::block('panic'), 'remote' => false];
        }
        $remote = false;
        $rules = $ruleset['rules'] ?? [];
        usort($rules, fn ($a, $b) => ($a['priority'] ?? 100) <=> ($b['priority'] ?? 100));
        foreach ($rules as $rule) {
            if (empty($rule['enabled'])) {
                continue;
            }
            if (! self::scopeMatches((string) ($rule['scope'] ?? 'site'), (string) $request['path'])) {
                continue;
            }
            // Gates and schedule rules need grants, the decoy and server time: the API decides them.
            if (in_array($rule['type'], ['lock', 'face', 'captcha', 'time_window', 'allow_only'], true)) {
                return ['decision' => null, 'remote' => true];
            }
            if (in_array($rule['type'], ['rate_limit', 'login_guard'], true)) {
                $remote = true;
                continue;
            }
            $result = self::apply($rule, $ruleset, $request);
            if ($result === 'remote') {
                $remote = true;
                continue;
            }
            if (is_array($result)) {
                return ['decision' => $result, 'remote' => false];
            }
        }

        return $remote
            ? ['decision' => null, 'remote' => true]
            : ['decision' => self::allow('default'), 'remote' => false];
    }

    private static function apply(array $rule, array $ruleset, array $request): array|string|null
    {
        $values = self::values($rule);
        if ($rule['type'] === 'ip') {
            $ips = array_values(array_filter($values, fn ($value) => ! preg_match('/^[A-Za-z]{2}$/', $value)));
            if (! self::ipInList((string) $request['ip'], $ips)) {
                return null;
            }

            return self::action($rule, ($rule['action'] ?? 'block') === 'allow' ? 'ip_allow' : 'ip_block');
        }
        if ($rule['type'] === 'country') {
            $codes = array_map('strtoupper', array_filter($values, fn ($value) => (bool) preg_match('/^[A-Za-z]{2}$/', $value)));
            $country = strtoupper((string) ($request['country'] ?? ''));
            if ($country === '' || ! in_array($country, $codes, true)) {
                return null;
            }

            return self::action($rule, 'country_block');
        }
        if ($rule['type'] === 'ua') {
            $ua = (string) ($request['headers']['user-agent'] ?? '');
            $bot = self::matchBot($ua, $ruleset['bots'] ?? []);
            if (! $bot) {
                return null;
            }
            if ($bot['category'] === 'search_good' && ($bot['verify_method'] ?? '') === 'rdns') {
                return 'remote';
            }
            $categories = $rule['config']['categories'] ?? ['ai_crawler', 'ai_agent', 'headless', 'scraper'];
            if (! in_array($bot['category'], $categories, true)) {
                return null;
            }
            $reason = match ($bot['category']) {
                'headless' => 'headless_browser',
                'scraper' => 'scraper',
                'ai_agent' => 'ai_agent',
                default => 'ai_crawler',
            };

            return self::action($rule, $reason) + ['signals' => ['bot_name' => $bot['name'], 'bot_category' => $bot['category']]];
        }

        return null;
    }

    public static function ipInList(string $ip, array $values): bool
    {
        foreach ($values as $value) {
            if (self::ipMatches($ip, trim((string) $value))) {
                return true;
            }
        }

        return false;
    }

    public static function ipMatches(string $ip, string $rule): bool
    {
        if ($rule === '' || ! str_contains($rule, '/')) {
            return $ip === $rule;
        }
        [$base, $bits] = explode('/', $rule, 2);
        $bits = (int) $bits;
        $left = ip2long($ip);
        $right = ip2long($base);
        if ($left === false || $right === false || $bits < 0 || $bits > 32) {
            return false;
        }
        if ($bits === 0) {
            return true;
        }
        $mask = $bits === 32 ? -1 : (~0 << (32 - $bits));

        return ($left & $mask) === ($right & $mask);
    }

    public static function scopeMatches(string $scope, string $path): bool
    {
        if (in_array($scope, ['', 'site', '*', '/*'], true)) {
            return true;
        }
        $path = str_starts_with($path, '/') ? strtok($path, '?') : '/'.strtok($path, '?');
        $pattern = str_starts_with($scope, '/') ? $scope : '/'.$scope;
        if (str_ends_with($pattern, '/*')) {
            $base = substr($pattern, 0, -2) ?: '/';

            return $path === $base || str_starts_with($path, $base.'/');
        }
        $regex = '/^'.str_replace('\*', '.*', preg_quote($pattern, '/')).'$/';

        return (bool) preg_match($regex, (string) $path);
    }

    private static function matchBot(string $ua, array $bots): ?array
    {
        $best = null;
        $length = -1;
        foreach ($bots as $bot) {
            $pattern = (string) ($bot['ua_pattern'] ?? '');
            if ($pattern !== '' && stripos($ua, $pattern) !== false && strlen($pattern) > $length) {
                $best = $bot;
                $length = strlen($pattern);
            }
        }

        return $best;
    }

    private static function values(array $rule): array
    {
        $config = $rule['config'] ?? [];
        $values = [];
        foreach (['values', 'ips', 'countries', 'cidrs'] as $key) {
            if (isset($config[$key]) && is_array($config[$key])) {
                $values = array_merge($values, $config[$key]);
            }
        }

        return array_map('strval', $values);
    }

    private static function action(array $rule, string $reason): array
    {
        $action = $rule['action'] ?? 'block';

        return [
            'decision' => $action === 'allow' ? 'allow' : ($action === 'throttle' ? 'throttle' : 'block'),
            'status' => $action === 'throttle' ? 429 : ($action === 'allow' ? 200 : 403),
            'reason' => $reason,
            'rule_id' => $rule['id'] ?? null,
        ];
    }

    private static function allow(string $reason): array
    {
        return ['decision' => 'allow', 'status' => 200, 'reason' => $reason];
    }

    private static function block(string $reason): array
    {
        return ['decision' => 'block', 'status' => 403, 'reason' => $reason];
    }
}
