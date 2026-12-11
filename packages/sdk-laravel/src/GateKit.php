<?php

namespace Nche\Guard;

/**
 * PHP twin of the Node GateKit: same-origin /{ui_prefix}/ handlers, one-time links, and gate rendering.
 * Framework-free (plain arrays in and out) so it can be tested without Laravel.
 * Request array: method, path, query (array), ip, headers (lowercase => string), cookies (array), body (array).
 * Response array: status, headers, cookies (Set-Cookie strings), body.
 */
class GateKit
{
    private const NO_STORE = ['Cache-Control' => 'private, no-store', 'X-Robots-Tag' => 'noindex, nofollow', 'Referrer-Policy' => 'same-origin'];

    /** @param object $client anything with call(string $path, array $body): array{status:int,json:?array} */
    public function __construct(private object $client, private string $secret, private bool $secure = true, private ?\Closure $now = null)
    {
    }

    private function nowMs(): int
    {
        return $this->now ? ($this->now)() : (int) floor(microtime(true) * 1000);
    }

    private function names(array $r): array
    {
        $b = preg_replace('/[^a-z0-9_-]/i', '', (string) ($r['cookie_name'] ?? 'wk')) ?: 'wk';

        return ['grant' => $b.'_g', 'device' => $b.'_d'];
    }

    private function prefix(array $r): string
    {
        return preg_replace('/[^a-z0-9_-]/i', '', (string) ($r['ui_prefix'] ?? '_s')) ?: '_s';
    }

    private function cookie(string $name, string $value, int $maxAge): string
    {
        return $name.'='.rawurlencode($value).'; Path=/; Max-Age='.$maxAge.'; HttpOnly; SameSite=Lax'.($this->secure ? '; Secure' : '');
    }

    public function look(array $r, array $req): array
    {
        return [
            'class_prefix' => $r['class_prefix'] ?? 'x', 'classes' => $r['ui_classes'] ?? [], 'messages' => $r['messages'] ?? [],
            'locale' => ($r['default_locale'] ?? 'en') !== 'en' ? $r['default_locale'] : null, 'accept_language' => $req['headers']['accept-language'] ?? '', 'nonce' => $req['nonce'] ?? null,
        ];
    }

    public function context(array $r, array $req): array
    {
        $names = $this->names($r);
        $set = [];
        $device = (string) ($req['cookies'][$names['device']] ?? '');
        if (! preg_match('/^[A-Za-z0-9_-]{16,64}$/', $device)) {
            $device = rtrim(strtr(base64_encode(random_bytes(18)), '+/', '-_'), '=');
            $set[] = $this->cookie($names['device'], $device, 400 * 86400);
        }
        $opened = Grants::openAll(Grants::key($this->secret, (string) $r['site_id']), $req['cookies'][$names['grant']] ?? null, (string) $r['site_id'], $this->nowMs(), (int) ($r['grant_epoch'] ?? 1), $device);
        $hash = Grants::deviceHash($device);

        return [
            'device_token' => $device,
            'grants' => array_map(fn ($g) => ['m' => $g['m'], 'g' => $g['g'], 'sc' => $g['sc']], $opened),
            'trusted' => in_array($hash, $r['trusted_devices'] ?? [], true),
            'set_cookies' => $set,
        ];
    }

    private function grantCookie(array $r, array $req, string $sealed, int $ttl): string
    {
        $n = $this->names($r)['grant'];

        return $this->cookie($n, Grants::add($req['cookies'][$n] ?? null, $sealed), max(60, min($ttl, 30 * 86400)));
    }

    private function out(int $status, string $body, string $type, array $cookies = [], array $headers = []): array
    {
        return ['status' => $status, 'headers' => array_merge(['Content-Type' => $type], self::NO_STORE, $headers), 'cookies' => $cookies, 'body' => $body];
    }

    private function json(array $payload, array $cookies = [], int $status = 200): array
    {
        return $this->out($status, (string) json_encode($payload), 'application/json', $cookies);
    }

    private function page(string $fragment, int $status, array $cookies = []): array
    {
        return $this->out($status, GatePages::document($fragment), 'text/html; charset=utf-8', $cookies);
    }

    private function redirect(string $to, array $cookies): array
    {
        return ['status' => 303, 'headers' => array_merge(['Location' => $to], self::NO_STORE), 'cookies' => $cookies, 'body' => ''];
    }

    public function link(array $r, array $req): ?array
    {
        $token = (string) ($req['query']['k'] ?? '');
        if ($token === '' || ! preg_match('/^[A-Za-z0-9_-]{16,200}$/', $token) || strtoupper($req['method']) !== 'GET') {
            return null;
        }
        $ctx = $this->context($r, $req);
        try {
            $res = $this->client->call('/v1/links/redeem', ['token' => $token, 'ip' => $req['ip'], 'device_token' => $ctx['device_token']]);
        } catch (\Throwable) {
            $res = ['json' => null];
        }
        $query = $req['query'];
        unset($query['k']);
        $cookies = $ctx['set_cookies'];
        if (($res['json']['ok'] ?? false) && ! empty($res['json']['grant'])) {
            $cookies[] = $this->grantCookie($r, $req, $res['json']['grant'], (int) ($res['json']['grant_ttl_s'] ?? 43200));
        }

        return $this->redirect($req['path'].($query ? '?'.http_build_query($query) : ''), $cookies);
    }

