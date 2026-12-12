<?php

namespace App\Support;

use BaconQrCode\Renderer\Image\SvgImageBackEnd;
use BaconQrCode\Renderer\ImageRenderer;
use BaconQrCode\Renderer\PlainTextRenderer;
use BaconQrCode\Renderer\RendererStyle\RendererStyle;
use BaconQrCode\Writer;

class QrSvg
{
    /** SVG QR code, rendered locally. The encoded text never leaves this server. */
    public static function render(string $text, int $size = 220): string
    {
        $svg = (new Writer(new ImageRenderer(new RendererStyle($size, 2), new SvgImageBackEnd)))->writeString($text);

        return (string) preg_replace('/^<\?xml[^>]*>\s*/', '', $svg);
    }

    /**
     * Unicode half-block QR for a terminal, two module rows per text line.
     * Drawn with ANSI colours (black modules on white, white quiet zone) so it scans
     * on both dark and light terminal themes.
     */
    public static function terminal(string $text, int $margin = 3): string
    {
        $plain = (new Writer(new PlainTextRenderer($margin)))->writeString($text);
        $dark = [
            "\u{2588}" => [true, true],
            "\u{2580}" => [true, false],
            "\u{2584}" => [false, true],
            "\u{00A0}" => [false, false],
            ' ' => [false, false],
        ];
        $out = '';
        foreach (preg_split('/\R/u', $plain) ?: [] as $line) {
            if ($line === '') {
                continue;
            }
            $cells = preg_split('//u', $line, -1, PREG_SPLIT_NO_EMPTY) ?: [];
            $row = '';
            $state = null;
            foreach ($cells as $cell) {
                [$top, $bottom] = $dark[$cell] ?? [false, false];
                // Foreground paints the upper half block, background paints the lower half.
                $next = ($top ? '30' : '97').';'.($bottom ? '40' : '107');
                if ($next !== $state) {
                    $row .= "\e[".$next.'m';
                    $state = $next;
                }
                $row .= "\u{2580}";
            }
            $out .= $row."\e[0m\n";
        }

        return $out;
    }

    /** Group a base32 secret in blocks of 4 for manual entry: ABCD EFGH ... */
    public static function group(string $secret, int $size = 4): string
    {
        return implode(' ', str_split(preg_replace('/\s+/', '', $secret) ?? '', $size));
    }
}
