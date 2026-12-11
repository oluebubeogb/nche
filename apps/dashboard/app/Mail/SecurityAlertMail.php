<?php

namespace App\Mail;

use Illuminate\Bus\Queueable;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

/** Owner-facing alert digest. Sent to the site owner, never to visitors, so it carries the Nche logo. */
class SecurityAlertMail extends Mailable
{
    use Queueable, SerializesModels;

    /** @param array<int, array{kind: string, summary: string, at: string}> $items */
    public function __construct(public string $siteName, public array $items)
    {
    }

    public function envelope(): Envelope
    {
        $count = count($this->items);

        return new Envelope(subject: $count === 1 ? $this->siteName.': '.$this->items[0]['summary'] : $this->siteName.': '.$count.' security alerts');
    }

    public function content(): Content
    {
        $logo = rtrim((string) config('app.url'), '/').'/brand/icon-512.png';
        $rows = '';
        foreach ($this->items as $item) {
            $rows .= '<tr><td style="padding:8px 0;border-top:1px solid #e5e7eb;color:#0b1220"><strong>'.e(str_replace('_', ' ', $item['kind'])).'</strong><br>'.e($item['summary']).'<br><span style="color:#64748b;font-size:12px">'.e($item['at']).'</span></td></tr>';
        }
        $html = '<div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px">'
            .'<p><img src="'.e($logo).'" width="36" height="36" alt="Nche" style="border-radius:8px;vertical-align:middle"> <strong style="font-size:18px;vertical-align:middle;color:#0b1220">nche</strong></p>'
            .'<h2 style="color:#0b1220;font-size:18px">Security alerts for '.e($this->siteName).'</h2>'
            .'<table style="width:100%;border-collapse:collapse">'.$rows.'</table>'
            .'<p style="color:#64748b;font-size:12px">Manage alerts from the site\'s Alerts tab in your dashboard.</p></div>';

        return new Content(htmlString: $html);
    }
}