    public function render(array $r, array $req, array $decision, array $extraCookies = []): ?array
    {
        $look = $this->look($r, $req);
        $ui = $this->prefix($r);
        $returnTo = $req['path'].(! empty($req['query']) ? '?'.http_build_query($req['query']) : '');
        $kind = $decision['decision'] ?? '';
        if ($kind === 'decoy') {
            $d = GatePages::decoy($r['decoy'] ?? null);

            return $this->out(200, GatePages::document($d['html'], $d['title']), 'text/html; charset=utf-8', $extraCookies);
        }
        if ($kind !== 'challenge') {
            return null;
        }
        $gate = $decision['gate'] ?? '';
        $ruleId = (string) ($decision['rule_id'] ?? '');
        if ($gate === 'captcha') {
            return $this->page(GatePages::captcha($ui, $returnTo, $decision['scope'] ?? null, $look), 403, $extraCookies);
        }
        if ($gate === 'lock' && $ruleId !== '') {
            $rule = collect_rule($r, $ruleId);

            return $this->page(GatePages::lock($ui, $returnTo, $ruleId, (int) ($rule['config']['boxes'] ?? 2), 1, null, false, $r['honeypot'][0] ?? null, $look), 403, $extraCookies);
        }
        if ($gate === 'face' && $ruleId !== '') {
            return $this->page(GatePages::face($ui, $returnTo, $ruleId, $look), 403, $extraCookies);
        }

        return null;
    }

