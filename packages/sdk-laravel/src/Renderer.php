<?php

namespace Nche\Guard;

class Renderer
{
    public static function notice(string $title, string $body, string $kind = 'block', int $retryAfter = 0): string
    {
        $body = strtr($body, ['{retry_after}' => (string) $retryAfter, '{site_name}' => '']);
        $css = '.x-card{font:inherit;color:var(--x-text,inherit);background:var(--x-field-bg,transparent);border:1px solid var(--x-border,color-mix(in srgb, currentColor 25%, transparent));border-radius:var(--x-radius,.4em);padding:var(--x-space,1.1em 1.25em)}.x-title{font:inherit;font-size:1.35em;color:inherit;margin:0 0 .45em}.x-body{font:inherit;color:inherit;margin:0;line-height:1.45}.x-button{font:inherit;color:var(--x-accent-text,Canvas);background:var(--x-accent,currentColor);border-radius:var(--x-radius,.4em)}';

        return '<section class="x-card" role="status" data-kind="'.self::e($kind).'"><style>'.$css.'</style><h1 class="x-title">'.self::e($title).'</h1><p class="x-body">'.self::e($body).'</p></section>';
    }

    private static function e(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
