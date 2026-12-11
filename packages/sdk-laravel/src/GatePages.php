<?php

namespace Nche\Guard;

/**
 * PHP twin of @nche/ui gate pages. Same markup, same client script (resources/c.js) and same strings
 * (resources/locales.json), both copied from packages/ui and checked by tests. No product name anywhere.
 */
class GatePages
{
    private static ?array $locales = null;

    public static function locales(): array
    {
        return self::$locales ??= json_decode((string) file_get_contents(__DIR__.'/../resources/locales.json'), true);
    }

    public static function locale(array $look): string
    {
        $tags = array_merge([$look['locale'] ?? ''], array_map(fn ($p) => strtolower(trim(explode(';', $p)[0])), explode(',', (string) ($look['accept_language'] ?? ''))));
        foreach ($tags as $tag) {
            $base = explode('-', (string) $tag)[0];
            if ($base !== '' && isset(self::locales()[$base])) {
                return $base;
            }
        }

        return 'en';
    }

    public static function t(array $look, string $key, array $vars = []): string
    {
        $l = self::locale($look);
        $raw = $look['messages'][$l][$key] ?? self::locales()[$l][$key] ?? $look['messages']['en'][$key] ?? self::locales()['en'][$key] ?? $key;

        return preg_replace_callback('/\{(\w+)\}/', fn ($m) => $vars[$m[1]] ?? '', $raw);
    }

    private static function e(string $v): string
    {
        return htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }

    private static function prefix(array $look): string
    {
        $p = preg_replace('/[^a-z0-9_-]/i', '', (string) ($look['class_prefix'] ?? 'x'));

        return ($p === '' || stripos($p, 'nche') !== false) ? 'x' : $p;
    }

    private static function cls(string $base, ?string $extra): string
    {
        $more = array_filter(preg_split('/\s+/', trim((string) $extra)) ?: [], fn ($c) => $c !== '' && stripos($c, 'nche') === false && preg_match('/^[a-zA-Z0-9_:>\[\]\/.-]+$/', $c));

        return self::e(implode(' ', array_merge([$base], $more)));
    }

    private static function nonce(array $look): string
    {
        $n = (string) ($look['nonce'] ?? '');

        return preg_match('/^[A-Za-z0-9+\/=_-]{8,128}$/', $n) ? ' nonce="'.self::e($n).'"' : '';
    }

    private static function ui(string $prefix): string
    {
        $c = preg_replace('/[^a-z0-9_-]/i', '', $prefix);

        return '/'.($c ?: '_s');
    }

    public static function safeReturn(string $path): string
    {
        return (str_starts_with($path, '/') && ! str_starts_with($path, '//') && ! preg_match('/[\r\n]/', $path)) ? $path : '/';
    }

    private static function css(string $p): string
    {
        return ".$p-card{font:inherit;color:var(--x-text,inherit);background:var(--x-field-bg,transparent);border:1px solid var(--x-border,color-mix(in srgb, currentColor 25%, transparent));border-radius:var(--x-radius,.4em);padding:var(--x-space,1.1em 1.25em)}.$p-title{font:inherit;font-size:1.35em;color:inherit;margin:0 0 .45em}.$p-body{font:inherit;color:inherit;margin:0;line-height:1.45}.$p-button{font:inherit;color:var(--x-accent-text,Canvas);background:var(--x-accent,currentColor);border-radius:var(--x-radius,.4em);border:0;padding:.55em .9em;cursor:pointer;margin-top:.9em}.$p-gate{max-width:28rem;margin:2rem auto}.$p-row{display:flex;gap:.5em;flex-wrap:wrap}.$p-input{font:inherit;color:inherit;background:transparent;border:1px solid var(--x-border,color-mix(in srgb,currentColor 30%,transparent));border-radius:var(--x-radius,.4em);padding:.5em .6em;width:7.5em;letter-spacing:.12em;text-align:center}.$p-input:focus-visible,.$p-button:focus-visible{outline:2px solid var(--x-accent,currentColor);outline-offset:2px}.$p-muted{opacity:.75;font-size:.92em}.$p-video{width:100%;max-width:20rem;border-radius:var(--x-radius,.4em);margin-top:.8em;transform:scaleX(-1)}.$p-hp{position:absolute!important;left:-10000px!important;width:1px;height:1px;overflow:hidden}";
    }

