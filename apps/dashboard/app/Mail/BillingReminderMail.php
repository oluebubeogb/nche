<?php

namespace App\Mail;

use Illuminate\Bus\Queueable;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

class BillingReminderMail extends Mailable
{
    use Queueable, SerializesModels;

    public function __construct(public string $accountName, public string $plan, public int $daysLeft)
    {
    }

    public function envelope(): Envelope
    {
        return new Envelope(subject: 'Your plan renews in '.$this->daysLeft.' days');
    }

    public function content(): Content
    {
        return new Content(htmlString: '<p>'.e($this->accountName).' is on '.e($this->plan).'.</p><p>The prepaid period ends in '.$this->daysLeft.' days. Renew from the billing page.</p>');
    }
}
