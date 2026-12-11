<?php

namespace App\Mail;

use Illuminate\Bus\Queueable;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

class UsageNoticeMail extends Mailable
{
    use Queueable, SerializesModels;

    public function __construct(public string $siteName, public int $percent)
    {
    }

    public function envelope(): Envelope
    {
        return new Envelope(subject: $this->siteName.' has used '.$this->percent.'% of this month');
    }

    public function content(): Content
    {
        return new Content(htmlString: '<p>'.e($this->siteName).' has used about '.$this->percent.'% of its monthly decision allowance. Protection keeps running. Upgrade from the billing page if you want a higher allowance.</p>');
    }
}