    private static function shell(array $look, string $inner, string $attrs = ''): string
    {
        $p = self::prefix($look);

        return '<section class="'.self::cls("$p-card $p-gate", $look['classes']['card'] ?? null).'" role="main"'.$attrs.'><style'.self::nonce($look).'>'.self::css($p).'</style>'.$inner.'</section>';
    }

    private static function texts(array $look, array $keys, string $ns): string
    {
        return implode('', array_map(fn ($k) => ' data-t-'.$k.'="'.self::e(self::t($look, "$ns.$k")).'"', $keys));
    }

    private static function script(string $ui, array $look): string
    {
        return '<script src="'.self::ui($ui).'/c.js" defer'.self::nonce($look).'></script>';
    }

    public static function captcha(string $ui, string $returnTo, ?string $scope, array $look): string
    {
        $p = self::prefix($look);
        $c = $look['classes'] ?? [];
        $inner = '<h1 class="'.self::cls("$p-title", $c['heading'] ?? null).'">'.self::e(self::t($look, 'captcha.title')).'</h1>'
            .'<p class="'.self::cls("$p-body", $c['body'] ?? null).'">'.self::e(self::t($look, 'captcha.body')).'</p>'
            .'<p class="'.$p.'-muted" data-x-status aria-live="polite">'.self::e(self::t($look, 'captcha.checking')).'</p>'
            .'<div data-x-puzzle hidden><canvas width="220" height="70" role="img" aria-label="'.self::e(self::t($look, 'captcha.puzzle')).'"></canvas><form class="'.$p.'-row"><input class="'.self::cls("$p-input", $c['input'] ?? null).'" name="answer" autocomplete="off" maxlength="8" aria-label="'.self::e(self::t($look, 'captcha.puzzle')).'"><button class="'.self::cls("$p-button", $c['button'] ?? null).'" type="submit">'.self::e(self::t($look, 'captcha.submit')).'</button></form></div>'
            .'<noscript><p>'.self::e(self::t($look, 'captcha.noscript')).'</p></noscript>'.self::script($ui, $look);

        return self::shell($look, $inner, ' data-x-gate data-kind="captcha" data-p="'.self::e($ui).'" data-r="'.self::e(self::safeReturn($returnTo)).'"'.($scope ? ' data-scope="'.self::e($scope).'"' : '').self::texts($look, ['checking', 'puzzle', 'done', 'error'], 'captcha'));
    }

    public static function lock(string $ui, string $returnTo, string $ruleId, int $boxes, int $round, ?string $state, bool $failed, ?string $honeypot, array $look): string
    {
        $p = self::prefix($look);
        $c = $look['classes'] ?? [];
        $boxes = max(2, min(6, $boxes ?: 2));
        $fields = '';
        for ($i = 0; $i < $boxes; $i++) {
            $fields .= '<label class="'.$p.'-muted">'.self::e(self::t($look, 'lock.box', ['n' => (string) ($i + 1)])).'<br><input class="'.self::cls("$p-input", $c['input'] ?? null).'" name="codes[]" inputmode="numeric" autocomplete="one-time-code" maxlength="40" required'.($i === 0 ? ' autofocus' : '').'></label>';
        }
        $hp = ($honeypot && preg_match('/^[a-z0-9_]{2,32}$/', $honeypot)) ? '<div class="'.$p.'-hp" aria-hidden="true"><label>'.self::e(str_replace('_', ' ', $honeypot)).'<input type="text" name="'.$honeypot.'" tabindex="-1" autocomplete="off"></label></div>' : '';
        $inner = '<h1 class="'.self::cls("$p-title", $c['heading'] ?? null).'">'.self::e(self::t($look, 'lock.title')).'</h1>'
            .'<p class="'.self::cls("$p-body", $c['body'] ?? null).'">'.self::e(self::t($look, $round === 2 ? 'lock.round2' : 'lock.body')).'</p>'
            .($failed ? '<p class="'.$p.'-muted" role="alert">'.self::e(self::t($look, 'lock.failed')).'</p>' : '')
            .'<form method="post" action="'.self::ui($ui).'/lock" autocomplete="off"><div class="'.$p.'-row">'.$fields.'</div>'
            .'<input type="hidden" name="rule" value="'.self::e($ruleId).'"><input type="hidden" name="round" value="'.$round.'"><input type="hidden" name="r" value="'.self::e(self::safeReturn($returnTo)).'">'
            .($state ? '<input type="hidden" name="state" value="'.self::e($state).'">' : '').$hp
            .'<button class="'.self::cls("$p-button", $c['button'] ?? null).'" type="submit">'.self::e(self::t($look, 'lock.submit')).'</button></form>';

        return self::shell($look, $inner);
    }