    public function route(array $r, array $req): ?array
    {
        $root = '/'.$this->prefix($r);
        $path = $req['path'];
        if ($path !== $root && ! str_starts_with($path, $root.'/')) {
            return null;
        }
        $sub = substr($path, strlen($root)) ?: '/';
        $method = strtoupper($req['method']);
        if ($method === 'GET' && $sub === '/c.js') {
            return ['status' => 200, 'headers' => ['Content-Type' => 'text/javascript; charset=utf-8', 'Cache-Control' => 'public, max-age=3600', 'X-Content-Type-Options' => 'nosniff'], 'cookies' => [], 'body' => (string) file_get_contents(__DIR__.'/../resources/c.js')];
        }
        if ($method === 'POST') {
            $origin = (string) ($req['headers']['origin'] ?? '');
            $host = (string) ($req['headers']['x-forwarded-host'] ?? $req['headers']['host'] ?? '');
            if ($origin !== '' && $host !== '' && preg_replace('#^https?://#', '', $origin) !== $host) {
                return $this->json(['ok' => false], [], 403);
            }
        }
        $ctx = $this->context($r, $req);
        $b = $req['body'] ?? [];
        $api = function (string $p, array $payload) use ($req, $ctx) {
            try {
                return $this->client->call($p, array_filter(array_merge(['ip' => $req['ip'], 'device_token' => $ctx['device_token']], $payload), fn ($v) => $v !== null));
            } catch (\Throwable) {
                return ['status' => 503, 'json' => null];
            }
        };
        $s = fn ($v, int $max) => is_string($v) && strlen($v) <= $max ? $v : null;
        $look = $this->look($r, $req);
        switch ($method.' '.$sub) {
            case 'POST /captcha/challenge':
                $res = $api('/v1/captcha/challenge', ['user_agent' => substr((string) ($req['headers']['user-agent'] ?? ''), 0, 512), 'accept_language' => substr((string) ($req['headers']['accept-language'] ?? ''), 0, 200), 'signals' => self::signals($b['signals'] ?? null)]);

                return $this->json($res['json'] ?? ['ok' => false], $ctx['set_cookies'], ($res['status'] ?? 0) === 200 ? 200 : (int) ($res['status'] ?: 503));
            case 'POST /captcha/verify':
                $res = $api('/v1/captcha/verify', ['token' => $s($b['token'] ?? null, 2048), 'nonce' => $s($b['nonce'] ?? null, 64), 'answer' => $s($b['answer'] ?? null, 32), 'scope' => $s($b['scope'] ?? null, 200)]);
                if (! ($res['json']['ok'] ?? false) || empty($res['json']['grant'])) {
                    return $this->json(['ok' => false], $ctx['set_cookies']);
                }

                return $this->json(['ok' => true, 'pass' => $res['json']['pass'] ?? null], array_merge($ctx['set_cookies'], [$this->grantCookie($r, $req, $res['json']['grant'], (int) ($res['json']['grant_ttl_s'] ?? 1800))]));
            case 'POST /lock':
                $codes = $b['codes'] ?? [];
                $codes = is_array($codes) ? $codes : [$codes];
                $round = ((int) ($b['round'] ?? 1)) === 2 ? 2 : 1;
                $returnTo = GatePages::safeReturn((string) ($b['r'] ?? '/'));
                $ruleId = (string) ($s($b['rule'] ?? null, 64) ?? '');
                $rule = collect_rule($r, $ruleId);
                $again = fn (bool $failed, ?string $state = null, int $next = 1) => $this->page(GatePages::lock($this->prefix($r), $returnTo, $ruleId, (int) ($rule['config']['boxes'] ?? 2), $next, $state, $failed, $r['honeypot'][0] ?? null, $look), 403, $ctx['set_cookies']);
                $trap = false;
                foreach ($r['honeypot'] ?? [] as $name) {
                    if (trim((string) ($b[$name] ?? '')) !== '') {
                        $trap = true;
                    }
                }
                if (! $rule || ($rule['type'] ?? '') !== 'lock' || $trap) {
                    return $again($round === 2);
                }
                $trusted = $ctx['trusted'] || (bool) array_filter($ctx['grants'], fn ($g) => $g['g'] === 'face' && $g['m'] === 'ok');
                $res = $api('/v1/lock/attempt', ['rule_id' => $ruleId, 'round' => $round, 'codes' => array_map(fn ($c) => $s($c, 512) ?? '', array_slice(array_values($codes), 0, 8)), 'state' => $s($b['state'] ?? null, 4096), 'face_grant' => $trusted ?: null]);
                $next = $res['json']['next'] ?? 1;
                if ($next === 2) {
                    return $again(false, $res['json']['state'] ?? null, 2);
                }
                if ($next === 'open' && ! empty($res['json']['grant'])) {
                    return $this->redirect($returnTo, array_merge($ctx['set_cookies'], [$this->grantCookie($r, $req, $res['json']['grant'], (int) ($res['json']['grant_ttl_s'] ?? 43200))]));
                }

                return $again($round === 2);
            case 'POST /face/challenge':
                return $this->json($api('/v1/face/challenge', ['pass' => $s($b['pass'] ?? null, 1024)])['json'] ?? ['ok' => false], $ctx['set_cookies']);
            case 'POST /face/verify':
                $frames = is_array($b['frames'] ?? null) ? array_map(fn ($f) => $s($f, 4096) ?? '', array_slice($b['frames'], 0, 8)) : [];
                $res = $api('/v1/face/verify', ['challenge' => $s($b['challenge'] ?? null, 2048), 'image' => $s($b['image'] ?? null, 700000), 'frames' => $frames, 'rule_id' => $s($b['rule_id'] ?? null, 64)]);
                $cookies = $ctx['set_cookies'];
                if (! empty($res['json']['grant'])) {
                    $cookies[] = $this->grantCookie($r, $req, $res['json']['grant'], (int) ($res['json']['grant_ttl_s'] ?? 43200));
                }
                $n = $res['json']['next'] ?? null;

                return $this->json(['next' => in_array($n, ['open', 'decoy'], true) ? $n : 'retry'], $cookies);
            case 'GET /e':
                return $this->page(GatePages::enrol($this->prefix($r), substr((string) ($req['query']['i'] ?? ''), 0, 200), (string) (getenv('FACE_CONSENT_VERSION') ?: 'v1'), $look), 200, $ctx['set_cookies']);
            case 'POST /face/enrol':
                $images = is_array($b['images'] ?? null) ? array_map(fn ($f) => $s($f, 700000) ?? '', array_slice($b['images'], 0, 5)) : [];
                $consent = is_array($b['consent'] ?? null) ? $b['consent'] : [];
                $res = $api('/v1/face/enrol', ['invite' => $s($b['invite'] ?? null, 200), 'images' => $images, 'consent' => array_filter(['accepted' => ($consent['accepted'] ?? false) === true, 'version' => $s($consent['version'] ?? null, 40) ?? 'v1', 'text_sha256' => $s($consent['text_sha256'] ?? null, 64), 'user_agent' => substr((string) ($req['headers']['user-agent'] ?? ''), 0, 300)], fn ($v) => $v !== null)]);

                return $this->json(['ok' => (bool) ($res['json']['ok'] ?? false), 'reason' => $res['json']['reason'] ?? null], $ctx['set_cookies']);
        }

        return null;
    }

    private static function signals(mixed $raw): ?array
    {
        if (! is_array($raw)) {
            return null;
        }
        $out = [];
        foreach (['languages', 'plugins', 'screen_w', 'screen_h', 'outer_w', 'fill_ms', 'pointer_events', 'key_events', 'tz_offset'] as $k) {
            if (is_int($raw[$k] ?? null)) {
                $out[$k] = max(-100000, min(100000000, $raw[$k]));
            }
        }
        foreach (['webdriver', 'mobile', 'touch', 'headless_hint'] as $k) {
            if (is_bool($raw[$k] ?? null)) {
                $out[$k] = $raw[$k];
            }
        }

        return $out ?: null;
    }
}

function collect_rule(array $r, string $id): ?array
{
    foreach ($r['rules'] ?? [] as $rule) {
        if (($rule['id'] ?? null) === $id) {
            return $rule;
        }
    }

    return null;
}
