<?php

namespace App\Support;

class NoticeHtml
{
    /** @param array<string, string> $theme @param array<string, string> $classes */
    public static function render(string $title, string $body, string $kind = 'block', array $theme = [], array $classes = [], string $prefix = 'x'): string
    {
        $prefix = preg_match('/^[a-z0-9_-]{1,12}$/i', $prefix) && ! str_contains(strtolower($prefix), 'nche') ? $prefix : 'x';
        $style = self::theme($theme);
        $card = trim($prefix.'-card '.self::classes($classes['card'] ?? ''));
        $heading = trim($prefix.'-title '.self::classes($classes['heading'] ?? ''));
        $copy = trim($prefix.'-body '.self::classes($classes['body'] ?? ''));

        return '<section class="'.e($card).'" role="status" data-kind="'.e($kind).'"'.($style !== '' ? ' style="'.e($style).'"' : '').'>'
            .'<style>'.self::css($prefix).'</style>'
            .'<h1 class="'.e($heading).'">'.e($title).'</h1>'
            .'<p class="'.e($copy).'">'.e($body).'</p>'
            .'</section>';
    }

    public static function css(string $prefix = 'x'): string
    {
        $p = preg_match('/^[a-z0-9_-]{1,12}$/i', $prefix) ? $prefix : 'x';

        return '.'.$p.'-card{font:inherit;color:var(--x-text,inherit);background:var(--x-field-bg,transparent);border:1px solid var(--x-border,color-mix(in srgb, currentColor 25%, transparent));border-radius:var(--x-radius,.4em);padding:var(--x-space,1.1em 1.25em)}'
            .'.'.$p.'-title{font:inherit;font-size:1.35em;color:inherit;margin:0 0 .45em}'
            .'.'.$p.'-body{font:inherit;color:inherit;margin:0;line-height:1.45}'
            .'.'.$p.'-button{font:inherit;color:var(--x-accent-text,Canvas);background:var(--x-accent,currentColor);border-radius:var(--x-radius,.4em);border:0;padding:.55em .9em}';
    }

    /** @param array<string, string> $theme */
    private static function theme(array $theme): string
    {
        $map = ['text' => '--x-text', 'bg' => '--x-field-bg', 'accent' => '--x-accent', 'border' => '--x-border', 'radius' => '--x-radius', 'space' => '--x-space', 'font' => '--x-font'];
        $parts = [];
        foreach ($map as $key => $token) {
            $value = trim((string) ($theme[$key] ?? ''));
            if ($value === '' || strlen($value) > 80 || preg_match('/nche|[;{}<>]|url\s*\(|expression/i', $value)) {
                continue;
            }
            if (preg_match('/^var\(--[a-zA-Z0-9_-]+\)$/', $value) || preg_match('/^[#a-zA-Z0-9(),.%\s_"\':\/-]+$/', $value)) {
                $parts[] = $token.':'.$value;
            }
        }

        return implode(';', $parts);
    }

    private static function classes(string $value): string
    {
        $kept = [];
        foreach (preg_split('/\s+/', trim($value)) ?: [] as $part) {
            if ($part !== '' && ! str_contains(strtolower($part), 'nche') && preg_match('/^[a-zA-Z0-9_:>\[\]-]+$/', $part)) {
                $kept[] = $part;
            }
        }

        return implode(' ', $kept);
    }
}