    public static function face(string $ui, string $returnTo, string $ruleId, array $look): string
    {
        $p = self::prefix($look);
        $c = $look['classes'] ?? [];
        $inner = '<h1 class="'.self::cls("$p-title", $c['heading'] ?? null).'">'.self::e(self::t($look, 'face.title')).'</h1><p class="'.self::cls("$p-body", $c['body'] ?? null).'">'.self::e(self::t($look, 'face.body')).'</p>'
            .'<button class="'.self::cls("$p-button", $c['button'] ?? null).'" type="button" data-x-start>'.self::e(self::t($look, 'face.start')).'</button><p class="'.$p.'-muted" data-x-status aria-live="polite"></p><video class="'.$p.'-video" playsinline muted hidden></video>'.self::script($ui, $look);

        return self::shell($look, $inner, ' data-x-gate data-kind="face" data-p="'.self::e($ui).'" data-r="'.self::e(self::safeReturn($returnTo)).'" data-rule="'.self::e($ruleId).'"'.self::texts($look, ['look', 'checking', 'done', 'error', 'camera', 'limited'], 'face'));
    }

    public static function enrol(string $ui, string $invite, string $version, array $look): string
    {
        $p = self::prefix($look);
        $c = $look['classes'] ?? [];
        $text = self::t($look, 'enrol.consent');
        $inner = '<h1 class="'.self::cls("$p-title", $c['heading'] ?? null).'">'.self::e(self::t($look, 'enrol.title')).'</h1><form><label class="'.self::cls("$p-body", $c['body'] ?? null).'"><input type="checkbox" required> '.self::e($text).'</label><br>'
            .'<button class="'.self::cls("$p-button", $c['button'] ?? null).'" type="submit">'.self::e(self::t($look, 'enrol.submit')).'</button></form><p class="'.$p.'-muted" data-x-status aria-live="polite"></p><video class="'.$p.'-video" playsinline muted hidden></video>'.self::script($ui, $look);

        return self::shell($look, $inner, ' data-x-gate data-kind="enrol" data-p="'.self::e($ui).'" data-invite="'.self::e($invite).'" data-consent-version="'.self::e($version).'" data-consent-hash="'.hash('sha256', $text).'"'.self::texts($look, ['look', 'checking', 'error', 'camera'], 'face').self::texts($look, ['enrolled'], 'enrol').' data-t-consent="'.self::e(self::t($look, 'enrol.consent_needed')).'"');
    }

    public static function decoy(?array $decoy): array
    {
        $html = (string) ($decoy['html'] ?? '<h1>Scheduled maintenance</h1><p>Please check back later.</p>');
        $html = preg_replace('/<\s*(script|style|iframe|object|textarea|select)\b[\s\S]*?<\/\s*\1\s*>/i', '', $html) ?? '';
        $html = preg_replace('/<\/?\s*(script|style|iframe|frame|object|embed|form|input|button|textarea|select|meta|link|base)\b[^>]*>/i', '', $html) ?? '';
        $html = preg_replace('/\son[a-z]+\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)/i', '', $html) ?? '';

        return ['title' => mb_substr((string) ($decoy['title'] ?? 'Maintenance'), 0, 120), 'html' => preg_replace('/javascript:/i', '', $html) ?? ''];
    }

    public static function document(string $fragment, string $title = ''): string
    {
        return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>'.self::e($title).'</title></head><body>'.$fragment.'</body></html>';
    }
}
